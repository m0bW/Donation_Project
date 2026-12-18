import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import { createMemoryStore, type LocalStore } from '../local-server/store';
import { ALLOWED_CATEGORIES } from '../shared/constants';
import type { ImpactSummary } from '../shared/impact';

let baseUrl = '';
let store: LocalStore;
let closeServer: () => Promise<void>;

async function getImpact(query = ''): Promise<{ status: number; body: ImpactSummary }> {
  const res = await fetch(`${baseUrl}/api/impact${query}`);
  const body = (await res.json()) as ImpactSummary;
  return { status: res.status, body };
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

describe('Phase 8 — Flow 8: Live Impact Page & Privacy Guarantees', () => {
  it('computes accurate Hyderabad demo seed totals publicly without login', async () => {
    const { status, body } = await getImpact();
    expect(status).toBe(200);
    expect(body.hasDemoData).toBe(true);
    expect(body.includesDemoData).toBe(true);
    expect(body.hasLiveData).toBe(false);

    expect(body.totals.itemsDelivered).toBe(13);
    expect(body.totals.itemsPledged).toBe(30);
    expect(body.totals.itemsWanted).toBe(113);
    expect(body.totals.needsCompleted).toBe(0);
    expect(body.totals.openNeeds).toBe(6);
    expect(body.totals.confirmedVolunteerHours).toBe(47);
    expect(body.totals.activeVolunteers).toBe(4);
    expect(body.totals.approvedOrganisations).toBe(2); // pending Deccan Care Collective excluded
    expect(body.totals.availableListings).toBe(8);
    expect(body.totals.deliveriesCompleted).toBe(0);

    expect(body.byCategory.map((c) => c.category)).toEqual([...ALLOWED_CATEGORIES]);
    const banjara = body.byLocality.find((l) => l.area === 'Banjara Hills');
    expect(banjara).toBeDefined();
    expect(banjara!.approvedOrganisations).toBe(0);
    expect(banjara!.availableListings).toBe(1);

    const madhapur = body.byLocality.find((l) => l.area === 'Madhapur');
    expect(madhapur).toMatchObject({
      approvedOrganisations: 1,
      itemsDelivered: 8, // 3 + 0 + 4 + 1
      volunteerHours: 14,
      volunteerCount: 1,
    });
  });

  it('never leaks PII, private addresses, coordinates, emails, or unapproved/removed records', async () => {
    const state = store.getState();
    state.users.push({
      id: 'live-donor-secret',
      email: 'secret.donor@example.com',
      roles: ['donor'],
      name: 'Secret Donor Person',
      area: 'Kondapur',
      addressPrivate: 'Flat 909, Confidential Towers, Kondapur',
      lat: 17.462299,
      lng: 78.356899,
      adultConfirmed: true,
      isDemo: false,
      createdAt: new Date().toISOString(),
    });
    state.organisations.push({
      id: 'live-org-pending',
      ownerId: 'live-donor-secret',
      name: 'Unapproved Pending Shelter',
      area: 'LB Nagar',
      address: 'Secret Org Address 101',
      lat: 17.3457,
      lng: 78.5522,
      status: 'pending',
      adultStaffConfirmed: true,
      isDemo: false,
      createdAt: new Date().toISOString(),
    });
    state.listings.push({
      id: 'live-listing-removed',
      donorId: 'live-donor-secret',
      photoKeys: [],
      category: 'clothes',
      condition: 'good',
      quantity: 99,
      title: 'Removed listing',
      description: 'Should not appear',
      area: 'LB Nagar',
      addressPrivate: 'Secret Address 777',
      status: 'removed',
      isDemo: false,
      createdAt: new Date().toISOString(),
    });

    const { status, body } = await getImpact();
    expect(status).toBe(200);
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain('Confidential Towers');
    expect(serialized).not.toContain('Secret Address 777');
    expect(serialized).not.toContain('secret.donor@example.com');
    expect(serialized).not.toContain('Secret Donor Person');
    expect(serialized).not.toContain('Unapproved Pending Shelter');
    expect(serialized).not.toContain('Ananya Rao');
    expect(serialized).not.toContain('@capeofcare.local');
    expect(serialized).not.toContain('addressPrivate');
    expect(body.totals.approvedOrganisations).toBe(2);
    expect(body.totals.availableListings).toBe(8);
  });

  it('tracks Phase 5–6 deliveries and need fulfillment without double-counting donated listings', async () => {
    const state = store.getState();
    state.organisations.push({
      id: 'live-org-1',
      ownerId: 'live-org-owner',
      name: 'Secunderabad Children Home',
      area: 'Secunderabad',
      address: 'Plot 5, Secunderabad',
      lat: 17.4399,
      lng: 78.4983,
      status: 'approved',
      adultStaffConfirmed: true,
      isDemo: false,
      createdAt: new Date().toISOString(),
    });
    state.needs.push({
      id: 'live-need-1',
      orgId: 'live-org-1',
      title: 'Raincoats & school bags',
      urgency: 'high',
      status: 'open',
      isDemo: false,
      createdAt: new Date().toISOString(),
    });
    state.needItems.push(
      {
        id: 'live-ni-1',
        needId: 'live-need-1',
        orgId: 'live-org-1',
        category: 'clothes',
        title: 'Waterproof raincoats',
        quantityWanted: 5,
        quantityPledged: 5,
        quantityReceived: 5,
      },
      {
        id: 'live-ni-2',
        needId: 'live-need-1',
        orgId: 'live-org-1',
        category: 'stationery',
        title: 'School bags',
        quantityWanted: 3,
        quantityPledged: 3,
        quantityReceived: 1,
      },
    );
    state.listings.push(
      {
        id: 'live-listing-delivered',
        donorId: 'live-donor-secret',
        photoKeys: [],
        category: 'clothes',
        condition: 'new',
        quantity: 5,
        title: '5 raincoats',
        description: 'Delivered via request',
        area: 'Kondapur',
        status: 'donated',
        isDemo: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: 'live-listing-unlinked-donated',
        donorId: 'live-donor-secret',
        photoKeys: [],
        category: 'toys',
        condition: 'like_new',
        quantity: 4,
        title: '4 board games',
        description: 'Direct donated listing',
        area: 'Kondapur',
        status: 'donated',
        isDemo: false,
        createdAt: new Date().toISOString(),
      },
    );
    state.requests.push({
      id: 'live-req-1',
      listingId: 'live-listing-delivered',
      needItemId: 'live-ni-1',
      orgId: 'live-org-1',
      donorId: 'live-donor-secret',
      delivery: 'volunteer',
      volunteerId: 'live-vol-1',
      status: 'delivered',
      attempts: 0,
      timeline: [],
      createdAt: new Date().toISOString(),
    });
    state.users.push({
      id: 'live-vol-1',
      email: 'live.vol@example.com',
      roles: ['volunteer'],
      name: 'Live Volunteer',
      area: 'Secunderabad',
      adultConfirmed: true,
      isDemo: false,
      createdAt: new Date().toISOString(),
    });
    state.volunteerProfiles.push({
      userId: 'live-vol-1',
      helpTypes: ['delivery'],
      freeSlots: ['sat_am'],
      skills: ['two_wheeler'],
      hours: 3.5,
      adultConfirmed18Plus: true,
      isDemo: false,
    });

    const first = await getImpact();
    // Demo (13) + live-ni-1 (5) + live-ni-2 (1) + unlinked donated listing (4) = 23 (live-listing-delivered NOT double-counted!)
    expect(first.body.totals.itemsDelivered).toBe(23);
    expect(first.body.totals.deliveriesCompleted).toBe(1);
    expect(first.body.totals.needsCompleted).toBe(0);
    expect(first.body.totals.confirmedVolunteerHours).toBe(50.5);

    // Complete remaining item -> need automatically counts as fulfilled
    const ni2 = state.needItems.find((i) => i.id === 'live-ni-2')!;
    ni2.quantityReceived = 3;

    const second = await getImpact();
    expect(second.body.totals.itemsDelivered).toBe(25);
    expect(second.body.totals.needsCompleted).toBe(1);
    expect(second.body.fulfilledNeeds[0]).toMatchObject({
      id: 'live-need-1',
      orgName: 'Secunderabad Children Home',
      orgArea: 'Secunderabad',
    });

    // Live-only filter excludes demo seed cleanly
    const liveOnly = await getImpact('?includeDemo=false');
    expect(liveOnly.body.includesDemoData).toBe(false);
    expect(liveOnly.body.hasDemoData).toBe(true);
    expect(liveOnly.body.hasLiveData).toBe(true);
    expect(liveOnly.body.totals.approvedOrganisations).toBe(1);
    expect(liveOnly.body.totals.itemsDelivered).toBe(12); // 5 + 3 + 4 unlinked donated
    expect(liveOnly.body.totals.needsCompleted).toBe(1);
    expect(liveOnly.body.totals.confirmedVolunteerHours).toBe(3.5);
  });
});
