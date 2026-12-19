import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import { createMemoryStore, type LocalStore } from '../local-server/store';
import { sweepTrips } from '../local-server/tracking';
import { ITEM_JPEG, takeHandoffPhoto } from './trustHelpers';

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
const post = (path: string, token?: string, body: unknown = {}) => api(path, { method: 'POST', token, body: JSON.stringify(body) });
const as = async (userId: string) => (await post('/api/auth/demo-switch', undefined, { userId })).body.token as string;

/** A point `metres` north of a place, stamped `secondsAgo` seconds in the past. */
const near = (p: { lat: number; lng: number }, metres: number, secondsAgo = 0) => ({
  lat: p.lat + metres / 111_320,
  lng: p.lng,
  accuracy: 15,
  at: new Date(Date.now() - secondsAgo * 1000).toISOString(),
});

/** Time passes on the road: shift the trip's clock back so the next real-time point is a plausible ride. */
function passTime(minutes: number) {
  const trip = store.getState().requests.find((r) => r.id === requestId)!.trip!;
  const back = (iso?: string) => (iso ? new Date(Date.parse(iso) - minutes * 60_000).toISOString() : iso);
  if (trip.lastPoint) trip.lastPoint.at = back(trip.lastPoint.at)!;
  if (trip.stillSince) trip.stillSince.at = back(trip.stillSince.at)!;
  trip.closestToHomeAt = back(trip.closestToHomeAt);
}

let requestId = '';
let meera = '';
let donor = '';
let home = '';
let admin = '';
const donorPin = { lat: 17.4301, lng: 78.4102 };
const homePin = { lat: 17.4417, lng: 78.4521 };

beforeAll(async () => {
  store = createMemoryStore();
  const server = createLocalApp(store, { enableDemoSwitch: true, locationGapMs: 0 }).listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  closeServer = () => new Promise((r, j) => server.close((e) => (e ? j(e) : r())));
  meera = await as('demo-vol-2');
  admin = await as('demo-admin-1');
  home = await as('demo-org-owner-1');
  const listing = store.getState().listings.find((l) => l.id === 'demo-listing-1')!;
  donor = await as(listing.donorId);
  requestId = (await post('/api/requests/reserve', home, { listingId: 'demo-listing-1', needItemId: 'demo-ni-1', delivery: 'volunteer' })).body.request.id;
});
afterAll(async () => {
  await closeServer();
});

