import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import { createMemoryStore } from '../local-server/store';
import { listingDraftSchema } from '../shared/schemas';
import { ALL_CHECKS, HOME_REGISTRATION, confirmEmail, uploadCertificate } from './trustHelpers';

let baseUrl = '';
let closeServer: () => Promise<void>;

async function apiJson(path: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const body = await res.json();
  return { status: res.status, body };
}

beforeAll(async () => {
  const store = createMemoryStore();
  const app = createLocalApp(store, { enableDemoSwitch: true });
  const server = app.listen(0);
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
  closeServer = () =>
    new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
});

afterAll(async () => {
  await closeServer();
});

describe('Phase 1 — Flow 1: Auth, Roles, Admin Approval & Hyderabad Seed', () => {
  it('loads Hyderabad demo seed data with exact expected counts and isDemo flags', async () => {
    const adminSwitch = await apiJson('/api/auth/demo-switch', {
      method: 'POST',
      body: JSON.stringify({ userId: 'demo-admin-1' }),
    });
    expect(adminSwitch.status).toBe(200);
    const adminToken = adminSwitch.body.token as string;

    const [orgsRes, needsRes, listingsRes, volRes] = await Promise.all([
      apiJson('/api/organisations', { headers: { Authorization: `Bearer ${adminToken}` } }),
      apiJson('/api/needs'),
      apiJson('/api/listings'),
      apiJson('/api/volunteers', { headers: { Authorization: `Bearer ${adminToken}` } }),
    ]);

    expect(orgsRes.body.organisations).toHaveLength(3);
    expect(orgsRes.body.organisations.every((o: { isDemo?: boolean }) => o.isDemo === true)).toBe(true);
    expect(needsRes.body.needs).toHaveLength(6);
    expect(listingsRes.body.listings).toHaveLength(8);
    expect(volRes.body.volunteers).toHaveLength(4);
  });

  it('blocks anyone from self-assigning the admin role on signup or role update', async () => {
    const badSignup = await apiJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'hacker@example.com',
        password: 'Password123!',
        name: 'Sneaky User',
        area: 'Madhapur',
        roles: ['donor', 'admin'],
        adultConfirmed: true,
      }),
    });
    expect(badSignup.status).toBe(403);

    const goodSignup = await apiJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'donor.vol@example.com',
        password: 'Password123!',
        name: 'Riya Verma',
        area: 'Kondapur',
        addressPrivate: 'Flat 201, Kondapur, Hyderabad',
        roles: ['donor', 'volunteer'],
        adultConfirmed: true,
        volunteerHelpTypes: ['both'],
        volunteerFreeSlots: ['sat_am'],
      }),
    });
    expect(goodSignup.status).toBe(201);
    const token = goodSignup.body.token as string;

    const escalateAttempt = await apiJson('/api/auth/roles', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ roles: ['donor', 'admin'] }),
    });
    expect(escalateAttempt.status).toBe(403);
  });

  it('forces pending status on org creation, blocks unapproved org posting, and unlocks on admin approval', async () => {
    // Sign up new organisation staff user
    const orgSignup = await apiJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'staff@neworphanage.org',
        password: 'Password123!',
        name: 'Arjun Staff',
        area: 'Ameerpet',
        roles: ['organisation'],
        adultConfirmed: true,
      }),
    });
    expect(orgSignup.status).toBe(201);
    const orgToken = orgSignup.body.token as string;

    // Trust: nothing can be uploaded or registered until the email is confirmed.
    const early = await apiJson('/api/organisations/certificate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${orgToken}` },
      body: JSON.stringify({ fileName: 'c.pdf', mimeType: 'application/pdf', dataBase64: 'JVBERi0xLjQKJSVFT0YK' }),
    });
    expect(early.status).toBe(403);
    expect(early.body.rule).toBe('email-not-verified');
    await confirmEmail(baseUrl, orgToken, orgSignup.body.devVerificationCode as string);
    const certificateKey = await uploadCertificate(baseUrl, orgToken);

    // Attempt to inject status: 'approved' during registration
    const createOrg = await apiJson('/api/organisations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${orgToken}` },
      body: JSON.stringify({
        name: 'Ameerpet Hope Home',
        description: 'Community home supporting 20 children with school supplies.',
        area: 'Ameerpet',
        address: 'Road 4, Ameerpet, Hyderabad 500038',
        ...HOME_REGISTRATION,
        certificateKey,
        adultStaffConfirmed: true,
        status: 'approved',
      }),
    });
    expect(createOrg.status).toBe(201);
    expect(createOrg.body.organisation.status).toBe('pending');
    const orgId = createOrg.body.organisation.id as string;

    // Unapproved org cannot post a need
    const blockedNeed = await apiJson('/api/needs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${orgToken}` },
      body: JSON.stringify({
        orgId,
        title: 'Winter blankets for 10 kids',
        urgency: 'high',
        items: [{ category: 'blankets', title: 'Single warm blankets', quantityWanted: 10 }],
      }),
    });
    expect(blockedNeed.status).toBe(403);

    // Org owner cannot self-approve
    const selfApprove = await apiJson(`/api/admin/organisations/${orgId}/review`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${orgToken}` },
      body: JSON.stringify({ status: 'approved' }),
    });
    expect(selfApprove.status).toBe(403);

    // Admin approves org
    const adminSwitch = await apiJson('/api/auth/demo-switch', {
      method: 'POST',
      body: JSON.stringify({ userId: 'demo-admin-1' }),
    });
    const adminToken = adminSwitch.body.token as string;

    // Cedar: approval is refused until the admin has done all three checks.
    const unchecked = await apiJson(`/api/admin/organisations/${orgId}/review`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'approved', certificateChecked: true, phoneChecked: true }),
    });
    expect(unchecked.status).toBe(403);
    expect(unchecked.body.rule).toBe('home-checks-incomplete');

    const approveRes = await apiJson(`/api/admin/organisations/${orgId}/review`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'approved', ...ALL_CHECKS }),
    });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.organisation.status).toBe('approved');

    // Now approved org can post need
    const allowedNeed = await apiJson('/api/needs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${orgToken}` },
      body: JSON.stringify({
        orgId,
        title: 'Winter blankets for 10 kids',
        urgency: 'high',
        items: [{ category: 'blankets', title: 'Single warm blankets', quantityWanted: 10 }],
      }),
    });
    expect(allowedNeed.status).toBe(201);
    expect(allowedNeed.body.need.orgId).toBe(orgId);
  });

  it('redacts exact donor address and coordinates from public listing feeds', async () => {
    const res = await apiJson('/api/listings');
    expect(res.status).toBe(200);
    for (const listing of res.body.listings) {
      expect(listing.addressPrivate).toBeUndefined();
      expect(listing.lat).toBeUndefined();
      expect(listing.lng).toBeUndefined();
    }
  });

  it('rejects prohibited categories like money, cooked food, and medicines', () => {
    const moneyCheck = listingDraftSchema.safeParse({
      category: 'money',
      condition: 'new',
      quantity: 1,
      title: 'Cash donation',
      description: 'Sending 500 rupees',
    });
    expect(moneyCheck.success).toBe(false);

    const medicineCheck = listingDraftSchema.safeParse({
      category: 'clothes',
      condition: 'new',
      quantity: 5,
      title: 'Paracetamol tablets',
      description: 'Unused medicine strips',
    });
    expect(medicineCheck.success).toBe(false);
  });
});
