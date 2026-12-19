/**
 * Everything the demo shows on first open: homes, needs, items, deliveries at every stage, sessions, chats,
 * alerts and admin work. All people, homes and addresses are made up. Dates are relative to now, so it
 * always looks like this week.
 */
import { createInitialSeedState, type DatabaseState } from '../../local-server/store';
import { HYDERABAD_LOCALITIES, type AllowedCategory, type ItemCondition } from '../../shared/constants';
import type {
  GeoPin,
  Listing,
  Message,
  NeedUrgency,
  NotificationKind,
  Organisation,
  Request,
  TimelineEvent,
  Trip,
  User,
  VolunteerProfile,
} from '../../shared/types';
import { ADMIN, DONOR, HOME_STAFF, VOLUNTEER } from '../lib/demoPeople';
import { LIVE_REQUEST, LIVE_ROUTE } from './route';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Sample pictures live in public/demo/. The demo server turns these keys into their addresses. */
export const photo = (name: string) => `listings/sample/${name}.png`;

const PINS: Record<string, { lat: number; lng: number }> = {
  [DONOR]: LIVE_ROUTE[0],
  [VOLUNTEER]: { lat: 17.4462, lng: 78.3889 },
  'demo-donor-2': { lat: 17.4631, lng: 78.3592 },
  'demo-donor-3': { lat: 17.4451, lng: 78.4659 },
  'demo-donor-4': { lat: 17.4416, lng: 78.3522 },
  'demo-donor-5': { lat: 17.4925, lng: 78.4021 },
  'demo-org-1': LIVE_ROUTE[LIVE_ROUTE.length - 1],
  'demo-org-2': { lat: 17.4446, lng: 78.5012 },
  'demo-org-4': { lat: 17.4969, lng: 78.3951 },
  'demo-org-5': { lat: 17.3489, lng: 78.5487 },
  'demo-org-6': { lat: 17.4402, lng: 78.4715 },
};

