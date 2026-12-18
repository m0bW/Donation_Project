import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import { createMemoryStore, type LocalStore } from '../local-server/store';
import { ALL_CHECKS, HOME_REGISTRATION, confirmEmail, takeHandoffPhoto, uploadCertificate } from './trustHelpers';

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

async function as(userId: string) {
  return (await post('/api/auth/demo-switch', undefined, { userId })).body.token as string;
}

function listing(over: Record<string, unknown> = {}) {
  return { category: 'blankets', condition: 'good', quantity: 3, title: 'Three warm blankets', description: 'Clean single-bed blankets', ...over };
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

describe('Item 5 — account basics', () => {
  it('edits the profile, changes the password and signs out older sessions', async () => {
    const signup = await post('/api/auth/signup', undefined, {
      email: 'riya@example.com', password: 'Password123!', name: 'Riya', area: 'Kondapur', roles: ['donor'], adultConfirmed: true,
    });
    const oldToken = signup.body.token as string;

    const edited = await api('/api/auth/me', { method: 'PATCH', token: oldToken, body: JSON.stringify({ name: 'Riya Verma', area: 'Ameerpet', addressPrivate: 'Flat 4, Ameerpet' }) });
    expect(edited.body.user).toMatchObject({ name: 'Riya Verma', area: 'Ameerpet', addressPrivate: 'Flat 4, Ameerpet' });
    expect(edited.body.user.lat).toBeCloseTo(17.4375);

    expect((await post('/api/auth/password', oldToken, { currentPassword: 'wrong', newPassword: 'NewPass456!' })).status).toBe(400);
    await new Promise((r) => setTimeout(r, 5));
    const changed = await post('/api/auth/password', oldToken, { currentPassword: 'Password123!', newPassword: 'NewPass456!' });
    expect(changed.status).toBe(200);
    expect((await api('/api/auth/me', { token: oldToken })).status).toBe(401);
    expect((await api('/api/auth/me', { token: changed.body.token })).status).toBe(200);
    expect((await post('/api/auth/login', undefined, { email: 'riya@example.com', password: 'NewPass456!' })).status).toBe(200);
  });

  it('resets a forgotten password with a one-time link, without revealing who has an account', async () => {
    const unknown = await post('/api/auth/forgot', undefined, { email: 'nobody@example.com' });
    const known = await post('/api/auth/forgot', undefined, { email: 'riya@example.com' });
    expect(unknown.body.message).toBe(known.body.message);
    expect(unknown.body.devResetLink).toBeUndefined();
    const token = new URL(known.body.devResetLink, 'http://x').searchParams.get('token')!;

    expect((await post('/api/auth/reset', undefined, { token, newPassword: 'short' })).status).toBe(400);
    const reset = await post('/api/auth/reset', undefined, { token, newPassword: 'Reset789!!' });
    expect(reset.status).toBe(200);
    expect((await post('/api/auth/login', undefined, { email: 'riya@example.com', password: 'Reset789!!' })).status).toBe(200);
    expect((await post('/api/auth/reset', undefined, { token, newPassword: 'Again789!!' })).status).toBe(400);
  });
});

describe('Items 2, 3 & 4 — offers, undo actions and notifications', () => {
  it('"I can give this" offers to the home, which accepts; the donor is told', async () => {
    const donor = await as('demo-donor-1');
    const wrong = await post('/api/listings', donor, listing({ category: 'toys', title: 'A toy train', offerToNeedItemId: 'demo-ni-3' }));
    expect(wrong.status).toBe(400);
    expect(store.getState().listings.some((l) => l.title === 'A toy train')).toBe(false);

    const created = await post('/api/listings', donor, listing({ offerToNeedItemId: 'demo-ni-3', deliveryPreference: 'donor' }));
    expect(created.status).toBe(201);
    const id = created.body.listing.id;

    const org = await as('demo-org-owner-1');
    const offers = await api('/api/offers', { token: org });
    expect(offers.body.offers.map((o: { listing: { id: string } }) => o.listing.id)).toContain(id);
    const orgNotes = await api('/api/notifications', { token: org });
    expect(orgNotes.body.notifications.some((n: { kind: string }) => n.kind === 'offer_received')).toBe(true);

    expect((await post(`/api/offers/${id}/respond`, await as('demo-org-owner-2'), { accept: true })).status).toBe(403);
    const accepted = await post(`/api/offers/${id}/respond`, org, { accept: true });
    expect(accepted.status).toBe(201);
    expect(accepted.body.request.delivery).toBe('donor');
    const donorNotes = await api('/api/notifications', { token: donor });
    expect(donorNotes.body.notifications.some((n: { kind: string }) => n.kind === 'reserved')).toBe(true);
  });

  it('a declined offer stays listed for other homes', async () => {
    const donor = await as('demo-donor-1');
    const created = await post('/api/listings', donor, listing({ title: 'Two fleece blankets', offerToNeedItemId: 'demo-ni-3' }));
    const id = created.body.listing.id;
    expect((await post(`/api/offers/${id}/respond`, await as('demo-org-owner-1'), { accept: false })).status).toBe(200);
    const l = store.getState().listings.find((x) => x.id === id)!;
    expect(l.status).toBe('available');
    expect(l.offeredToNeedItemId).toBeUndefined();
  });

  it('edits and withdraws listings; editing stops once reserved', async () => {
    const donor = await as('demo-donor-1');
    const id = (await post('/api/listings', donor, listing({ title: 'Five steel plates', category: 'utensils' }))).body.listing.id;
    const edited = await api(`/api/listings/${id}`, { method: 'PATCH', token: donor, body: JSON.stringify({ quantity: 6, title: 'Six steel plates' }) });
    expect(edited.body.listing).toMatchObject({ quantity: 6, title: 'Six steel plates' });
    expect((await api(`/api/listings/${id}`, { method: 'PATCH', token: await as('demo-donor-vol-1'), body: JSON.stringify({ quantity: 1 }) })).status).toBe(404);

    const org = await as('demo-org-owner-2');
    const reserved = await post('/api/requests/reserve', org, { listingId: id, needItemId: 'demo-ni-5' });
    expect(reserved.status).toBe(201);
    expect((await api(`/api/listings/${id}`, { method: 'PATCH', token: donor, body: JSON.stringify({ quantity: 1 }) })).status).toBe(409);

    // Withdrawing a reserved item cancels its handoff and gives the pledge back.
    const pledgedBefore = store.getState().needItems.find((n) => n.id === 'demo-ni-5')!.quantityPledged;
    expect((await post(`/api/listings/${id}/withdraw`, donor)).status).toBe(200);
    const state = store.getState();
    expect(state.listings.find((l) => l.id === id)).toMatchObject({ status: 'removed', removedReason: 'withdrawn' });
    expect(state.requests.find((r) => r.id === reserved.body.request.id)!.status).toBe('cancelled');
    expect(state.needItems.find((n) => n.id === 'demo-ni-5')!.quantityPledged).toBe(pledgedBefore - 6);
    const orgNotes = await api('/api/notifications', { token: org });
    expect(orgNotes.body.notifications.some((n: { kind: string }) => n.kind === 'cancelled')).toBe(true);
  });

  it('home cancels, volunteer hands back, home resets a locked handoff', async () => {
    const org = await as('demo-org-owner-1');
    const r1 = (await post('/api/requests/reserve', org, { listingId: 'demo-listing-1', needItemId: 'demo-ni-1', delivery: 'volunteer' })).body.request.id;
    expect((await post(`/api/requests/${r1}/cancel`, await as('demo-vol-3'))).status).toBe(403);
    expect((await post(`/api/requests/${r1}/cancel`, org, { reason: 'We got notebooks elsewhere' })).status).toBe(200);
    expect(store.getState().listings.find((l) => l.id === 'demo-listing-1')!.status).toBe('available');

    const r2 = (await post('/api/requests/reserve', org, { listingId: 'demo-listing-8', needItemId: 'demo-ni-1', delivery: 'volunteer' })).body.request.id;
    const meera = await as('demo-vol-2');
    await post(`/api/requests/${r2}/accept`, meera, { locationConsent: true });
    expect((await post(`/api/requests/${r2}/release`, meera)).status).toBe(200);
    expect(store.getState().requests.find((r) => r.id === r2)).toMatchObject({ status: 'pending', volunteerId: undefined });

    await post(`/api/requests/${r2}/accept`, meera, { locationConsent: true });
    expect((await post(`/api/requests/${r2}/unlock`, org)).status).toBe(409); // not locked yet
    await takeHandoffPhoto(baseUrl, meera, r2, 'pickup');
    for (let i = 0; i < 5; i += 1) await post(`/api/requests/${r2}/verify-pickup`, meera, { code: '000000' });
    expect((await post(`/api/requests/${r2}/verify-pickup`, meera, { code: '000000' })).status).toBe(423);
    expect((await post(`/api/requests/${r2}/unlock`, org)).status).toBe(200);
    expect(store.getState().requests.find((r) => r.id === r2)!.attempts).toBe(0);
  });

  it('homes close and reopen a need; chat notifications collapse into one', async () => {
    const org = await as('demo-org-owner-2');
    expect((await post('/api/needs/demo-need-6/close', org)).body.need.status).toBe('closed');
    expect((await post('/api/needs/demo-need-6/reopen', org)).body.need.status).toBe('open');
    expect((await post('/api/needs/demo-need-1/close', org)).status).toBe(403);

    const lakshmi = await as('demo-org-owner-1');
    const reqId = (await post('/api/requests/reserve', lakshmi, { listingId: 'demo-listing-3', needItemId: 'demo-ni-2', delivery: 'donor' })).body.request.id;
    const donor = await as('demo-donor-1');
    await post('/api/notifications/read-all', lakshmi);
    await post(`/api/requests/${reqId}/messages`, donor, { text: 'Coming on Sunday' });
    await post(`/api/requests/${reqId}/messages`, donor, { text: 'Around 11am' });
    const notes = await api('/api/notifications', { token: lakshmi });
    const chat = notes.body.notifications.filter((n: { kind: string; readAt?: string }) => n.kind === 'message' && !n.readAt);
    expect(chat).toHaveLength(1);
    expect(chat[0].body).toBe('Around 11am');
    expect(notes.body.unreadCount).toBeGreaterThanOrEqual(1);
  });
});

describe('Item 1 — what to do next, per role', () => {
  it('gives each role its own next steps with working inline actions', async () => {
    const admin = await as('demo-admin-1');
    const adminTasks = (await api('/api/home/tasks', { token: admin })).body.tasks;
    expect(adminTasks[0].title).toMatch(/waiting for review/);

    const lakshmi = await as('demo-org-owner-1');
    const orgTasks = (await api('/api/home/tasks', { token: lakshmi })).body.tasks as { id: string; title: string; hrefLabel?: string; actions?: { label: string; method: string; path: string; body?: unknown }[] }[];
    const fatima = orgTasks.find((t) => /wants to volunteer/.test(t.title)); // Fatima, from the seed
    expect(fatima?.hrefLabel).toBe('Check ID and approve'); // no one-tap approve: staff must see the ID
    expect(fatima?.actions?.map((x) => x.label)).toEqual(['Decline']);
    const suggestion = orgTasks.find((t) => t.id.startsWith('o-suggest-'));
    expect(suggestion?.actions?.[0].label).toBe('Reserve');
    // The inline action is a real API call.
    const a = suggestion!.actions![0];
    expect((await api(a.path, { method: a.method, token: lakshmi, body: JSON.stringify(a.body) })).status).toBe(201);

    const pending = await as('demo-org-owner-3');
    expect((await api('/api/home/tasks', { token: pending })).body.tasks[0].title).toMatch(/waiting for approval/);

    const rohit = await as('demo-vol-3');
    const volTasks = (await api('/api/home/tasks', { token: rohit })).body.tasks as { title: string }[];
    expect(volTasks.some((t) => /Saturday reading circle/.test(t.title))).toBe(true);
  });
});

describe('Item 8 — search and filters', () => {
  it('filters items and needs by words, category, area and urgency', async () => {
    const items = (await api('/api/listings?q=chess')).body.listings as { title: string }[];
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((l) => /chess/i.test(l.title))).toBe(true);
    expect((await api('/api/listings?category=books&area=Kukatpally')).body.listings.every((l: { category: string; area: string }) => l.category === 'books' && l.area === 'Kukatpally')).toBe(true);
    const needs = (await api('/api/needs?category=utensils')).body.needs as { id: string }[];
    expect(needs.map((n) => n.id)).toContain('demo-need-4');
    expect((await api('/api/needs?urgency=low')).body.needs.every((n: { urgency: string }) => n.urgency === 'low')).toBe(true);
    expect((await api('/api/needs?q=thali')).body.needs.map((n: { id: string }) => n.id)).toEqual(['demo-need-4']);
  });
});

