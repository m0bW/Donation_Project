import nodeCrypto from 'node:crypto';
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import { createMemoryStore, isSafeMediaKey } from '../local-server/store';
import browserCrypto from '../src/demo/shims/crypto';
import express from '../src/demo/shims/express';
import { BrowserBuffer } from '../src/demo/shims/globals';
import { buildShowcase } from '../src/demo/showcase';
import { pickSite } from '../src/lib/demo';
import { DEMO_PEOPLE, homeOwnerOf } from '../src/lib/demoPeople';

describe('browser stand-ins for the demo', () => {
  it('hashes exactly like Node', () => {
    for (const text of ['', 'abc', 'ఆ కోడ్', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'y'.repeat(300)]) {
      expect(browserCrypto.createHash('sha256').update(text).digest('hex')).toBe(nodeCrypto.createHash('sha256').update(text).digest('hex'));
      const key = `key-${text}`;
      const mine = browserCrypto.createHmac('sha256', key).update(text).digest() as BrowserBuffer;
      const real = nodeCrypto.createHmac('sha256', key).update(text).digest();
      expect(mine.toString('base64url')).toBe(real.toString('base64url'));
      expect(mine.readUInt32BE(0)).toBe(real.readUInt32BE(0));
    }
  });

  it('encodes exactly like Node', () => {
    const bytes = nodeCrypto.randomBytes(257);
    for (const encoding of ['hex', 'base64', 'base64url'] as const) {
      const text = bytes.toString(encoding);
      expect(BrowserBuffer.from(text, encoding).toString(encoding)).toBe(text);
    }
    expect(BrowserBuffer.from('नमस्ते').toString('base64')).toBe(Buffer.from('नमस्ते').toString('base64'));
  });

  it('routes like Express: params, order of handlers and unknown pages', async () => {
    const app = express();
    const seen: string[] = [];
    app.use((_req, _res, next) => (seen.push('first'), next()));
    app.get('/api/things/:id/parts', async (req, res, next) => {
      seen.push(req.params.id);
      if (req.query.stop) res.status(403).json({ error: 'stopped' });
      else next();
    }, (req, res) => void res.json({ id: req.params.id, by: req.header('authorization') }));
    const call = (url: string) => app.handle({ method: 'GET', url, headers: { Authorization: 'me' } });

    expect(JSON.parse((await call('/api/things/a%20b/parts')).text)).toEqual({ id: 'a b', by: 'me' });
    expect((await call('/api/things/a/parts?stop=1')).status).toBe(403);
    expect((await call('/api/things/a')).status).toBe(404);
    expect(seen).toEqual(['first', 'a b', 'first', 'a', 'first']);
  });
});

describe('showcase data', () => {
  const state = buildShowcase();
  const ids = (rows: { id: string }[]) => new Set(rows.map((r) => r.id));

  it('only points at records that exist', () => {
    const users = ids(state.users);
    const orgs = ids(state.organisations);
    const requests = ids(state.requests);
    for (const rows of [state.users, state.organisations, state.needs, state.needItems, state.listings, state.requests, state.sessions, state.bookings]) {
      expect(ids(rows).size).toBe(rows.length);
    }
    for (const o of state.organisations) expect(users).toContain(o.ownerId);
    for (const o of state.organisations) expect(homeOwnerOf(o.id)).toBe(o.ownerId);
    for (const n of state.needs) expect(orgs).toContain(n.orgId);
    for (const r of state.requests) {
      expect(users).toContain(r.donorId);
      if (r.volunteerId) expect(users).toContain(r.volunteerId);
      expect(ids(state.listings)).toContain(r.listingId);
      expect(state.needItems.find((i) => i.id === r.needItemId)?.orgId).toBe(r.orgId);
    }
    for (const m of state.messages) expect(requests).toContain(m.requestId);
    for (const n of state.notifications) {
      const request = /^\/requests\/(.+)$/.exec(n.link ?? '')?.[1];
      if (request) expect(requests).toContain(request);
    }
  });

  it('adds up: nothing received before it was promised, or promised beyond the need', () => {
    for (const i of state.needItems) {
      expect(i.quantityReceived).toBeLessThanOrEqual(i.quantityPledged);
      expect(i.quantityPledged).toBeLessThanOrEqual(i.quantityWanted);
      const arrived = state.requests.filter((r) => r.needItemId === i.id && r.status === 'delivered');
      const count = arrived.reduce((n, r) => n + state.listings.find((l) => l.id === r.listingId)!.quantity, 0);
      expect(count).toBeLessThanOrEqual(i.quantityReceived);
    }
  });

  it('has a picture for every item and shows every stage of a delivery', () => {
    for (const key of state.listings.flatMap((l) => l.photoKeys)) {
      expect(isSafeMediaKey(key)).toBe(true);
      expect(existsSync(`public/demo/${key.split('/').pop()!.replace('.png', '.svg')}`)).toBe(true);
    }
    expect(new Set(state.requests.map((r) => r.status))).toEqual(new Set(['pending', 'accepted', 'picked_up', 'delivered']));
    expect(state.requests.some((r) => r.attempts >= 5)).toBe(true);
    expect(state.requests.some((r) => r.trip?.flags.some((f) => !f.resolvedAt))).toBe(true);
  });

  it('gives each of the four people something to see', async () => {
    const store = { ...createMemoryStore(), getState: () => state, save: () => undefined };
    const server = createLocalApp(store, { enableDemoSwitch: true }).listen(0);
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      for (const { id, role } of DEMO_PEOPLE) {
        const signIn = await fetch(`${base}/api/auth/demo-switch`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: id }) });
        const { token, user } = (await signIn.json()) as { token: string; user: { roles: string[] } };
        expect(user.roles).toContain(role);
        const inbox = await fetch(`${base}/api/notifications`, { headers: { Authorization: `Bearer ${token}` } });
        expect(((await inbox.json()) as { notifications: unknown[] }).notifications.length).toBeGreaterThan(0);
      }
    } finally {
      server.close();
    }
  });
});

describe('demo or real site', () => {
  const pick = (over: Partial<Parameters<typeof pickSite>[0]> = {}) => pickSite({ choice: null, signedIn: false, path: '/', search: '', ...over });

  it('shows new visitors the demo and keeps real accounts on the real site', () => {
    expect(pick()).toBe('demo');
    expect(pick({ path: '/needs' })).toBe('demo');
    expect(pick({ signedIn: true })).toBe('live');
    for (const path of ['/auth', '/reset-password', '/verify-email', '/register-home', '/verify/AB12CD34EF']) expect(pick({ path })).toBe('live');
    expect(pick({ path: '/verify/SAMPLE0018' })).toBe('demo');
  });

  it('follows the visitor’s own choice, and a ?demo link', () => {
    expect(pick({ choice: 'live' })).toBe('live');
    expect(pick({ choice: 'demo', path: '/auth' })).toBe('demo');
    expect(pick({ choice: 'live', search: '?demo' })).toBe('demo');
  });
});
