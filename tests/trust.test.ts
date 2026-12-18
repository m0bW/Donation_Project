import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import { createMemoryStore, type LocalStore } from '../local-server/store';
import { POLICY_IDS } from '../shared/server/policy';
import { confirmEmail } from './trustHelpers';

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
const post = (path: string, token?: string, body: unknown = {}) => api(path, { method: 'POST', token, body: JSON.stringify(body) });
const as = async (userId: string) => (await post('/api/auth/demo-switch', undefined, { userId })).body.token as string;
const listing = { category: 'blankets', condition: 'good', quantity: 2, title: 'Two fleece blankets', description: 'Washed, single bed' };

async function newVolunteer(email: string) {
  const s = await post('/api/auth/signup', undefined, {
    email, password: 'Password123!', name: 'New Volunteer', area: 'Madhapur', roles: ['volunteer', 'donor'], adultConfirmed: true,
    volunteerHelpTypes: ['delivery'], volunteerFreeSlots: ['sat_am'],
  });
  return { token: s.body.token as string, code: s.body.devVerificationCode as string, id: s.body.user.id as string };
}

beforeAll(async () => {
  store = createMemoryStore();
  const server = createLocalApp(store, { enableDemoSwitch: true }).listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  closeServer = () => new Promise((r, j) => server.close((e) => (e ? j(e) : r())));
});
afterAll(async () => closeServer());

describe('Trust rules (Cedar)', () => {
  it('loads every policy with a unique name', () => {
    expect(POLICY_IDS).toEqual(expect.arrayContaining(['email-not-verified', 'id-not-checked', 'new-volunteer-limit', 'home-checks-incomplete']));
  });

  it('blocks giving until the email code is entered, and limits wrong guesses', async () => {
    const v = await newVolunteer('giver@example.com');
    const blocked = await post('/api/listings', v.token, listing);
    expect(blocked.status).toBe(403);
    expect(blocked.body.rule).toBe('email-not-verified');

    const wrong = v.code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await post('/api/auth/verify-email', v.token, { code: wrong });
    expect((await post('/api/auth/verify-email', v.token, { code: v.code })).status).toBe(429);

    const fresh = await post('/api/auth/verify-email/resend', v.token);
    await confirmEmail(baseUrl, v.token, fresh.body.devVerificationCode);
    expect((await post('/api/listings', v.token, listing)).status).toBe(201);
    expect((await api('/api/auth/me', { token: v.token })).body.trust.emailVerified).toBe(true);
  });

  it('needs a home to see the photo ID before the first pickup, then one pickup at a time', async () => {
    const org = await as('demo-org-owner-1');
    const reserve = (listingId: string, needItemId: string) =>
      post('/api/requests/reserve', org, { listingId, needItemId, delivery: 'volunteer' });
    const r1 = (await reserve('demo-listing-1', 'demo-ni-1')).body.request.id;
    const r2 = (await reserve('demo-listing-8', 'demo-ni-1')).body.request.id;

    const v = await newVolunteer('carrier@example.com');
    await confirmEmail(baseUrl, v.token, v.code);
    const noId = await post(`/api/requests/${r1}/accept`, v.token, { locationConsent: true });
    expect(noId.status).toBe(403);
    expect(noId.body.rule).toBe('id-not-checked');

    // The volunteer visits Sneha Balala Nilayam; staff see the ID and approve.
    const asked = await post('/api/organisations/demo-org-1/approvals', v.token);
    expect(asked.status).toBe(201);
    const id = encodeURIComponent(asked.body.approval.id);
    expect((await post(`/api/approvals/${id}/review`, org, { status: 'approved' })).body.error).toMatch(/photo ID/);
    expect((await post(`/api/approvals/${id}/review`, org, { status: 'approved', idSeen: true })).status).toBe(200);
    expect((await api('/api/auth/me', { token: v.token })).body.trust.idCheckedBy).toEqual(['Sneha Balala Nilayam']);

    expect((await post(`/api/requests/${r1}/accept`, v.token, { locationConsent: true })).status).toBe(200);
    const second = await post(`/api/requests/${r2}/accept`, v.token, { locationConsent: true });
    expect(second.status).toBe(403);
    expect(second.body.rule).toBe('new-volunteer-limit');

    // An experienced volunteer (hours confirmed by homes) can pool both.
    expect((await post(`/api/requests/${r2}/accept`, await as('demo-vol-2'), { locationConsent: true })).status).toBe(200);
  });

  it("keeps a home's phone number and certificate away from the public", async () => {
    const pub = (await api('/api/organisations')).body.organisations.find((o: any) => o.id === 'demo-org-1');
    expect(pub.contactPhone).toBeUndefined();
    expect(pub.certificateKey).toBeUndefined();
    expect(pub.verification).toMatchObject({ certificateChecked: true, registrationChecked: true, phoneChecked: true, checkedBy: '' });
    const admin = (await api('/api/organisations', { token: await as('demo-admin-1') })).body.organisations.find((o: any) => o.id === 'demo-org-1');
    expect(admin.contactPhone).toBe('+91 98480 00101');
  });

  it('rejects a certificate whose contents are not really a PDF', async () => {
    const org = await as('demo-org-owner-3');
    const fake = await post('/api/organisations/certificate', org, {
      fileName: 'cert.pdf', mimeType: 'application/pdf', dataBase64: Buffer.from('MZ not a pdf at all').toString('base64'),
    });
    expect(fake.status).toBe(400);
  });
});