describe('Item 10 — admin tools', () => {
  it('handles reports, suspends people and lists stuck handoffs', async () => {
    const reporter = await as('demo-vol-4');
    expect((await post('/api/reports', reporter, { targetType: 'listing', targetId: 'demo-listing-4', reason: 'ok' })).status).toBe(400);
    const report = await post('/api/reports', reporter, { targetType: 'listing', targetId: 'demo-listing-4', reason: 'Pieces are missing from this set' });
    expect(report.status).toBe(201);

    expect((await api('/api/admin/reports', { token: reporter })).status).toBe(403);
    const admin = await as('demo-admin-1');
    const list = await api('/api/admin/reports', { token: admin });
    expect(list.body.reports[0].target).toMatch(/chess/i);
    expect((await post(`/api/admin/reports/${report.body.report.id}/resolve`, admin, { action: 'remove' })).status).toBe(200);
    expect(store.getState().listings.find((l) => l.id === 'demo-listing-4')).toMatchObject({ status: 'removed', removedReason: 'admin' });
    const notes = await api('/api/notifications', { token: reporter });
    expect(notes.body.notifications.some((n: { kind: string }) => n.kind === 'report_resolved')).toBe(true);

    const users = await api('/api/admin/users?q=fatima', { token: admin });
    expect(users.body.users).toHaveLength(1);
    expect((await post('/api/admin/users/demo-admin-1/suspend', admin, { suspended: true })).status).toBe(400);
    expect((await post('/api/admin/users/demo-vol-4/suspend', admin, { suspended: true })).status).toBe(200);
    expect((await api('/api/auth/me', { token: reporter })).status).toBe(401);
    expect((await post('/api/auth/login', undefined, { email: 'fatima.vol@capeofcare.local', password: 'DemoPass123!' })).status).toBe(403);
    await post('/api/admin/users/demo-vol-4/suspend', admin, { suspended: false });
    expect((await post('/api/auth/login', undefined, { email: 'fatima.vol@capeofcare.local', password: 'DemoPass123!' })).status).toBe(200);

    // The handoff locked in an earlier test was reset; lock a fresh one and see it listed.
    const r = store.getState().requests.find((x) => x.status === 'accepted')!;
    r.attempts = 5;
    const stuck = await api('/api/admin/handoffs', { token: admin });
    expect(stuck.body.handoffs.find((h: { id: string }) => h.id === r.id)?.reason).toMatch(/Locked/);
    expect((await post(`/api/requests/${r.id}/cancel`, admin, { reason: 'Stuck' })).status).toBe(200);
  });
});

