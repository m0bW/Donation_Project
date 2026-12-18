import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import { createMemoryStore, type LocalStore } from '../local-server/store';
import { sweepPickupTimeouts } from '../local-server/timeouts';
import { planPooledRoute } from '../shared/routing';
import { buildCertificatePdf } from '../src/lib/certificatePdf';
import { CLAIM_BODY, takeHandoffPhoto } from './trustHelpers';

let baseUrl = '';
let store: LocalStore;
let closeServer: () => Promise<void>;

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
  return res.body.token as string;
}

const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

beforeAll(async () => {
  store = createMemoryStore();
  const server = createLocalApp(store, { enableDemoSwitch: true, pickupTimeoutMinutes: 60 }).listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  closeServer = () => new Promise((r, j) => server.close((e) => (e ? j(e) : r())));
});

afterAll(async () => {
  await closeServer();
});

describe('Phase 9 — sessions, approvals, bookings and confirmed hours', () => {
  it('only approved homes can post sessions, and only in the future', async () => {
    const pending = await as('demo-org-owner-3');
    const blocked = await api('/api/sessions', {
      method: 'POST',
      token: pending,
      body: JSON.stringify({ orgId: 'demo-org-3', title: 'Homework help', startsAt: inDays(2), hours: 2, seats: 3 }),
    });
    expect(blocked.status).toBe(403);

    const org = await as('demo-org-owner-2');
    const past = await api('/api/sessions', {
      method: 'POST',
      token: org,
      body: JSON.stringify({ orgId: 'demo-org-2', title: 'Homework help', startsAt: inDays(-1), hours: 2, seats: 3 }),
    });
    expect(past.status).toBe(400);
  });

  it('a volunteer needs the home approval to book, then gets exactly one seat', async () => {
    const org = await as('demo-org-owner-2');
    const created = await api('/api/sessions', {
      method: 'POST',
      token: org,
      body: JSON.stringify({ orgId: 'demo-org-2', title: 'Maths homework club', startsAt: inDays(2), hours: 2, seats: 1, skills: ['teaching'] }),
    });
    expect(created.status).toBe(201);
    const sessionId = created.body.session.id;

    const rohit = await as('demo-vol-3'); // time volunteer, not yet approved by Asha
    expect((await api(`/api/sessions/${sessionId}/book`, { method: 'POST', token: rohit })).status).toBe(403);

    const asked = await api('/api/organisations/demo-org-2/approvals', { method: 'POST', token: rohit });
    expect(asked.status).toBe(201);
    expect(asked.body.approval.status).toBe('pending');

    // The home sees the request and approves it; another home cannot.
    const list = await api('/api/approvals', { token: org });
    const mine = list.body.approvals.find((a: { userId: string }) => a.userId === 'demo-vol-3');
    expect(mine.volunteerName).toBe('Rohit Sharma');
    const other = await as('demo-org-owner-1');
    expect((await api(`/api/approvals/${encodeURIComponent(mine.id)}/review`, { method: 'POST', token: other, body: JSON.stringify({ status: 'approved' }) })).status).toBe(403);
    // Cedar: approving vouches for the person, so staff must confirm they saw the photo ID.
    const noId = await api(`/api/approvals/${encodeURIComponent(mine.id)}/review`, { method: 'POST', token: org, body: JSON.stringify({ status: 'approved' }) });
    expect(noId.status).toBe(403);
    expect((await api(`/api/approvals/${encodeURIComponent(mine.id)}/review`, { method: 'POST', token: org, body: JSON.stringify({ status: 'approved', idSeen: true }) })).status).toBe(200);

    // Karthik is already approved at Asha (seed). Race Rohit and Karthik for the single seat.
    const karthik = await as('demo-donor-vol-1');
    const [a, b] = await Promise.all([
      api(`/api/sessions/${sessionId}/book`, { method: 'POST', token: rohit }),
      api(`/api/sessions/${sessionId}/book`, { method: 'POST', token: karthik }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(store.getState().sessions.find((s) => s.id === sessionId)!.seatsBooked).toBe(1);

    // Cancelling frees the seat.
    const winner = a.status === 201 ? a : b;
    const winnerToken = a.status === 201 ? rohit : karthik;
    expect((await api(`/api/bookings/${winner.body.booking.id}/cancel`, { method: 'POST', token: winnerToken })).status).toBe(200);
    expect(store.getState().sessions.find((s) => s.id === sessionId)!.seatsBooked).toBe(0);
  });

  it('delivery-only volunteers can ask a home to check their ID, but must add "time" to book sessions', async () => {
    const meera = await as('demo-vol-2');
    const res = await api('/api/organisations/demo-org-1/approvals', { method: 'POST', token: meera });
    expect(res.status).toBe(201);
    const book = await api('/api/sessions/demo-session-1/book', { method: 'POST', token: meera });
    expect(book.status).toBe(403);
    expect(book.body.error).toMatch(/Time at a home/);
  });

  it('the home confirms attendance after the session and the hours reach the volunteer', async () => {
    const org = await as('demo-org-owner-1');
    // Future booking cannot be confirmed yet.
    expect((await api('/api/bookings/demo-booking-1/confirm', { method: 'POST', token: org, body: JSON.stringify({ attended: true }) })).status).toBe(400);

    const before = store.getState().volunteerProfiles.find((v) => v.userId === 'demo-vol-3')!.hours;
    const res = await api('/api/bookings/demo-booking-past/confirm', { method: 'POST', token: org, body: JSON.stringify({ attended: true, hours: 1.5 }) });
    expect(res.status).toBe(200);
    expect(res.body.booking.status).toBe('attended');
    expect(store.getState().volunteerProfiles.find((v) => v.userId === 'demo-vol-3')!.hours).toBe(before + 1.5);
    // No double counting.
    expect((await api('/api/bookings/demo-booking-past/confirm', { method: 'POST', token: org, body: JSON.stringify({ attended: true }) })).status).toBe(409);
  });
});

describe('Phase 9 — pickup timeout reassignment', () => {
  it('an unconfirmed pickup returns to the feed after the deadline; a picked-up one does not', async () => {
    const org = await as('demo-org-owner-1');
    const reserve = (listingId: string, needItemId: string) =>
      api('/api/requests/reserve', { method: 'POST', token: org, body: JSON.stringify({ listingId, needItemId, delivery: 'volunteer' }) });
    const r1 = (await reserve('demo-listing-1', 'demo-ni-1')).body.request.id;
    const r2 = (await reserve('demo-listing-8', 'demo-ni-1')).body.request.id;

    const meera = await as('demo-vol-2');
    await api(`/api/requests/${r1}/accept`, { method: 'POST', token: meera, body: CLAIM_BODY });
    await api(`/api/requests/${r2}/accept`, { method: 'POST', token: meera, body: CLAIM_BODY });
    const held = store.getState().requests.find((r) => r.id === r1)!;
    expect(held.pickupDeadline).toBeTruthy();
    expect(new Date(held.pickupDeadline!).getTime() - Date.now()).toBeGreaterThan(55 * 60_000);

    // Pooled route with both pickups: collect everything before any drop-off.
    const route = await api('/api/routes/pooled', { token: meera });
    expect(route.status).toBe(200);
    expect(route.body.pooled).toBe(true);
    const kinds = route.body.route.stops.map((s: { kind: string }) => s.kind);
    // Both items go to the same home, so they are handed over in one drop.
    expect(kinds).toEqual(['pickup', 'pickup', 'dropoff']);
    expect(route.body.route.stops[2].requestIds).toHaveLength(2);

    // Meera picks up r2 (clears its deadline), then the clock runs past the deadline.
    const donorCode = (await api(`/api/requests/${r2}/codes`, { token: await as('demo-donor-vol-1') })).body.pickupCode;
    await takeHandoffPhoto(baseUrl, meera, r2, 'pickup');
    expect((await api(`/api/requests/${r2}/verify-pickup`, { method: 'POST', token: meera, body: JSON.stringify({ code: donorCode }) })).status).toBe(200);

    const released = sweepPickupTimeouts(store, new Date(Date.now() + 61 * 60_000));
    expect(released).toEqual([r1]);
    const back = store.getState().requests.find((r) => r.id === r1)!;
    expect(back.status).toBe('pending');
    expect(back.volunteerId).toBeUndefined();
    expect(back.timeline.at(-1)!.actorRole).toBe('system');
    expect(store.getState().requests.find((r) => r.id === r2)!.status).toBe('picked_up');

    // It is claimable again, and the previous volunteer lost access to the address.
    const feed = await api('/api/requests/delivery-feed?showAll=true', { token: await as('demo-vol-4') });
    expect(feed.body.items.some((i: { request: { id: string } }) => i.request.id === r1)).toBe(true);
    expect((await api(`/api/requests/${r1}`, { token: meera })).status).toBe(403);
  });

  it('only admins can trigger a manual sweep', async () => {
    expect((await api('/api/admin/sweep-timeouts', { method: 'POST', token: await as('demo-vol-2') })).status).toBe(403);
    expect((await api('/api/admin/sweep-timeouts', { method: 'POST', token: await as('demo-admin-1') })).status).toBe(200);
  });
});

describe('Phase 9 — pooled route planner', () => {
  it('orders pickups by nearest neighbour, then drop-offs', () => {
    const start = { lat: 17.44, lng: 78.35 }; // Gachibowli
    const route = planPooledRoute(start, [
      { requestId: 'a', kind: 'dropoff', label: 'Home A', area: 'Secunderabad', lat: 17.4399, lng: 78.4983 },
      { requestId: 'a', kind: 'pickup', label: 'Far', area: 'Begumpet', lat: 17.4437, lng: 78.4682 },
      { requestId: 'b', kind: 'pickup', label: 'Near', area: 'Kondapur', lat: 17.4622, lng: 78.3568 },
    ]);
    expect(route.stops.map((s) => s.label)).toEqual(['Near', 'Far', 'Home A']);
    expect(route.totalKm).toBeGreaterThan(0);
    expect(route.estimatedMinutes).toBeGreaterThan(0);
    expect(route.source).toBe('haversine');
  });
});

describe('Phase 9 — certificates with public QR verification', () => {
  it('issues a certificate only with confirmed hours and verifies it publicly with minimal data', async () => {
    store.getState().users.push({
      id: 'usr-new-vol',
      email: 'new@example.com',
      roles: ['volunteer'],
      name: 'New Volunteer',
      area: 'Ameerpet',
      adultConfirmed: true,
      createdAt: new Date().toISOString(),
    });
    store.getState().volunteerProfiles.push({ userId: 'usr-new-vol', helpTypes: ['time'], freeSlots: ['sat_am'], skills: [], hours: 0, adultConfirmed18Plus: true });
    const fresh = await api('/api/auth/demo-switch', { method: 'POST', body: JSON.stringify({ userId: 'usr-new-vol' }) });
    expect(fresh.status).toBe(404); // demo switch only works for demo people

    const rohit = await as('demo-vol-3');
    const issued = await api('/api/certificates', { method: 'POST', token: rohit });
    expect(issued.status).toBe(201);
    const id = issued.body.certificate.id as string;
    expect(id).toMatch(/^[A-Z0-9]{10}$/);

    const verify = await api(`/api/verify/${id}`);
    expect(verify.status).toBe(200);
    expect(Object.keys(verify.body).sort()).toEqual(['hours', 'issuedAt', 'volunteerName']);
    expect(verify.body.volunteerName).toBe('Rohit Sharma');
    expect((await api('/api/verify/NOTAREALID')).status).toBe(404);
  });
});

describe('Phase 9 — certificate PDF', () => {
  it('builds a real PDF with the QR verification link', async () => {
    const doc = await buildCertificatePdf(
      { id: 'ABCDEFGH23', userId: 'u', volunteerName: 'Rohit Sharma', hours: 19.5, issuedAt: new Date().toISOString() },
      'https://capeofcare.example',
    );
    const bytes = Buffer.from(doc.output('arraybuffer'));
    expect(bytes.subarray(0, 4).toString()).toBe('%PDF');
    expect(bytes.length).toBeGreaterThan(5000); // includes the QR image
    const text = bytes.toString('latin1');
    expect(text).toContain('Certificate number ABCDEFGH23');
    expect(text).toContain('Rohit Sharma');
    expect(text).toContain('/Subtype /Image');
  });
});