export function buildShowcase(now = new Date()): DatabaseState {
  const state = createInitialSeedState();
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const pin = (id: string): GeoPin | undefined => (PINS[id] ? { ...PINS[id], source: 'manual', confirmedAt: ago(40 * DAY) } : undefined);
  /** A time in India, some days from now. */
  const at = (days: number, istHour: number) => {
    const d = new Date(now.getTime() + days * DAY);
    d.setUTCHours(istHour - 6, 30, 0, 0);
    return d.toISOString();
  };

  // --- People -----------------------------------------------------------------------------------
  const person = (id: string, name: string, role: User['roles'][number], area: string, addressPrivate?: string) =>
    state.users.push({
      id,
      name,
      roles: [role],
      area,
      addressPrivate,
      email: `${name.split(' ')[0].toLowerCase()}@capeofcare.local`,
      ...HYDERABAD_LOCALITIES[area],
      adultConfirmed: true,
      isDemo: true,
      createdAt: ago(0),
    });
  person('demo-donor-2', 'Sanjana Gupta', 'donor', 'Kondapur', 'Villa 9, Whitefields Colony, Kondapur, Hyderabad 500084');
  person('demo-donor-3', 'Imran Siddiqui', 'donor', 'Begumpet', 'Flat 12, Prakash Nagar, Begumpet, Hyderabad 500016');
  person('demo-donor-4', 'Divya Varma', 'donor', 'Gachibowli', 'Block C, Telecom Nagar, Gachibowli, Hyderabad 500032');
  person('demo-donor-5', 'Joseph Mathew', 'donor', 'Kukatpally', 'KPHB Phase 6, Kukatpally, Hyderabad 500072');
  person('demo-vol-5', 'Harsha Vardhan', 'volunteer', 'LB Nagar');
  person('demo-vol-6', 'Zoya Ansari', 'volunteer', 'Ameerpet');
  person('demo-org-owner-4', 'Grace Thomas', 'organisation', 'Kukatpally');
  person('demo-org-owner-5', 'Radha Kumari', 'organisation', 'LB Nagar');
  person('demo-org-owner-6', 'Abdul Rahman', 'organisation', 'Begumpet');
  person('demo-org-owner-8', 'Neha Kulkarni', 'organisation', 'Ameerpet');
  person('demo-vol-7', 'Nikhil Joshi', 'volunteer', 'Gachibowli');
  person('demo-org-owner-7', 'Vikram Goud', 'organisation', 'Gachibowli');
  state.users.forEach((u, i) => {
    u.createdAt = ago((46 - i * 2) * DAY);
    u.emailVerifiedAt = u.createdAt;
    u.pin = pin(u.id);
    u.name = u.name.replace(/ \(.*\)$/, '');
  });
  state.users.find((u) => u.id === ADMIN)!.name = 'Kavya Iyer';
  const nameOf = (id?: string) => state.users.find((u) => u.id === id)?.name ?? '';

  const helper = (userId: string, helpTypes: VolunteerProfile['helpTypes'], freeSlots: string[], skills: string[], hours: number) =>
    state.volunteerProfiles.push({ userId, helpTypes, freeSlots, skills, hours, adultConfirmed18Plus: true, isDemo: true });
  helper('demo-vol-5', ['both'], ['sat_am', 'sun_pm'], ['two_wheeler', 'sports'], 11);
  helper('demo-vol-6', ['delivery'], ['weekday_eve', 'sat_pm'], ['two_wheeler'], 7);
  helper('demo-vol-7', ['time'], ['sun_am'], ['teaching', 'craft'], 0);

  // --- Homes ------------------------------------------------------------------------------------
  const home = (n: number, name: string, area: string, address: string, description: string, extra: Partial<Organisation> = {}) =>
    state.organisations.push({
      id: `demo-org-${n}`,
      ownerId: `demo-org-owner-${n}`,
      name,
      description,
      area,
      address,
      ...HYDERABAD_LOCALITIES[area],
      status: 'approved',
      adultStaffConfirmed: true,
      registrationType: 'cci',
      isDemo: true,
      createdAt: ago((36 - n) * DAY),
      ...extra,
    });
  home(4, "Little Lamps Children's Home", 'Kukatpally', 'Street 5, Vivekananda Nagar, Kukatpally, Hyderabad 500072', 'A home for 24 children aged 5 to 12, with evening study hours and a small garden.');
  home(5, "Vennela Girls' Home", 'LB Nagar', '3-11-60, Mansoorabad Road, LB Nagar, Hyderabad 500068', 'Thirty-five girls from class 3 to class 10 live, study and cook together here.', { registrationType: 'trust' });
  home(6, 'Neem Tree Home', 'Begumpet', 'Lane 2, Mayur Marg, Begumpet, Hyderabad 500016', 'A small home for 18 younger children, known for its bedtime story hour.', { registrationType: 'society' });
  home(7, "Paper Kite Children's Home", 'Gachibowli', 'Plot 18, Gopanpally Road, Gachibowli, Hyderabad 500032', 'A new home for 15 children, opening its doors this winter.', { status: 'pending', createdAt: ago(20 * HOUR) });
  home(8, 'Sunrise Youth Collective', 'Ameerpet', '7-1-58, Leelanagar, Ameerpet, Hyderabad 500016', 'After-school support group for teenagers.', {
    status: 'rejected',
    reviewedBy: ADMIN,
    reviewedAt: ago(25 * DAY),
    rejectionReason: 'The registration number did not match the certificate. Please upload the correct one.',
  });
  for (const org of state.organisations) {
    if (org.status === 'approved') {
      org.reviewedBy = ADMIN;
      org.reviewedAt = ago(28 * DAY);
      org.verification = { certificateChecked: true, registrationChecked: true, phoneChecked: true, checkedBy: ADMIN, checkedAt: org.reviewedAt };
    }
    // Clearly not real: no registration number or phone number here belongs to anyone.
    org.registrationNumber = `SAMPLE/HYD/000${org.id.slice(-1)}`;
    org.darpanId = undefined;
    org.contactPhone = '+91 00000 00000';
    org.certificateKey = 'certificates/sample/certificate.png';
    org.pin = pin(org.id);
  }
  state.organisations.find((o) => o.id === 'demo-org-3')!.createdAt = ago(2 * DAY);
  const orgName = (id: string) => state.organisations.find((o) => o.id === id)!.name;

  // --- Needs ------------------------------------------------------------------------------------
  type NeedRow = [id: string, category: AllowedCategory, title: string, wanted: number, pledged: number, received: number];
  const need = (id: string, orgId: string, title: string, urgency: NeedUrgency, daysAgo: number, rows: NeedRow[], extra: { status?: 'fulfilled'; aiAssisted?: boolean } = {}) => {
    state.needs.push({ id, orgId, title, urgency, status: extra.status ?? 'open', aiAssisted: extra.aiAssisted, isDemo: true, createdAt: ago(daysAgo * DAY) });
    for (const [itemId, category, itemTitle, quantityWanted, quantityPledged, quantityReceived] of rows) {
      state.needItems.push({ id: itemId, needId: id, orgId, category, title: itemTitle, quantityWanted, quantityPledged, quantityReceived });
    }
  };
  state.needs.forEach((n, i) => (n.createdAt = ago((3 + i * 2) * DAY)));
  state.needs[0].aiAssisted = true;
  need('demo-need-7', 'demo-org-4', 'Warm nights for 24 children before Sankranti', 'high', 2, [
    ['ni-lamps-blankets', 'blankets', 'Thick single blankets', 24, 10, 6],
    ['ni-lamps-jackets', 'clothes', 'Jackets and sweaters, ages 5 to 12', 24, 8, 4],
  ], { aiAssisted: true });
  need('demo-need-8', 'demo-org-4', 'Art corner supplies', 'low', 9, [
    ['ni-lamps-art', 'stationery', 'Colour pencils and sketch books', 20, 6, 6],
    ['ni-lamps-blocks', 'toys', 'Building blocks and puzzles', 6, 2, 2],
  ]);
  need('demo-need-9', 'demo-org-5', 'Uniform sets for the new term', 'medium', 5, [
    ['ni-vennela-uniforms', 'clothes', 'White shirts and navy skirts', 30, 12, 8],
    ['ni-vennela-bottles', 'utensils', 'Steel water bottles', 30, 9, 9],
  ]);
  need('demo-need-10', 'demo-org-5', 'Kitchen restock for 35 girls', 'medium', 8, [['ni-vennela-plates', 'utensils', 'Steel plates with compartments', 35, 20, 14]]);
  need('demo-need-11', 'demo-org-6', 'Bedtime storybooks in Telugu', 'medium', 6, [
    ['ni-neem-books', 'books', 'Telugu picture books', 25, 11, 7],
    ['ni-neem-quilts', 'blankets', 'Cotton quilts', 10, 4, 4],
  ]);
  need('demo-need-12', 'demo-org-6', 'Board games for rainy evenings', 'low', 12, [['ni-neem-games', 'toys', 'Carrom and ludo sets', 5, 1, 1]]);
  need('demo-need-13', 'demo-org-1', 'Raincoats for the walk to school', 'high', 40, [['ni-sneha-raincoats', 'clothes', "Children's raincoats", 18, 18, 18]], { status: 'fulfilled' });
  need('demo-need-14', 'demo-org-2', 'Exam pads and pens for Class 10', 'high', 35, [['ni-asha-exam', 'stationery', 'Exam pads with pens', 20, 20, 20]], { status: 'fulfilled' });
  need('demo-need-15', 'demo-org-4', 'Tumblers for the dining hall', 'medium', 30, [['ni-lamps-tumblers', 'utensils', 'Steel tumblers', 30, 30, 30]], { status: 'fulfilled' });
  need('demo-need-16', 'demo-org-5', 'A first library shelf', 'low', 33, [['ni-vennela-library', 'books', 'Storybooks in English and Telugu', 40, 40, 40]], { status: 'fulfilled' });

  // --- Items ------------------------------------------------------------------------------------
  const PICTURES: Record<AllowedCategory, string[]> = {
    blankets: ['blankets', 'quilts'],
    books: ['books', 'storybooks'],
    toys: ['chess', 'toys'],
    stationery: ['notebooks', 'pencils'],
    clothes: ['sweaters', 'uniforms'],
    utensils: ['plates', 'bottles'],
  };
  state.listings.forEach((l, i) => {
    l.photoKeys = [photo(PICTURES[l.category][0])];
    l.createdAt = ago((i * 9 + 5) * HOUR);
    l.aiAssisted = i % 3 === 0;
  });
  const item = (
    id: string,
    donorId: string,
    picture: string,
    quantity: number,
    title: string,
    description: string,
    hoursAgo: number,
    extra: Partial<Listing> & { condition?: ItemCondition } = {},
  ) => {
    const donor = state.users.find((u) => u.id === donorId)!;
    state.listings.push({
      id,
      donorId,
      category: (Object.keys(PICTURES) as AllowedCategory[]).find((c) => PICTURES[c].includes(picture))!,
      quantity,
      title,
      description,
      photoKeys: [photo(picture)],
      condition: 'like_new',
      area: donor.area,
      addressPrivate: donor.addressPrivate,
      lat: donor.lat,
      lng: donor.lng,
      pickupSlot: 'sat_am',
      deliveryPreference: 'volunteer',
      status: 'available',
      isDemo: true,
      createdAt: ago(hoursAgo * HOUR),
      ...extra,
    });
  };
  item('item-carrom', 'demo-donor-2', 'toys', 1, 'Building blocks, big box', 'About 200 pieces, washed and dried.', 7, { condition: 'good' });
  item('item-bottles', 'demo-donor-3', 'bottles', 12, '12 steel water bottles', 'Unopened office gifts, 750 ml each.', 11, { condition: 'new' });
  item('item-shirts', 'demo-donor-4', 'uniforms', 8, '8 white school shirts, sizes 28 to 32', 'Outgrown in one term. Washed and ironed.', 15, { aiAssisted: true });
  item('item-telugu', 'demo-donor-5', 'storybooks', 22, '22 Telugu picture books', 'Short stories with big pictures, for ages 4 to 8.', 22, { condition: 'good' });
  item('item-quilts', 'demo-donor-2', 'quilts', 5, '5 cotton quilts', 'Light, warm and freshly washed.', 27, { aiAssisted: true });
  item('item-sketch', 'demo-donor-4', 'pencils', 30, '30 sketch books with pencils', 'Left over from an office event. Never used.', 31, { condition: 'new' });
  item('item-offer', DONOR, 'blankets', 6, 'Thick woollen blankets', 'Six single-bed blankets from our guest room.', 3, { offeredToNeedItemId: 'demo-ni-3', aiAssisted: true });

  // --- Deliveries -------------------------------------------------------------------------------
  const line = (status: string, msAgo: number, actorRole: string, note: string): TimelineEvent => ({ status, at: ago(msAgo), actorRole, note });
  const request = (r: Pick<Request, 'id' | 'listingId' | 'needItemId' | 'status'> & Partial<Request>, startedMsAgo: number) => {
    const l = state.listings.find((x) => x.id === r.listingId)!;
    const orgId = state.needItems.find((n) => n.id === r.needItemId)!.orgId;
    const delivery = r.delivery ?? 'volunteer';
    l.status = r.status === 'delivered' ? 'donated' : 'reserved';
    state.requests.push({
      orgId,
      donorId: l.donorId,
      delivery,
      attempts: 0,
      meetingTime: l.pickupSlot,
      createdAt: ago(startedMsAgo),
      ...r,
      timeline: [
        line('pending', startedMsAgo, 'organisation', delivery === 'volunteer' ? `Reserved by ${orgName(orgId)}; waiting for an 18+ volunteer` : `Reserved by ${orgName(orgId)} for donor drop-off`),
        ...(r.timeline ?? []),
      ],
    });
  };
  const trip = (volunteerId: string, startedMsAgo: number, rest: Partial<Trip>): Trip => ({
    volunteerId,
    phase: 'to_pickup',
    consentAt: ago(startedMsAgo),
    startedAt: ago(startedMsAgo),
    distanceTravelledKm: 0,
    flags: [],
    ...rest,
  });
  const accepted = (volunteerId: string, msAgo: number) => line('accepted', msAgo, 'volunteer', `Accepted by ${nameOf(volunteerId)} (18+ verified)`);
  const checked = (what: 'Pickup' | 'Delivery', metres: number) => `${what} code confirmed. Location verified (${metres} m from the spot). Photo of the item taken.`;
  const handoff = (msAgo: number, distanceM: number, picture: string) => ({ photoKey: photo(picture), photoAt: ago(msAgo + MIN), at: ago(msAgo), distanceM, verified: true });

  // On the road right now: src/demo/server.ts moves this rider along LIVE_ROUTE.
  item('item-live', DONOR, 'books', 4, '4 sets of English and Telugu workbooks', 'Illustrated workbooks, bought twice by mistake.', 30, { condition: 'new' });
  request({
    id: LIVE_REQUEST,
    listingId: 'item-live',
    needItemId: 'demo-ni-2',
    status: 'picked_up',
    volunteerId: 'demo-vol-2',
    trip: trip('demo-vol-2', 34 * MIN, {
      phase: 'to_home',
      distanceTravelledKm: 8.4,
      etaMinutes: 9,
      etaSource: 'estimate',
      etaAt: ago(0),
      lastPoint: { ...LIVE_ROUTE[0], accuracy: 9, at: ago(0) },
      stillSince: { ...LIVE_ROUTE[0], at: ago(0) },
      pickup: handoff(2 * MIN, 24, 'books'),
    }),
    timeline: [
      accepted('demo-vol-2', 34 * MIN),
      line('at_pickup', 5 * MIN, 'system', 'Volunteer arrived at the pickup spot (from live location).'),
      line('picked_up', 2 * MIN, 'volunteer', checked('Pickup', 24)),
    ],
  }, 26 * HOUR);

  // The volunteer's own job, ready to play through: drive, photo, code, drive, photo, code.
  item('item-thali', DONOR, 'plates', 5, '5 steel thali sets', 'Plate, two bowls and a glass in each set. Hardly used.', 40);
  request({
    id: 'demo-req-mine',
    listingId: 'item-thali',
    needItemId: 'demo-ni-5',
    status: 'accepted',
    volunteerId: VOLUNTEER,
    pickupDeadline: ago(-12 * HOUR),
    trip: trip(VOLUNTEER, 10 * MIN, { distanceTravelledKm: 0.6, etaMinutes: 9, etaSource: 'estimate', etaAt: ago(0), lastPoint: { lat: 17.4441, lng: 78.3926, accuracy: 10, at: ago(0) } }),
    timeline: [accepted(VOLUNTEER, 10 * MIN)],
  }, 20 * HOUR);

  // A trip an admin should look at.
  item('item-flag', 'demo-donor-3', 'storybooks', 4, '4 boxed sets of Telugu rhymes', 'Board books with thick pages.', 50);
  const stopped = { lat: 17.4384, lng: 78.4521, accuracy: 14 };
  request({
    id: 'demo-req-flagged',
    listingId: 'item-flag',
    needItemId: 'ni-neem-books',
    status: 'picked_up',
    volunteerId: 'demo-vol-6',
    trip: trip('demo-vol-6', 80 * MIN, {
      phase: 'to_home',
      distanceTravelledKm: 3.1,
      etaMinutes: 9,
      etaSource: 'estimate',
      etaAt: ago(MIN),
      lastPoint: { ...stopped, at: ago(0) },
      stillSince: { ...stopped, at: ago(26 * MIN) },
      pickup: handoff(48 * MIN, 41, 'storybooks'),
      flags: [{ id: 'demo-flag-stopped', kind: 'stopped', at: ago(6 * MIN), detail: 'Stopped for 20 minutes, 2.1 km from the home.' }],
    }),
    timeline: [
      accepted('demo-vol-6', 80 * MIN),
      line('picked_up', 48 * MIN, 'volunteer', checked('Pickup', 41)),
      line('flagged', 6 * MIN, 'system', 'Zoya Ansari has been stopped for a while. Stopped for 20 minutes, 2.1 km from the home.'),
    ],
  }, 30 * HOUR);

  // Waiting in the volunteers' feed.
  const waiting: [key: string, donorId: string, picture: string, quantity: number, title: string, needItemId: string, hours: number, slot: string][] = [
    ['wait1', 'demo-donor-2', 'blankets', 4, '4 double-knit blankets', 'ni-lamps-blankets', 5, 'sat_am'],
    ['wait2', 'demo-donor-4', 'sweaters', 3, '3 hooded sweaters, ages 10 to 14', 'demo-ni-6', 9, 'weekday_eve'],
    ['wait3', DONOR, 'notebooks', 2, '2 packs of notebooks and pens', 'demo-ni-1', 12, 'sun_am'],
    ['wait4', 'demo-donor-3', 'plates', 6, '6 compartment plates', 'ni-vennela-plates', 190, 'sat_pm'],
  ];
  for (const [key, donorId, picture, quantity, title, needItemId, hours, pickupSlot] of waiting) {
    item(`item-${key}`, donorId, picture, quantity, title, 'Clean, checked and packed, ready to collect.', hours + 20, { pickupSlot });
    request({ id: `demo-req-${key}`, listingId: `item-${key}`, needItemId, status: 'pending' }, hours * HOUR);
  }

  // The donor brings this one to the home.
  item('item-drop', 'demo-donor-2', 'chess', 1, '1 magnetic chess set', 'Travel size, all pieces present.', 60, { deliveryPreference: 'donor' });
  request({ id: 'demo-req-drop', listingId: 'item-drop', needItemId: 'demo-ni-4', status: 'pending', delivery: 'donor', meetingPlace: 'Lane 3, Kavuri Hills Phase 2, Madhapur' }, 28 * HOUR);

  // Locked after five wrong codes, until an admin or the home resets it.
  item('item-locked', 'demo-donor-5', 'uniforms', 4, '4 navy school skirts', 'Two sizes, barely worn.', 80);
  request({
    id: 'demo-req-locked',
    listingId: 'item-locked',
    needItemId: 'ni-vennela-uniforms',
    status: 'accepted',
    volunteerId: 'demo-vol-5',
    attempts: 5,
    pickupDeadline: ago(-12 * HOUR),
    trip: trip('demo-vol-5', 85 * MIN, { phase: 'at_pickup', distanceTravelledKm: 17.2, lastPoint: { ...PINS['demo-donor-5'], accuracy: 8, at: ago(0) } }),
    timeline: [accepted('demo-vol-5', 85 * MIN), line('at_pickup', 12 * MIN, 'system', 'Volunteer arrived at the pickup spot (from live location).')],
  }, 50 * HOUR);

  // Finished deliveries. No volunteer means the donor brought it.
  const done: [key: string, donorId: string, picture: string, quantity: number, title: string, needItemId: string, volunteerId: string | undefined, days: number][] = [
    ['done1', DONOR, 'notebooks', 3, '3 sets of ruled notebooks', 'demo-ni-1', VOLUNTEER, 2],
    ['done2', VOLUNTEER, 'blankets', 4, '4 fleece blankets', 'demo-ni-3', 'demo-vol-2', 4],
    ['done3', DONOR, 'plates', 5, '5 steel plates and glasses', 'demo-ni-5', VOLUNTEER, 6],
    ['done4', 'demo-donor-2', 'quilts', 6, '6 thick winter blankets', 'ni-lamps-blankets', VOLUNTEER, 9],
    ['done5', 'demo-donor-4', 'storybooks', 7, '7 Telugu storybooks', 'ni-neem-books', 'demo-vol-6', 11],
    ['done6', DONOR, 'toys', 1, '1 wooden puzzle set', 'demo-ni-4', undefined, 14],
    ['done7', 'demo-donor-3', 'plates', 14, '14 steel plates', 'ni-vennela-plates', 'demo-vol-5', 17],
    ['done8', DONOR, 'books', 10, '10 English storybooks', 'ni-vennela-library', VOLUNTEER, 23],
  ];
  for (const [key, donorId, picture, quantity, title, needItemId, volunteerId, days] of done) {
    const t = days * DAY;
    item(`item-${key}`, donorId, picture, quantity, title, 'Delivered with thanks.', days * 24 + 30, { deliveryPreference: volunteerId ? 'volunteer' : 'donor' });
    request({
      id: `demo-req-${key}`,
      listingId: `item-${key}`,
      needItemId,
      status: 'delivered',
      delivery: volunteerId ? 'volunteer' : 'donor',
      ...(volunteerId
        ? {
            volunteerId,
            trip: trip(volunteerId, t + 95 * MIN, {
              phase: 'delivered',
              endedAt: ago(t),
              distanceTravelledKm: 6 + (days % 7),
              pickup: handoff(t + 50 * MIN, 18 + days, picture),
              delivery: handoff(t, 12 + days, picture),
            }),
            timeline: [
              accepted(volunteerId, t + 95 * MIN),
              line('picked_up', t + 50 * MIN, 'volunteer', checked('Pickup', 18 + days)),
              line('delivered', t, 'volunteer', checked('Delivery', 12 + days)),
            ],
          }
        : { timeline: [line('delivered', t, 'donor', 'Delivery code confirmed.')] }),
    }, t + 20 * HOUR);
  }

  // --- Time at a home ---------------------------------------------------------------------------
  const approval = (orgId: string, userId: string, status: 'approved' | 'pending', daysAgo: number) =>
    state.volunteerApprovals.push({
      id: `${orgId}#${userId}`,
      orgId,
      userId,
      status,
      createdAt: ago(daysAgo * DAY),
      isDemo: true,
      ...(status === 'approved' ? { idChecked: true, idCheckedBy: orgId.replace('org-', 'org-owner-'), reviewedAt: ago((daysAgo - 1) * DAY) } : {}),
    });
  approval('demo-org-1', VOLUNTEER, 'approved', 26);
  approval('demo-org-5', 'demo-vol-5', 'approved', 25);
  approval('demo-org-6', 'demo-vol-6', 'approved', 15);
  approval('demo-org-1', 'demo-vol-7', 'pending', 1);
  approval('demo-org-4', VOLUNTEER, 'pending', 2);

  const session = (id: string, orgId: string, title: string, description: string, skills: string[], days: number, hour: number, hours: number, seats: number) =>
    state.sessions.push({ id, orgId, title, description, skills, startsAt: at(days, hour), hours, seats, seatsBooked: 0, createdAt: ago(6 * DAY), isDemo: true });
  session('demo-session-3', 'demo-org-1', 'Carrom and chess evening', 'Teach the rules, then play. Beginners welcome.', ['sports'], 2, 17, 2, 6);
  session('demo-session-4', 'demo-org-4', 'Sunday maths help', 'Sit with classes 5 to 7 while they finish their homework.', ['teaching'], 4, 10, 2, 5);
  session('demo-session-5', 'demo-org-5', 'Paint the reading room', 'Two walls, one mural. Wear old clothes.', ['craft'], 6, 9, 4, 10);
  session('demo-session-6', 'demo-org-6', 'Kite making for Sankranti', 'Paper, glue and a lot of string, with 18 excited children.', ['craft'], 9, 15, 3, 8);
  session('demo-session-7', 'demo-org-1', 'Library labelling day', 'Cover and label the new storybooks.', ['library_setup'], -8, 10, 3, 4);
  const booking = (id: string, sessionId: string, userId: string, hoursConfirmed = 0) => {
    const s = state.sessions.find((x) => x.id === sessionId)!;
    s.seatsBooked += 1;
    state.bookings.push({ id, sessionId, orgId: s.orgId, userId, status: hoursConfirmed ? 'attended' : 'booked', hoursConfirmed, createdAt: ago(9 * DAY), isDemo: true, ...(hoursConfirmed ? { confirmedAt: ago(7 * DAY) } : {}) });
  };
  booking('demo-booking-2', 'demo-session-2', VOLUNTEER);
  booking('demo-booking-3', 'demo-session-3', 'demo-vol-3');
  booking('demo-booking-4', 'demo-session-past', VOLUNTEER);
  booking('demo-booking-5', 'demo-session-7', VOLUNTEER, 3);
  booking('demo-booking-6', 'demo-session-7', 'demo-vol-3', 3);
  booking('demo-booking-7', 'demo-session-5', 'demo-vol-5');
  state.certificates.push(
    { id: 'SAMPLE0008', userId: VOLUNTEER, volunteerName: nameOf(VOLUNTEER), hours: 8, issuedAt: ago(16 * DAY) },
    { id: 'SAMPLE0018', userId: 'demo-vol-3', volunteerName: nameOf('demo-vol-3'), hours: 18, issuedAt: ago(5 * DAY) },
  );

  // --- Chats ------------------------------------------------------------------------------------
  const chat = (requestId: string, rows: [senderId: string, role: Message['senderRole'], text: string, minutesAgo: number][]) =>
    rows.forEach(([senderId, senderRole, text, minutesAgo], i) =>
      state.messages.push({ id: `${requestId}-m${i}`, requestId, senderId, senderRole, text, createdAt: ago(minutesAgo * MIN) }),
    );
  chat(LIVE_REQUEST, [
    ['demo-vol-2', 'volunteer', 'Hi Ananya, I am leaving Secunderabad now. Should reach you in about half an hour.', 33],
    [DONOR, 'donor', 'Perfect. The books are in a blue bag at the security desk, I will come down with the code.', 30],
    ['demo-vol-2', 'volunteer', 'Collected! On the way to Madhapur.', 2],
    [HOME_STAFF, 'organisation', 'Thank you both. The children are waiting at the gate.', 1],
  ]);
  chat('demo-req-mine', [
    [VOLUNTEER, 'volunteer', 'I can collect this now. Is that all right?', 9],
    [DONOR, 'donor', 'Yes, I am home. Ring the second bell.', 7],
  ]);
  chat('demo-req-drop', [
    ['demo-donor-2', 'donor', 'I can drop the chess set on Saturday around 11. Does that work?', 180],
    [HOME_STAFF, 'organisation', 'That works. Come to the side gate and ask for Lakshmi.', 150],
  ]);

  // --- Alerts -----------------------------------------------------------------------------------
  const alert = (userId: string, kind: NotificationKind, title: string, body: string, link: string, minutesAgo: number, read = false) =>
    state.notifications.push({ id: `demo-alert-${state.notifications.length}`, userId, kind, title, body, link, createdAt: ago(minutesAgo * MIN), ...(read ? { readAt: ago((minutesAgo - 5) * MIN) } : {}) });
  alert(DONOR, 'picked_up', 'Your item is on its way', '4 sets of English and Telugu workbooks', `/requests/${LIVE_REQUEST}`, 2);
  alert(DONOR, 'claimed', `${nameOf(VOLUNTEER)} will collect the item`, '5 steel thali sets', '/requests/demo-req-mine', 10);
  alert(DONOR, 'reserved', 'Sneha Balala Nilayam reserved your 2 packs of notebooks and pens', 'Waiting for a volunteer.', '/requests/demo-req-wait3', 12 * 60, true);
  alert(DONOR, 'delivered', 'Delivered to Sneha Balala Nilayam', 'Thank you for giving.', '/requests/demo-req-done1', 2 * 24 * 60, true);
  alert(VOLUNTEER, 'message', 'New chat message', 'Yes, I am home. Ring the second bell.', '/requests/demo-req-mine', 7);
  alert(VOLUNTEER, 'urgent_need', "Little Lamps Children's Home needs blankets now", '14 thick single blankets, in Kukatpally.', '/needs', 55);
  alert(VOLUNTEER, 'hours_confirmed', '3 hours confirmed', 'Library labelling day at Sneha Balala Nilayam', '/volunteer', 7 * 24 * 60, true);
  alert(HOME_STAFF, 'picked_up', 'An item is on its way to you', '4 sets of English and Telugu workbooks', `/requests/${LIVE_REQUEST}`, 2);
  alert(HOME_STAFF, 'offer_received', 'Ananya Rao offered 6 woollen blankets', 'For "Single-bed warm blankets". Accept or decline on your organisation page.', '/org', 180);
  alert(HOME_STAFF, 'approval_requested', 'Nikhil Joshi wants to volunteer with you', 'Check their photo ID in person before you approve.', '/org', 24 * 60);
  alert(HOME_STAFF, 'delivered', 'Delivered: 3 sets of ruled notebooks', 'Both codes matched.', '/requests/demo-req-done1', 2 * 24 * 60, true);
  alert(ADMIN, 'trip_alert', 'Zoya Ansari has been stopped for a while', 'Stopped for 20 minutes, 2.1 km from the home.', '/admin?tab=live', 6);
  alert(ADMIN, 'org_submitted', "Paper Kite Children's Home asked to join", 'Gachibowli. Check the details and approve or reject.', '/admin', 20 * 60);
  alert(ADMIN, 'org_submitted', 'Deccan Care Collective asked to join', 'Banjara Hills. Check the details and approve or reject.', '/admin', 2 * 24 * 60, true);

  // --- Reports ----------------------------------------------------------------------------------
  const report = (id: string, reporterId: string, targetType: 'listing' | 'need' | 'user', targetId: string, reason: string, hoursAgo: number, resolved = false) =>
    state.reports.push({ id, reporterId, targetType, targetId, reason, status: resolved ? 'dismissed' : 'open', createdAt: ago(hoursAgo * HOUR), ...(resolved ? { resolvedAt: ago((hoursAgo - 4) * HOUR), resolvedBy: ADMIN } : {}) });
  report('demo-report-1', 'demo-vol-3', 'listing', 'item-carrom', 'The photo shows fewer blocks than the title says.', 5);
  report('demo-report-2', 'demo-donor-5', 'need', 'demo-need-12', 'This looks like the same need posted twice.', 18);
  report('demo-report-3', DONOR, 'user', 'demo-vol-7', 'Asked for my phone number in chat.', 70, true);

  return state;
}