describe('Registering a home', () => {
  it('creates a pending home and tells every admin, who can then approve it', async () => {
    const signup = await post('/api/auth/signup', undefined, {
      email: 'staff@hopehome.example', password: 'Password123!', name: 'Home Staff', area: 'Kukatpally', roles: ['organisation'], adultConfirmed: true,
    });
    const staff = signup.body.token as string;
    await confirmEmail(baseUrl, staff, signup.body.devVerificationCode);
    const reg = await post('/api/organisations', staff, {
      name: 'Hope Home', description: '30 boys aged 8 to 15', area: 'Kukatpally', address: 'Road 4, Kukatpally',
      ...HOME_REGISTRATION, certificateKey: await uploadCertificate(baseUrl, staff), adultStaffConfirmed: true,
    });
    expect(reg.status).toBe(201);
    expect(reg.body.organisation.status).toBe('pending');

    const admin = await as('demo-admin-1');
    const inbox = await api('/api/notifications', { token: admin });
    expect(inbox.body.notifications[0]).toMatchObject({ kind: 'org_submitted', title: 'Hope Home asked to join', link: '/admin' });

    await post(`/api/admin/organisations/${reg.body.organisation.id}/review`, admin, { status: 'approved', ...ALL_CHECKS });
    const staffInbox = await api('/api/notifications', { token: staff });
    expect(staffInbox.body.notifications.some((n: { kind: string }) => n.kind === 'org_reviewed')).toBe(true);
  });
});
