import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import { createMemoryStore, type LocalStore } from '../local-server/store';
import { buildDeliveryFeed } from '../shared/requests';
import type { Need, NeedUrgency } from '../shared/types';

let baseUrl = '';
let store: LocalStore;
let closeServer: () => Promise<void>;

async function api(path: string, init: RequestInit & { token?: string } = {}) {
  const { token, ...rest } = init;
  const res = await fetch(`${baseUrl}${path}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  return { status: res.status, body: (await res.json()) as any };
}

async function tokenFor(userId: string): Promise<string> {
  const res = await api('/api/auth/demo-switch', { method: 'POST', body: JSON.stringify({ userId }) });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

const setPriority = (id: string, urgency: string, token?: string) =>
  api(`/api/needs/${id}/priority`, { method: 'PATCH', token, body: JSON.stringify({ urgency }) });

const alerts = () => store.getState().notifications.filter((n) => n.kind === 'urgent_need').length;

async function postNeed(token: string, urgency: NeedUrgency): Promise<Need> {
  const res = await api('/api/needs', {
    method: 'POST',
    token,
    body: JSON.stringify({
      orgId: 'demo-org-1',
      title: `Plates for the dining hall (${urgency})`,
      urgency,
      items: [{ category: 'utensils', title: 'Steel plates', quantityWanted: 10 }],
    }),
  });
  expect(res.status).toBe(201);
  return res.body.need;
}

beforeAll(async () => {
  store = createMemoryStore();
  const server = createLocalApp(store, { enableDemoSwitch: true }).listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

afterAll(async () => {
  await closeServer();
});

describe('Changing the priority of a posted need', () => {
  it('making it urgent saves the priority and alerts nearby volunteers only once', async () => {
    const staff = await tokenFor('demo-org-owner-1');
    const need = await postNeed(staff, 'low');
    const before = alerts();

    const up = await setPriority(need.id, 'high', staff);
    expect(up.status).toBe(200);
    expect(up.body.need.urgency).toBe('high');
    expect(up.body.alerted).toBeGreaterThanOrEqual(2);
    expect(alerts()).toBe(before + up.body.alerted);

    expect((await setPriority(need.id, 'medium', staff)).body.alerted).toBe(0);
    const again = await setPriority(need.id, 'high', staff);
    expect(again.body.need.urgency).toBe('high');
    expect(again.body.alerted).toBe(0);
    expect(alerts()).toBe(before + up.body.alerted);
  });

  it('a need posted as urgent does not alert again when its priority is switched', async () => {
    const staff = await tokenFor('demo-org-owner-1');
    const need = await postNeed(staff, 'high');
    const after = alerts();
    await setPriority(need.id, 'low', staff);
    expect((await setPriority(need.id, 'high', staff)).body.alerted).toBe(0);
    expect(alerts()).toBe(after);
  });

  it('only the home that posted it can change it, to a real priority, while it is open', async () => {
    const staff = await tokenFor('demo-org-owner-1');
    const need = await postNeed(staff, 'medium');
    expect((await setPriority(need.id, 'high')).status).toBe(401);
    expect((await setPriority(need.id, 'high', await tokenFor('demo-donor-1'))).status).toBe(403);
    expect((await setPriority(need.id, 'high', await tokenFor('demo-org-owner-2'))).status).toBe(403);
    expect((await setPriority(need.id, 'super-urgent', staff)).status).toBe(400);
    expect((await setPriority('nope', 'high', staff)).status).toBe(404);
    await api(`/api/needs/${need.id}/close`, { method: 'POST', token: staff });
    expect((await setPriority(need.id, 'high', staff)).status).toBe(409);
    expect(store.getState().needs.find((n) => n.id === need.id)?.urgency).toBe('medium');
  });
});

describe('Volunteer pickups follow priority', () => {
  const org = { id: 'o', ownerId: 'x', name: 'Home', area: 'Madhapur', address: 'A', status: 'approved', lat: 17.4483, lng: 78.3915 };
  const make = (rows: { id: string; urgency: NeedUrgency; area: string; slot?: string }[], showAll = false) =>
    buildDeliveryFeed({
      volunteerUser: { id: 'v', area: 'Madhapur' },
      volunteerProfile: { userId: 'v', helpTypes: ['delivery'], freeSlots: ['sat_am'], skills: [], hours: 0, adultConfirmed18Plus: true },
      requests: rows.map((r) => ({ id: r.id, status: 'pending', delivery: 'volunteer', listingId: r.id, needItemId: r.id, orgId: 'o', timeline: [] })) as any,
      listings: rows.map((r) => ({ id: r.id, area: r.area, title: r.id, category: 'toys', quantity: 1, status: 'reserved', pickupSlot: r.slot })) as any,
      needs: rows.map((r) => ({ id: r.id, orgId: 'o', title: r.id, urgency: r.urgency, status: 'open' })) as any,
      needItems: rows.map((r) => ({ id: r.id, needId: r.id, orgId: 'o', category: 'toys', title: r.id })) as any,
      organisations: [org] as any,
      includeUnmatched: showAll,
    }).map((i) => i.request.id);

  it('puts urgent pickups first, then the nearest', () => {
    expect(
      make([
        { id: 'low-here', urgency: 'low', area: 'Madhapur' },
        { id: 'urgent-far', urgency: 'high', area: 'Kondapur' },
        { id: 'soon-far', urgency: 'medium', area: 'Kondapur' },
        { id: 'soon-here', urgency: 'medium', area: 'Madhapur' },
      ]),
    ).toEqual(['urgent-far', 'soon-here', 'soon-far', 'low-here']);
  });

  it('a pickup that suits the volunteer still beats an urgent one at a time they are not free', () => {
    expect(
      make([
        { id: 'urgent-wrong-time', urgency: 'high', area: 'Madhapur', slot: 'sun_pm' },
        { id: 'low-fits', urgency: 'low', area: 'Madhapur', slot: 'sat_am' },
      ], true),
    ).toEqual(['low-fits', 'urgent-wrong-time']);
  });
});
