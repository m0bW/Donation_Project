import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import { createMemoryStore } from '../local-server/store';

async function startTestApp(opts: { atomicDelayMs?: number } = {}) {
  const store = createMemoryStore();
  const app = createLocalApp(store, {
    enableDemoSwitch: true,
    atomicDelayMs: opts.atomicDelayMs,
  });
  const server = app.listen(0);
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const close = () =>
    new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  return { baseUrl, close, store };
}

async function apiJson(baseUrl: string, path: string, init: RequestInit = {}) {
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

async function switchDemo(baseUrl: string, userId: string): Promise<string> {
  const res = await apiJson(baseUrl, '/api/auth/demo-switch', {
    method: 'POST',
    body: JSON.stringify({ userId }),
  });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

describe('Phase 5 — Flow 5: Volunteer Enrolment, Feed Matching & Atomic Claims', () => {
  it('enforces 18+ confirmation on volunteer profile enrolment and updates area/slots', async () => {
    const { baseUrl, close } = await startTestApp();
    try {
      const signup = await apiJson(baseUrl, '/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
          email: 'donor.only@example.com',
          password: 'Password123!',
          name: 'Neha Donor',
          area: 'LB Nagar',
          roles: ['donor'],
          adultConfirmed: true,
        }),
      });
      expect(signup.status).toBe(201);
      const token = signup.body.token as string;

      // Missing 18+ confirmation must fail
      const badProfile = await apiJson(baseUrl, '/api/volunteers/me', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          area: 'Jubilee Hills',
          helpTypes: ['delivery'],
          freeSlots: ['sat_am'],
          skills: ['two_wheeler'],
          adultConfirmed18Plus: false,
        }),
      });
      expect(badProfile.status).toBe(400);

      // Valid 18+ volunteer enrolment
      const okProfile = await apiJson(baseUrl, '/api/volunteers/me', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          area: 'Jubilee Hills',
          helpTypes: ['delivery'],
          freeSlots: ['sat_am', 'weekday_eve'],
          skills: ['two_wheeler'],
          adultConfirmed18Plus: true,
        }),
      });
      expect(okProfile.status).toBe(200);
      expect(okProfile.body.user.roles).toContain('volunteer');
      expect(okProfile.body.user.roles).not.toContain('admin');
      expect(okProfile.body.volunteerProfile.adultConfirmed18Plus).toBe(true);
      expect(okProfile.body.user.area).toBe('Jubilee Hills');
    } finally {
      await close();
    }
  });

  it('filters delivery feed by Hyderabad area & free slots while hiding private donor address until accepted', async () => {
    const { baseUrl, close } = await startTestApp();
    try {
      const approvedOrgToken = await switchDemo(baseUrl, 'demo-org-owner-1');
      const pendingOrgToken = await switchDemo(baseUrl, 'demo-org-owner-3');

      // Pending org is blocked from reserving
      const blockedReserve = await apiJson(baseUrl, '/api/requests/reserve', {
        method: 'POST',
        headers: { Authorization: `Bearer ${pendingOrgToken}` },
        body: JSON.stringify({
          listingId: 'demo-listing-1',
          needItemId: 'demo-ni-1',
          delivery: 'volunteer',
        }),
      });
      expect(blockedReserve.status).toBe(403);

      // Approved org reserves demo-listing-1 (Jubilee Hills, pickupSlot: sat_am, Qty 12)
      const reserved = await apiJson(baseUrl, '/api/requests/reserve', {
        method: 'POST',
        headers: { Authorization: `Bearer ${approvedOrgToken}` },
        body: JSON.stringify({
          listingId: 'demo-listing-1',
          needItemId: 'demo-ni-1',
          delivery: 'volunteer',
        }),
      });
      expect(reserved.status).toBe(201);
      const requestId = reserved.body.request.id as string;
      expect(reserved.body.listing.status).toBe('reserved');
      expect(reserved.body.needItem.quantityPledged).toBe(17); // 5 initial + 12 reserved

      // Matching volunteer: demo-donor-vol-1 (Madhapur ~2.4km from Jubilee Hills, freeSlots includes sat_am)
      const matchingVolToken = await switchDemo(baseUrl, 'demo-donor-vol-1');
      const matchedFeed = await apiJson(baseUrl, '/api/requests/delivery-feed', {
        headers: { Authorization: `Bearer ${matchingVolToken}` },
      });
      expect(matchedFeed.status).toBe(200);
      expect(matchedFeed.body.eligibleForDelivery).toBe(true);
      expect(matchedFeed.body.items).toHaveLength(1);
      expect(matchedFeed.body.items[0].request.id).toBe(requestId);
      expect(matchedFeed.body.items[0].listing.addressPrivate).toBeUndefined();
      expect(matchedFeed.body.items[0].listing.lat).toBeUndefined();
      expect(matchedFeed.body.items[0].listing.lng).toBeUndefined();

      // Non-matching volunteer: demo-vol-2 (Secunderabad >10km away, slots sat_pm/sun_pm only)
      const nonMatchingVolToken = await switchDemo(baseUrl, 'demo-vol-2');
      const filteredFeed = await apiJson(baseUrl, '/api/requests/delivery-feed', {
        headers: { Authorization: `Bearer ${nonMatchingVolToken}` },
      });
      expect(filteredFeed.status).toBe(200);
      expect(filteredFeed.body.items).toHaveLength(0);

      // Same volunteer with showAll=true sees the open pickup
      const citywideFeed = await apiJson(baseUrl, '/api/requests/delivery-feed?showAll=true', {
        headers: { Authorization: `Bearer ${nonMatchingVolToken}` },
      });
      expect(citywideFeed.status).toBe(200);
      expect(citywideFeed.body.items).toHaveLength(1);

      // Time-only volunteer (demo-vol-3) cannot accept delivery requests
      const timeOnlyToken = await switchDemo(baseUrl, 'demo-vol-3');
      const timeFeed = await apiJson(baseUrl, '/api/requests/delivery-feed', {
        headers: { Authorization: `Bearer ${timeOnlyToken}` },
      });
      expect(timeFeed.body.eligibleForDelivery).toBe(false);
      expect(timeFeed.body.items).toHaveLength(0);

      const timeAccept = await apiJson(baseUrl, `/api/requests/${requestId}/accept`, {
        method: 'POST',
        body: JSON.stringify({ locationConsent: true }),
        headers: { Authorization: `Bearer ${timeOnlyToken}` },
      });
      expect(timeAccept.status).toBe(403);
    } finally {
      await close();
    }
  });

  it('guarantees atomic single-winner reservation under concurrent reserve requests (1 succeeds, 1 gets 409)', async () => {
    const { baseUrl, close } = await startTestApp({ atomicDelayMs: 30 });
    try {
      // demo-org-owner-1 has demo-ni-2 (books), demo-org-owner-2 has demo-ni-7 (books)
      const org1Token = await switchDemo(baseUrl, 'demo-org-owner-1');
      const org2Token = await switchDemo(baseUrl, 'demo-org-owner-2');

      const [res1, res2] = await Promise.all([
        apiJson(baseUrl, '/api/requests/reserve', {
          method: 'POST',
          headers: { Authorization: `Bearer ${org1Token}` },
          body: JSON.stringify({
            listingId: 'demo-listing-3', // books
            needItemId: 'demo-ni-2', // books (Sneha)
            delivery: 'volunteer',
          }),
        }),
        apiJson(baseUrl, '/api/requests/reserve', {
          method: 'POST',
          headers: { Authorization: `Bearer ${org2Token}` },
          body: JSON.stringify({
            listingId: 'demo-listing-3', // books
            needItemId: 'demo-ni-7', // books (Asha)
            delivery: 'volunteer',
          }),
        }),
      ]);

      const statuses = [res1.status, res2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);
    } finally {
      await close();
    }
  });

  it('guarantees atomic single-volunteer claim under concurrent accept requests (1 succeeds, 1 gets 409) and reveals donor address only to winner', async () => {
    const { baseUrl, close } = await startTestApp({ atomicDelayMs: 30 });
    try {
      const orgToken = await switchDemo(baseUrl, 'demo-org-owner-1');
      const reserved = await apiJson(baseUrl, '/api/requests/reserve', {
        method: 'POST',
        headers: { Authorization: `Bearer ${orgToken}` },
        body: JSON.stringify({
          listingId: 'demo-listing-1',
          needItemId: 'demo-ni-1',
          delivery: 'volunteer',
        }),
      });
      expect(reserved.status).toBe(201);
      const requestId = reserved.body.request.id as string;

      // Two 18+ delivery volunteers race to accept the exact same request
      const vol1Token = await switchDemo(baseUrl, 'demo-donor-vol-1');
      const vol2Token = await switchDemo(baseUrl, 'demo-vol-2');

      const [accept1, accept2] = await Promise.all([
        apiJson(baseUrl, `/api/requests/${requestId}/accept`, {
          method: 'POST',
          body: JSON.stringify({ locationConsent: true }),
          headers: { Authorization: `Bearer ${vol1Token}` },
        }),
        apiJson(baseUrl, `/api/requests/${requestId}/accept`, {
          method: 'POST',
          body: JSON.stringify({ locationConsent: true }),
          headers: { Authorization: `Bearer ${vol2Token}` },
        }),
      ]);

      const statuses = [accept1.status, accept2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 409]);

      const winner = accept1.status === 200 ? accept1 : accept2;
      const loserToken = accept1.status === 200 ? vol2Token : vol1Token;

      expect(winner.body.request.status).toBe('accepted');
      expect(winner.body.donorPickupAddress).toContain('Jubilee Hills');

      // Losing volunteer cannot see the accepted request or donor address via /api/requests/mine
      const loserMine = await apiJson(baseUrl, '/api/requests/mine', {
        headers: { Authorization: `Bearer ${loserToken}` },
      });
      expect(loserMine.status).toBe(200);
      expect(loserMine.body.requests).toHaveLength(0);
    } finally {
      await close();
    }
  });
});
