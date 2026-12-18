/**
 * Cross-phase integration: the whole journey through the real HTTP API, the way a demo would run it.
 * Donor lists (Flow 2) -> home matches & reserves (Flows 4-5) -> volunteer claims (Flow 5)
 * -> pickup & delivery codes (Flow 6) -> chat + address privacy (Flow 7) -> impact (Flow 8).
 */
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import { createMemoryStore, type LocalStore } from '../local-server/store';
import { getRemainingNeedQuantity } from '../shared/matching';
import { deriveCustodyCode, getCustodySecret } from '../shared/server/custody';
import { CLAIM_BODY, takeHandoffPhoto } from './trustHelpers';

let baseUrl = '';
let store: LocalStore;
let closeServer: () => Promise<void>;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]);

async function api(path: string, init: RequestInit & { token?: string } = {}) {
  const { token, ...rest } = init;
  const res = await fetch(`${baseUrl}${path}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const text = await res.text();
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  return { status: res.status, body };
}

async function as(userId: string) {
  const res = await api('/api/auth/demo-switch', { method: 'POST', body: JSON.stringify({ userId }) });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

beforeAll(async () => {
  store = createMemoryStore();
  const server = createLocalApp(store, { enableDemoSwitch: true }).listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  closeServer = () => new Promise((r, j) => server.close((e) => (e ? j(e) : r())));
});

afterAll(async () => {
  await closeServer();
});

describe('Integration — shared quantity semantics', () => {
  it('treats pledged as cumulative (includes received) everywhere', () => {
    // Seeded notebooks: 15 wanted, 5 pledged (3 of them already received) => 10 still needed.
    expect(getRemainingNeedQuantity({ quantityWanted: 15, quantityPledged: 5, quantityReceived: 3 })).toBe(10);
    expect(getRemainingNeedQuantity({ quantityWanted: 10, quantityPledged: 10, quantityReceived: 10 })).toBe(0);
  });
});

describe('Integration — Flows 2 → 8, volunteer pickup', () => {
  let listingId = '';
  let requestId = '';
  let needItemId = '';

  it('donor lists sweaters with volunteer pickup (Flow 2)', async () => {
    const donor = await as('demo-donor-1');
    const up = await api('/api/listings/photo', {
      method: 'POST',
      token: donor,
      body: JSON.stringify({ fileName: 'sweaters.jpg', mimeType: 'image/jpeg', dataBase64: JPEG.toString('base64') }),
    });
    expect(up.status).toBe(201);
    const created = await api('/api/listings', {
      method: 'POST',
      token: donor,
      body: JSON.stringify({
        photoKeys: [up.body.photoKey],
        category: 'clothes',
        condition: 'good',
        quantity: 6,
        title: '6 winter sweaters',
        description: 'Clean winter sweaters for ages 10 to 14',
        pickupSlot: 'sat_pm',
        deliveryPreference: 'volunteer',
      }),
    });
    expect(created.status).toBe(201);
    listingId = created.body.listing.id;
    expect(created.body.listing.deliveryPreference).toBe('volunteer');
  });

  it('the home finds it through matching and reserves it; the donor choice wins (Flows 4-5)', async () => {
    const org = await as('demo-org-owner-2'); // Asha Vidya Foundation needs sweaters (demo-ni-6)
    needItemId = 'demo-ni-6';
    const matches = await api(`/api/matches/need-item/${needItemId}?radiusKm=25`, { token: org });
    expect(matches.status).toBe(200);
    const hit = matches.body.matches.find((m: { listing: { id: string } }) => m.listing.id === listingId);
    expect(hit).toBeDefined();
    expect(hit.listing.addressPrivate).toBeUndefined();
    expect(hit.listing.photoUrls).toHaveLength(1);

    // Org asks for donor drop-off, but the donor chose volunteer pickup: donor wins.
    const reserved = await api('/api/requests/reserve', {
      method: 'POST',
      token: org,
      body: JSON.stringify({ listingId, needItemId, delivery: 'donor' }),
    });
    expect(reserved.status).toBe(201);
    expect(reserved.body.request.delivery).toBe('volunteer');
    requestId = reserved.body.request.id;

    const again = await api('/api/requests/reserve', {
      method: 'POST',
      token: org,
      body: JSON.stringify({ listingId, needItemId }),
    });
    expect(again.status).toBe(409);
  });

  it('static request routes are not swallowed by /api/requests/:id', async () => {
    const donor = await as('demo-donor-1');
    const mine = await api('/api/requests/mine', { token: donor });
    expect(mine.status).toBe(200);
    expect(Array.isArray(mine.body.requests)).toBe(true);
    const vol = await as('demo-vol-2');
    const feed = await api('/api/requests/delivery-feed?showAll=true', { token: vol });
    expect(feed.status).toBe(200);
    expect(feed.body.items.some((i: { request: { id: string } }) => i.request.id === requestId)).toBe(true);
  });

  it('exactly one volunteer wins a concurrent claim, and only they see the address (Flows 5 & 7)', async () => {
    const meera = await as('demo-vol-2');
    const karthik = await as('demo-donor-vol-1');
    const [a, b] = await Promise.all([
      api(`/api/requests/${requestId}/accept`, { method: 'POST', token: meera, body: CLAIM_BODY }),
      api(`/api/requests/${requestId}/accept`, { method: 'POST', token: karthik, body: CLAIM_BODY }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const winner = a.status === 200 ? meera : karthik;
    const loser = a.status === 200 ? karthik : meera;

    const winnerView = await api(`/api/requests/${requestId}`, { token: winner });
    expect(winnerView.body.request.donorAddressPrivate).toBeTruthy();
    expect((await api(`/api/requests/${requestId}`, { token: loser })).status).toBe(403);

    const orgView = await api(`/api/requests/${requestId}`, { token: await as('demo-org-owner-2') });
    expect(orgView.body.request.donorAddressPrivate).toBeUndefined();

    // Only participants may chat.
    const outsider = await api(`/api/requests/${requestId}/messages`, {
      method: 'POST',
      token: await as('demo-vol-3'),
      body: JSON.stringify({ text: 'hi' }),
    });
    expect(outsider.status).toBe(403);
    const ok = await api(`/api/requests/${requestId}/messages`, {
      method: 'POST',
      token: winner,
      body: JSON.stringify({ text: 'Coming Saturday afternoon.' }),
    });
    expect(ok.status).toBe(201);
    (globalThis as { __winner?: string }).__winner = winner;
  });

  it('pickup and delivery codes move custody, update the need and credit hours (Flow 6)', async () => {
    const winner = (globalThis as { __winner?: string }).__winner!;
    const donor = await as('demo-donor-1');
    const org = await as('demo-org-owner-2');

    const donorCodes = await api(`/api/requests/${requestId}/codes`, { token: donor });
    expect(donorCodes.body.pickupCode).toMatch(/^\d{6}$/);
    expect(donorCodes.body.deliveryCode).toBeUndefined();

    // No photo of the item yet: the handoff is refused.
    const noPhoto = await api(`/api/requests/${requestId}/verify-pickup`, { method: 'POST', token: winner, body: JSON.stringify({ code: donorCodes.body.pickupCode }) });
    expect(noPhoto.status).toBe(403);
    expect(noPhoto.body.rule).toBe('handoff-photo-required');
    await takeHandoffPhoto(baseUrl, winner, requestId, 'pickup');
    expect(
      (await api(`/api/requests/${requestId}/verify-pickup`, { method: 'POST', token: winner, body: JSON.stringify({ code: '000000' }) })).status,
    ).toBe(400);
    const picked = await api(`/api/requests/${requestId}/verify-pickup`, {
      method: 'POST',
      token: winner,
      body: JSON.stringify({ code: donorCodes.body.pickupCode }),
    });
    expect(picked.body.request.status).toBe('picked_up');

    const orgCodes = await api(`/api/requests/${requestId}/codes`, { token: org });
    expect(orgCodes.body.deliveryCode).toMatch(/^\d{6}$/);

    const before = store.getState().needItems.find((n) => n.id === needItemId)!.quantityReceived;
    const hoursBefore = store.getState().volunteerProfiles.find((v) => v.userId === store.getState().requests.find((r) => r.id === requestId)!.volunteerId)!.hours;
    await takeHandoffPhoto(baseUrl, winner, requestId, 'delivery');
    const delivered = await api(`/api/requests/${requestId}/verify-delivery`, {
      method: 'POST',
      token: winner,
      body: JSON.stringify({ code: orgCodes.body.deliveryCode }),
    });
    expect(delivered.body.request.status).toBe('delivered');

    const state = store.getState();
    expect(state.needItems.find((n) => n.id === needItemId)!.quantityReceived).toBe(before + 6);
    expect(state.listings.find((l) => l.id === listingId)!.status).toBe('donated');
    const req = state.requests.find((r) => r.id === requestId)!;
    expect(state.volunteerProfiles.find((v) => v.userId === req.volunteerId)!.hours).toBeGreaterThan(hoursBefore);
    // Codes are never stored in plain text.
    expect(JSON.stringify(req)).not.toContain(deriveCustodyCode(getCustodySecret(), req.id, req.codeSalt!, 'delivery'));
  });

  it('the impact page reflects the delivery (Flow 8)', async () => {
    // The delivery went to a seeded (demo) home, so it counts in the default view, not in "live only".
    const all = await api('/api/impact');
    expect(all.status).toBe(200);
    expect(all.body.totals.deliveriesCompleted).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(all.body)).not.toContain('Plot 42');
    const live = await api('/api/impact?includeDemo=false');
    expect(live.body.totals.deliveriesCompleted).toBe(0);
  });
});

describe('Integration — self-delivery', () => {
  it('donor drops off; the home shows the code; the donor confirms', async () => {
    const donor = await as('demo-donor-1');
    const created = await api('/api/listings', {
      method: 'POST',
      token: donor,
      body: JSON.stringify({
        category: 'utensils',
        condition: 'like_new',
        quantity: 10,
        title: 'Ten steel tumblers',
        description: 'Unused steel tumblers from a family function',
        deliveryPreference: 'donor',
      }),
    });
    const org = await as('demo-org-owner-2');
    const reserved = await api('/api/requests/reserve', {
      method: 'POST',
      token: org,
      body: JSON.stringify({ listingId: created.body.listing.id, needItemId: 'demo-ni-5', delivery: 'volunteer' }),
    });
    expect(reserved.status).toBe(201);
    expect(reserved.body.request.delivery).toBe('donor');
    const id = reserved.body.request.id;

    // Not in any volunteer's feed.
    const feed = await api('/api/requests/delivery-feed?showAll=true', { token: await as('demo-vol-2') });
    expect(feed.body.items.some((i: { request: { id: string } }) => i.request.id === id)).toBe(false);

    const code = (await api(`/api/requests/${id}/codes`, { token: org })).body.deliveryCode;
    expect(code).toMatch(/^\d{6}$/);
    const done = await api(`/api/requests/${id}/verify-delivery`, { method: 'POST', token: donor, body: JSON.stringify({ code }) });
    expect(done.body.request.status).toBe('delivered');
  });
});
