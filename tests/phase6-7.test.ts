import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import { createMemoryStore, type LocalStore } from '../local-server/store';
import { deriveCustodyCode, getCustodySecret, initCustodyHashes } from '../shared/server/custody';
import { takeHandoffPhoto } from './trustHelpers';

let baseUrl = '';
let store: LocalStore;
let closeServer: () => Promise<void>;

async function api(path: string, init: RequestInit & { token?: string } = {}) {
  const { token, ...rest } = init;
  const res = await fetch(`${baseUrl}${path}`, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(rest.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function tokenFor(userId: string): Promise<string> {
  const res = await api('/api/auth/demo-switch', { method: 'POST', body: JSON.stringify({ userId }) });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

beforeAll(async () => {
  store = createMemoryStore();
  const app = createLocalApp(store, { enableDemoSwitch: true });
  const server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

afterAll(async () => {
  await closeServer();
});

function insertRequest(opts: {
  id: string;
  listingId: string;
  needItemId: string;
  orgId: string;
  donorId: string;
  delivery: 'volunteer' | 'donor';
  volunteerId?: string;
  status: 'pending' | 'accepted' | 'picked_up' | 'delivered' | 'cancelled';
}) {
  const state = store.getState();
  const custody = initCustodyHashes(opts.id, opts.delivery, getCustodySecret());
  const now = new Date().toISOString();
  state.requests.push({
    id: opts.id,
    listingId: opts.listingId,
    needItemId: opts.needItemId,
    orgId: opts.orgId,
    donorId: opts.donorId,
    delivery: opts.delivery,
    volunteerId: opts.volunteerId,
    status: opts.status,
    ...custody,
    timeline: [{ status: opts.status, at: now, actorRole: 'organisation' }],
    createdAt: now,
  });
  const listing = state.listings.find((l) => l.id === opts.listingId);
  if (listing) listing.status = 'reserved';
}

describe('Phase 6 & 7 — Chain of custody, participant chat & address privacy', () => {
  it('stores only salted hashes in Request and never persists plaintext codes', () => {
    const reqId = 'test-req-hashes';
    insertRequest({
      id: reqId,
      listingId: 'demo-listing-1',
      needItemId: 'demo-ni-1',
      orgId: 'demo-org-1',
      donorId: 'demo-donor-1',
      delivery: 'volunteer',
      volunteerId: 'demo-vol-2',
      status: 'accepted',
    });

    const stored = store.getState().requests.find((r) => r.id === reqId)!;
    const pickupPlain = deriveCustodyCode(getCustodySecret(), reqId, stored.codeSalt!, 'pickup');
    const deliveryPlain = deriveCustodyCode(getCustodySecret(), reqId, stored.codeSalt!, 'delivery');
    const serialized = JSON.stringify(stored);

    expect(stored.pickupCodeHash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.deliveryCodeHash).toMatch(/^[a-f0-9]{64}$/);
    expect(serialized).not.toContain(pickupPlain);
    expect(serialized).not.toContain(deliveryPlain);
  });

  it('shows pickup/delivery codes only to the authorised party and completes volunteer 2-step custody', async () => {
    const reqId = 'test-req-vol-flow';
    // demo-listing-1 has quantity 12; demo-ni-1 has wanted 15, received 3 -> 3+12 = 15 (fulfills demo-need-1 only when demo-ni-2 is also met; let's check both)
    insertRequest({
      id: reqId,
      listingId: 'demo-listing-1',
      needItemId: 'demo-ni-1',
      orgId: 'demo-org-1',
      donorId: 'demo-donor-1',
      delivery: 'volunteer',
      volunteerId: 'demo-vol-2',
      status: 'accepted',
    });

    const donorToken = await tokenFor('demo-donor-1');
    const volToken = await tokenFor('demo-vol-2');
    const orgToken = await tokenFor('demo-org-owner-1');
    const beforeHours = store.getState().volunteerProfiles.find((v) => v.userId === 'demo-vol-2')!.hours;
    const beforeReceived = store.getState().needItems.find((ni) => ni.id === 'demo-ni-1')!.quantityReceived;

    // Code visibility check
    const donorCodes = await api(`/api/requests/${reqId}/codes`, { token: donorToken });
    expect(donorCodes.status).toBe(200);
    expect(donorCodes.body.pickupCode).toMatch(/^\d{6}$/);
    expect(donorCodes.body.deliveryCode).toBeUndefined();

    const orgCodes = await api(`/api/requests/${reqId}/codes`, { token: orgToken });
    expect(orgCodes.status).toBe(200);
    expect(orgCodes.body.deliveryCode).toMatch(/^\d{6}$/);
    expect(orgCodes.body.pickupCode).toBeUndefined();

    const volCodes = await api(`/api/requests/${reqId}/codes`, { token: volToken });
    expect(volCodes.status).toBe(200);
    expect(volCodes.body.pickupCode).toBeUndefined();
    expect(volCodes.body.deliveryCode).toBeUndefined();

    // Donor cannot verify pickup; volunteer cannot skip straight to delivery
    const donorVerify = await api(`/api/requests/${reqId}/verify-pickup`, {
      method: 'POST',
      token: donorToken,
      body: JSON.stringify({ code: donorCodes.body.pickupCode }),
    });
    expect(donorVerify.status).toBe(403);

    const skipDelivery = await api(`/api/requests/${reqId}/verify-delivery`, {
      method: 'POST',
      token: volToken,
      body: JSON.stringify({ code: orgCodes.body.deliveryCode }),
    });
    expect(skipDelivery.status).toBe(409);

    // Volunteer photographs the item, then enters the pickup code -> picked_up
    await takeHandoffPhoto(baseUrl, volToken, reqId, 'pickup');
    const pickupRes = await api(`/api/requests/${reqId}/verify-pickup`, {
      method: 'POST',
      token: volToken,
      body: JSON.stringify({ code: donorCodes.body.pickupCode }),
    });
    expect(pickupRes.status).toBe(200);
    expect(pickupRes.body.request.status).toBe('picked_up');

    // Volunteer photographs the item at the home, then enters the delivery code -> delivered
    await takeHandoffPhoto(baseUrl, volToken, reqId, 'delivery');
    const deliveryRes = await api(`/api/requests/${reqId}/verify-delivery`, {
      method: 'POST',
      token: volToken,
      body: JSON.stringify({ code: orgCodes.body.deliveryCode }),
    });
    expect(deliveryRes.status).toBe(200);
    expect(deliveryRes.body.request.status).toBe('delivered');
    expect(deliveryRes.body.request.timeline.map((t: { status: string }) => t.status)).toEqual(
      expect.arrayContaining(['accepted', 'picked_up', 'delivered']),
    );

    const afterListing = store.getState().listings.find((l) => l.id === 'demo-listing-1')!;
    const afterItem = store.getState().needItems.find((ni) => ni.id === 'demo-ni-1')!;
    const afterHours = store.getState().volunteerProfiles.find((v) => v.userId === 'demo-vol-2')!.hours;

    expect(afterListing.status).toBe('donated');
    expect(afterItem.quantityReceived).toBe(beforeReceived + afterListing.quantity);
    expect(afterHours).toBe(beforeHours + 1);
  });

  it('completes donor self-delivery with org delivery code and marks Need fulfilled when all items met', async () => {
    const reqId = 'test-req-self-flow';
    // demo-listing-5 has quantity 15; demo-ni-5 has wanted 25, received 5 -> let's test fulfillment on demo-ni-7 (wanted 12, received 0) with demo-listing-3 (qty 18)
    insertRequest({
      id: reqId,
      listingId: 'demo-listing-3',
      needItemId: 'demo-ni-7',
      orgId: 'demo-org-2',
      donorId: 'demo-donor-1',
      delivery: 'donor',
      status: 'pending',
    });

    const donorToken = await tokenFor('demo-donor-1');
    const orgToken = await tokenFor('demo-org-owner-2');

    const orgCodes = await api(`/api/requests/${reqId}/codes`, { token: orgToken });
    expect(orgCodes.body.deliveryCode).toMatch(/^\d{6}$/);

    const donorCodes = await api(`/api/requests/${reqId}/codes`, { token: donorToken });
    expect(donorCodes.body.deliveryCode).toBeUndefined();

    const verify = await api(`/api/requests/${reqId}/verify-delivery`, {
      method: 'POST',
      token: donorToken,
      body: JSON.stringify({ code: orgCodes.body.deliveryCode }),
    });
    expect(verify.status).toBe(200);
    expect(verify.body.request.status).toBe('delivered');
    expect(store.getState().needs.find((n) => n.id === 'demo-need-6')!.status).toBe('fulfilled');
  });

  it('locks verification after 5 wrong attempts and rejects malformed codes without consuming attempts', async () => {
    const reqId = 'test-req-lockout';
    insertRequest({
      id: reqId,
      listingId: 'demo-listing-2',
      needItemId: 'demo-ni-3',
      orgId: 'demo-org-1',
      donorId: 'demo-donor-vol-1',
      delivery: 'volunteer',
      volunteerId: 'demo-vol-4',
      status: 'accepted',
    });

    const donorToken = await tokenFor('demo-donor-vol-1');
    const volToken = await tokenFor('demo-vol-4');
    const { body: codes } = await api(`/api/requests/${reqId}/codes`, { token: donorToken });
    const wrongCode = codes.pickupCode === '123456' ? '654321' : '123456';

    await takeHandoffPhoto(baseUrl, volToken, reqId, 'pickup');
    // Malformed code does not burn an attempt
    const badFormat = await api(`/api/requests/${reqId}/verify-pickup`, {
      method: 'POST',
      token: volToken,
      body: JSON.stringify({ code: 'abc' }),
    });
    expect(badFormat.status).toBe(400);
    expect(store.getState().requests.find((r) => r.id === reqId)!.attempts).toBe(0);

    // 5 wrong attempts
    for (let i = 1; i <= 5; i++) {
      const res = await api(`/api/requests/${reqId}/verify-pickup`, {
        method: 'POST',
        token: volToken,
        body: JSON.stringify({ code: wrongCode }),
      });
      expect(res.status).toBe(i === 5 ? 423 : 400);
      expect(res.body.attemptsRemaining).toBe(5 - i);
    }

    // 6th attempt even with the VALID code is locked
    const sixth = await api(`/api/requests/${reqId}/verify-pickup`, {
      method: 'POST',
      token: volToken,
      body: JSON.stringify({ code: codes.pickupCode }),
    });
    expect(sixth.status).toBe(423);
  });

  it('enforces strict participant-only chat, blocks IDs in messages, and streams live SSE events', async () => {
    const reqId = 'test-req-chat';
    insertRequest({
      id: reqId,
      listingId: 'demo-listing-4',
      needItemId: 'demo-ni-4',
      orgId: 'demo-org-1',
      donorId: 'demo-donor-vol-1',
      delivery: 'volunteer',
      volunteerId: 'demo-vol-2',
      status: 'accepted',
    });

    const donorToken = await tokenFor('demo-donor-vol-1');
    const volToken = await tokenFor('demo-vol-2');
    const orgToken = await tokenFor('demo-org-owner-1');
    const outsiderDonorToken = await tokenFor('demo-donor-1');
    const outsiderVolToken = await tokenFor('demo-vol-3');
    const outsiderOrgToken = await tokenFor('demo-org-owner-2');

    // Outsiders cannot read, send, or subscribe
    for (const outsider of [outsiderDonorToken, outsiderVolToken, outsiderOrgToken]) {
      expect((await api(`/api/requests/${reqId}/messages`, { token: outsider })).status).toBe(403);
      expect(
        (
          await api(`/api/requests/${reqId}/messages`, {
            method: 'POST',
            token: outsider,
            body: JSON.stringify({ text: 'Snooping' }),
          })
        ).status,
      ).toBe(403);
      expect((await api(`/api/requests/${reqId}/stream-token`, { method: 'POST', token: outsider })).status).toBe(403);
    }

    // Government IDs blocked in chat
    const idLeak = await api(`/api/requests/${reqId}/messages`, {
      method: 'POST',
      token: donorToken,
      body: JSON.stringify({ text: 'My Aadhaar is 2345 6789 0123' }),
    });
    expect(idLeak.status).toBe(400);

    // Open SSE stream as volunteer and observe live message from donor
    const streamRes = await api(`/api/requests/${reqId}/stream-token`, { method: 'POST', token: volToken });
    expect(streamRes.status).toBe(200);

    const abort = new AbortController();
    const ssePromise = fetch(
      `${baseUrl}/api/requests/${reqId}/events?streamToken=${encodeURIComponent(streamRes.body.streamToken)}`,
      { signal: abort.signal },
    );

    const sseConn = await ssePromise;
    expect(sseConn.status).toBe(200);
    const reader = sseConn.body!.getReader();
    const decoder = new TextDecoder();

    // Read initial ready frame
    const firstChunk = await reader.read();
    expect(decoder.decode(firstChunk.value)).toContain('event: ready');

    // Donor posts message; volunteer SSE receives it in real time
    const sendRes = await api(`/api/requests/${reqId}/messages`, {
      method: 'POST',
      token: donorToken,
      body: JSON.stringify({ text: 'I am near Cyber Towers gate.' }),
    });
    expect(sendRes.status).toBe(201);

    const secondChunk = await reader.read();
    const sseText = decoder.decode(secondChunk.value);
    expect(sseText).toContain('event: message');
    expect(sseText).toContain('I am near Cyber Towers gate.');
    abort.abort();

    // Org participant also reads the chat
    const orgMsgs = await api(`/api/requests/${reqId}/messages`, { token: orgToken });
    expect(orgMsgs.status).toBe(200);
    expect(orgMsgs.body.messages).toHaveLength(1);
  });

  it('reveals exact donor address ONLY to the assigned volunteer while accepted or picked_up', async () => {
    const reqId = 'test-req-address';
    insertRequest({
      id: reqId,
      listingId: 'demo-listing-6',
      needItemId: 'demo-ni-6',
      orgId: 'demo-org-2',
      donorId: 'demo-donor-vol-1',
      delivery: 'volunteer',
      volunteerId: 'demo-vol-4',
      status: 'pending',
    });

    const donorToken = await tokenFor('demo-donor-vol-1');
    const assignedVolToken = await tokenFor('demo-vol-4');
    const otherVolToken = await tokenFor('demo-vol-2');
    const orgToken = await tokenFor('demo-org-owner-2');

    // While status === 'pending', even the volunteer does not get exact donor address
    const pendingVolView = await api(`/api/requests/${reqId}`, { token: assignedVolToken });
    expect(pendingVolView.status).toBe(200);
    expect(pendingVolView.body.request.donorAddressPrivate).toBeUndefined();
    expect(pendingVolView.body.request.donorLat).toBeUndefined();

    // Transition to accepted -> assigned volunteer gets exact address, org & other vol do NOT
    const stored = store.getState().requests.find((r) => r.id === reqId)!;
    stored.status = 'accepted';

    const acceptedVolView = await api(`/api/requests/${reqId}`, { token: assignedVolToken });
    expect(acceptedVolView.body.request.donorAddressPrivate).toContain('Ameerpet');
    expect(typeof acceptedVolView.body.request.donorLat).toBe('number');

    const acceptedOrgView = await api(`/api/requests/${reqId}`, { token: orgToken });
    expect(acceptedOrgView.body.request.donorAddressPrivate).toBeUndefined();
    expect(acceptedOrgView.body.request.donorLat).toBeUndefined();

    const otherVolView = await api(`/api/requests/${reqId}`, { token: otherVolToken });
    expect(otherVolView.status).toBe(403);

    // Donor always sees their own address
    const donorView = await api(`/api/requests/${reqId}`, { token: donorToken });
    expect(donorView.body.request.donorAddressPrivate).toContain('Ameerpet');

    // Once delivered, exact donor address is redacted again from the volunteer
    stored.status = 'delivered';
    const deliveredVolView = await api(`/api/requests/${reqId}`, { token: assignedVolToken });
    expect(deliveredVolView.body.request.donorAddressPrivate).toBeUndefined();
  });
});