describe('Live delivery tracking', () => {
  it('saves exact pins for the donor and the home (only the home’s own staff)', async () => {
    expect((await post('/api/account/pin', donor, { ...donorPin, source: 'manual' })).status).toBe(200);
    expect((await post('/api/organisations/demo-org-1/pin', donor, homePin)).status).toBe(403);
    expect((await post('/api/organisations/demo-org-1/pin', home, homePin)).status).toBe(200);
    const suggestion = await post('/api/geocode', donor, { address: 'Road 10, Jubilee Hills' });
    expect(suggestion.status).toBe(200);
    expect(suggestion.body.precise).toBe(false); // locality centre without Amazon Location
  });

  it('only lets a volunteer claim after agreeing to share live location', async () => {
    const refused = await post(`/api/requests/${requestId}/accept`, meera, {});
    expect(refused.status).toBe(403);
    expect(refused.body.rule).toBe('location-consent-required');
    expect((await post(`/api/requests/${requestId}/accept`, meera, { locationConsent: true })).status).toBe(200);
    const trip = (await api(`/api/requests/${requestId}/trip`, { token: meera })).body.trip;
    expect(trip.phase).toBe('to_pickup');
  });

  it('takes positions only from the volunteer carrying the item', async () => {
    expect((await post(`/api/requests/${requestId}/location`, donor, { points: [near(donorPin, 2000)] })).status).toBe(403);
    expect((await post(`/api/requests/${requestId}/location`, meera, { points: [] })).status).toBe(400);
    const sent = await post(`/api/requests/${requestId}/location`, meera, {
      points: [near(donorPin, 2500, 120), near(donorPin, 1800, 60)],
    });
    expect(sent.status).toBe(200);
    expect(sent.body.accepted).toBe(2);
    expect(sent.body.trip.etaMinutes).toBeGreaterThan(0);
    expect(sent.body.trip.etaSource).toBe('estimate');
  });

  it('shows the moving position to the donor before pickup, never to the home or outsiders', async () => {
    const donorView = (await api(`/api/requests/${requestId}/trip`, { token: donor })).body.trip;
    expect(donorView.canSeePosition).toBe(true);
    expect(donorView.position).toBeTruthy();
    expect(donorView.flags).toBeUndefined();
    const homeView = (await api(`/api/requests/${requestId}/trip`, { token: home })).body.trip;
    expect(homeView.canSeePosition).toBe(false);
    expect(homeView.position).toBeUndefined();
    expect(homeView.pickupTarget).toBeUndefined(); // the donor's home stays private
    expect((await api(`/api/requests/${requestId}/trip`, { token: await as('demo-vol-3') })).status).toBe(403);
    // Route replay: admins and the volunteer only.
    expect((await api(`/api/requests/${requestId}/trail`, { token: donor })).status).toBe(403);
    expect((await api(`/api/requests/${requestId}/trail`, { token: admin })).body.points).toHaveLength(2);
  });

  it('ignores an impossible jump and flags it', async () => {
    const jump = await post(`/api/requests/${requestId}/location`, meera, { points: [near(donorPin, 40_000, 0)] });
    expect(jump.body.rejected).toBe(1);
    const flags = (await api(`/api/requests/${requestId}/trip`, { token: admin })).body.trip.flags;
    expect(flags.map((f: { kind: string }) => f.kind)).toContain('impossible_jump');
  });

  it('marks arrival at the pickup from location', async () => {
    passTime(10);
    const arrived = await post(`/api/requests/${requestId}/location`, meera, { points: [near(donorPin, 60)] });
    expect(arrived.body.phase).toBe('at_pickup');
    const r = store.getState().requests.find((x) => x.id === requestId)!;
    expect(r.timeline.some((e) => e.status === 'at_pickup')).toBe(true);
  });

  it('needs a photo of the item at pickup, with no people in it', async () => {
    const code = (await api(`/api/requests/${requestId}/codes`, { token: donor })).body.pickupCode;
    const noPhoto = await post(`/api/requests/${requestId}/verify-pickup`, meera, { code });
    expect(noPhoto.status).toBe(403);
    expect(noPhoto.body.rule).toBe('handoff-photo-required');

    const selfie = await post(`/api/requests/${requestId}/handoff-photo`, meera, {
      stage: 'pickup',
      fileName: 'selfie-with-donor.jpg',
      mimeType: 'image/jpeg',
      dataBase64: ITEM_JPEG.toString('base64'),
    });
    expect(selfie.status).toBe(422);
    expect((await post(`/api/requests/${requestId}/handoff-photo`, donor, { stage: 'pickup', fileName: 'x.jpg', mimeType: 'image/jpeg', dataBase64: ITEM_JPEG.toString('base64') })).status).toBe(403);
    await takeHandoffPhoto(baseUrl, meera, requestId, 'pickup');

    const picked = await post(`/api/requests/${requestId}/verify-pickup`, meera, { code, position: near(donorPin, 40) });
    expect(picked.status).toBe(200);
    expect(picked.body.request.trip.pickup.verified).toBe(true);
    expect(picked.body.request.trip.pickup.photoUrl).toMatch(/handoffs/);
  });

  it('after pickup the home follows the item and the donor sees progress only', async () => {
    passTime(10);
    await post(`/api/requests/${requestId}/location`, meera, { points: [near(homePin, 2000)] });
    const homeView = (await api(`/api/requests/${requestId}/trip`, { token: home })).body.trip;
    expect(homeView.phase).toBe('to_home');
    expect(homeView.canSeePosition).toBe(true);
    expect(homeView.pickup.photoUrl).toBeTruthy(); // the home sees what was collected
    const donorView = (await api(`/api/requests/${requestId}/trip`, { token: donor })).body.trip;
    expect(donorView.canSeePosition).toBe(false);
    expect(donorView.position).toBeUndefined();
    expect(donorView.etaMinutes).toBeGreaterThan(0);
  });

  it('warns when the signal is lost, and the home and admins hear about a long silence', () => {
    const later = (min: number) => new Date(Date.now() + min * 60_000);
    expect(sweepTrips(store, later(6)).map((f) => f.kind)).toContain('signal_lost');
    expect(sweepTrips(store, later(16)).some((f) => f.kind === 'signal_lost' && f.escalated)).toBe(true);
    const notes = store.getState().notifications.filter((n) => n.kind === 'trip_alert');
    const homeOwner = store.getState().organisations.find((o) => o.id === 'demo-org-1')!.ownerId;
    expect(notes.some((n) => n.userId === 'demo-vol-2')).toBe(true);
    expect(notes.some((n) => n.userId === homeOwner && n.link === `/requests/${requestId}`)).toBe(true);
    // Admins can't open the delivery page (chat and codes are private), so they get the live trips tab.
    expect(notes.some((n) => n.userId === 'demo-admin-1' && n.link === '/admin?tab=live')).toBe(true);
  });

  it('flags a delivery code entered far from the home, without blocking it', async () => {
    // Location comes back: the long gap stays open for an admin.
    passTime(16);
    await post(`/api/requests/${requestId}/location`, meera, { points: [near(homePin, 300)] });
    const signal = store.getState().requests.find((r) => r.id === requestId)!.trip!.flags.find((f) => f.kind === 'signal_lost')!;
    expect(signal.recoveredAt).toBeTruthy();
    expect(signal.resolvedAt).toBeUndefined();
    expect((await api(`/api/requests/${requestId}/trip`, { token: meera })).body.trip.phase).toBe('arriving');
    await takeHandoffPhoto(baseUrl, meera, requestId, 'delivery');
    const code = (await api(`/api/requests/${requestId}/codes`, { token: home })).body.deliveryCode;
    const done = await post(`/api/requests/${requestId}/verify-delivery`, meera, { code, position: near(homePin, 2500) });
    expect(done.status).toBe(200);
    const trip = done.body.request.trip;
    expect(trip.phase).toBe('delivered');
    expect(trip.delivery.verified).toBe(false);
    expect(trip.canSeePosition).toBe(false); // sharing stops at delivery
    expect(trip.flags.map((f: { kind: string }) => f.kind)).toContain('handoff_far');
    // No more location after delivery.
    expect((await post(`/api/requests/${requestId}/location`, meera, { points: [near(homePin, 0)] })).status).toBe(403);
  });

  it('lists trips for admins, pauses claims at three open warnings, and resolving them lifts the pause', async () => {
    const live = await api('/api/admin/live', { token: admin });
    expect(live.status).toBe(200);
    const entry = live.body.trips.find((t: { requestId: string }) => t.requestId === requestId);
    expect(entry.trip.flags.filter((f: { resolvedAt?: string }) => !f.resolvedAt).length).toBeGreaterThanOrEqual(3);
    expect((await api('/api/admin/live', { token: meera })).status).toBe(403);

    const next = (await post('/api/requests/reserve', home, { listingId: 'demo-listing-8', needItemId: 'demo-ni-1', delivery: 'volunteer' })).body.request.id;
    const paused = await post(`/api/requests/${next}/accept`, meera, { locationConsent: true });
    expect(paused.status).toBe(403);
    expect(paused.body.rule).toBe('volunteer-under-review');

    expect((await post(`/api/requests/${requestId}/trip-flags/${entry.trip.flags[0].id}/resolve`, meera, { resolution: 'fine' })).status).toBe(403);
    for (const flag of entry.trip.flags.filter((f: { resolvedAt?: string }) => !f.resolvedAt)) {
      const ok = await post(`/api/requests/${requestId}/trip-flags/${flag.id}/resolve`, admin, { resolution: 'Called the volunteer; phone battery died.' });
      expect(ok.status).toBe(200);
    }
    expect((await post(`/api/requests/${next}/accept`, meera, { locationConsent: true })).status).toBe(200);
  });

  it('ends the trip when a volunteer hands a pickup back, and keeps it on record', async () => {
    const r = store.getState().requests.find((x) => x.status === 'accepted' && x.volunteerId === 'demo-vol-2')!;
    expect((await post(`/api/requests/${r.id}/release`, meera)).status).toBe(200);
    const after = store.getState().requests.find((x) => x.id === r.id)!;
    expect(after.trip?.phase).toBe('ended');
    expect((await post(`/api/requests/${r.id}/location`, meera, { points: [near(homePin, 0)] })).status).toBe(403);
  });
});
