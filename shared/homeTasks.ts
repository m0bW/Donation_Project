/**
 * Item 1: the per-person "what to do next" list. Pure: it reads plain arrays, so the local server
 * and the AWS Lambda build the exact same list from their own data.
 */
import { MAX_CUSTODY_ATTEMPTS } from './constants';
import { filterListingCandidatesForNeedItem, getRemainingNeedQuantity } from './matching';
import { buildDeliveryFeed, canVolunteerAcceptDeliveries } from './requests';
import type {
  Booking,
  Certificate,
  HomeTask,
  Listing,
  Need,
  NeedItem,
  Organisation,
  Report,
  Request,
  Session,
  User,
  VolunteerApproval,
  VolunteerProfile,
} from './types';

export interface HomeTaskSource {
  users: User[];
  listings: Listing[];
  requests: Request[];
  needs: Need[];
  needItems: NeedItem[];
  organisations: Organisation[];
  volunteerProfiles: VolunteerProfile[];
  volunteerApprovals: VolunteerApproval[];
  sessions: Session[];
  bookings: Booking[];
  certificates: Certificate[];
  reports: Report[];
}

const DAY = 86_400_000;

/** Why a handoff needs an admin's eye, or null when it is fine. */
export function stuckReason(r: Request, now = Date.now()): string | null {
  if (r.status === 'delivered' || r.status === 'cancelled') return null;
  if (r.attempts >= MAX_CUSTODY_ATTEMPTS) return 'Locked after 5 wrong codes';
  const since = new Date(r.timeline.at(-1)?.at ?? r.createdAt).getTime();
  if (r.status === 'picked_up' && now - since > 2 * DAY) return 'Collected more than 2 days ago, not delivered';
  if (r.status === 'pending' && now - since > 7 * DAY) return 'Waiting more than a week';
  if (r.status === 'accepted' && r.pickupDeadline && new Date(r.pickupDeadline).getTime() < now) return 'Pickup deadline passed';
  return null;
}

const URGENT = 10;
const ACTION = 20;
const INFO = 50;
const DONE = 80;

function when(iso?: string) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
}

function donorTasks(state: HomeTaskSource, me: User): HomeTask[] {
  const tasks: HomeTask[] = [];
  const myRequests = state.requests.filter((r) => r.donorId === me.id);
  for (const r of myRequests) {
    const listing = state.listings.find((l) => l.id === r.listingId);
    const org = state.organisations.find((o) => o.id === r.orgId);
    const title = listing?.title ?? 'your item';
    const href = `/requests/${r.id}`;
    if (r.status === 'accepted' && r.delivery === 'volunteer') {
      const vol = state.users.find((u) => u.id === r.volunteerId);
      tasks.push({ id: `d-code-${r.id}`, role: 'donor', priority: URGENT, tone: 'urgent', title: `Have your pickup code ready for ${vol?.name ?? 'the volunteer'}`, detail: `They are collecting ${title}${r.pickupDeadline ? ` by ${when(r.pickupDeadline)}` : ''}.`, href, hrefLabel: 'Show my code' });
    } else if ((r.status === 'pending' || r.status === 'accepted') && r.delivery === 'donor') {
      tasks.push({ id: `d-drop-${r.id}`, role: 'donor', priority: URGENT, tone: 'urgent', title: `Take ${title} to ${org?.name ?? 'the home'}`, detail: `${org?.address ?? ''}. Ask the staff for their 6-digit code and enter it when you hand it over.`, href, hrefLabel: 'Open handoff' });
    } else if (r.status === 'pending') {
      tasks.push({ id: `d-wait-${r.id}`, role: 'donor', priority: INFO, title: `${org?.name ?? 'A home'} reserved ${title}`, detail: 'Waiting for a volunteer to agree to collect it. You will be told when someone does.', href, hrefLabel: 'Details' });
    } else if (r.status === 'picked_up') {
      tasks.push({ id: `d-way-${r.id}`, role: 'donor', priority: DONE, tone: 'done', title: `${title} is on its way to ${org?.name ?? 'the home'}`, href, hrefLabel: 'Details' });
    }
  }
  const mine = state.listings.filter((l) => l.donorId === me.id);
  const waiting = mine.filter((x) => x.status === 'available' && !x.offeredToNeedItemId);
  if (waiting.length > 2) {
    // Several items waiting: one line, not a wall of repeats.
    tasks.push({ id: 'd-avail-many', role: 'donor', priority: ACTION, title: `${waiting.length} of your items are waiting for a home`, detail: 'Homes nearby can see them. You can offer any of them to a specific need.', href: '/donor', hrefLabel: 'See your items' });
  }
  for (const l of mine.filter((x) => x.status === 'available' && (x.offeredToNeedItemId || waiting.length <= 2))) {
    if (l.offeredToNeedItemId) {
      const item = state.needItems.find((n) => n.id === l.offeredToNeedItemId);
      const org = item && state.organisations.find((o) => o.id === item.orgId);
      tasks.push({ id: `d-offer-${l.id}`, role: 'donor', priority: INFO, title: `Waiting for ${org?.name ?? 'the home'} to accept ${l.title}`, detail: 'You offered it for their need. You will be told when they reply.' });
    } else {
      tasks.push({ id: `d-avail-${l.id}`, role: 'donor', priority: ACTION, title: `${l.title} is waiting for a home`, detail: 'See which homes need it, or offer it to one.', href: `/matches?listing=${l.id}`, hrefLabel: 'Homes that need it' });
    }
  }
  if (mine.length === 0) {
    tasks.push({ id: 'd-first', role: 'donor', priority: ACTION, title: 'Give your first item', detail: 'One photo is enough. The app fills in the details.', href: '/donor/new', hrefLabel: 'Give an item' });
  }
  return tasks;
}

function volunteerTasks(state: HomeTaskSource, me: User): HomeTask[] {
  const tasks: HomeTask[] = [];
  const vp = state.volunteerProfiles.find((v) => v.userId === me.id);
  if (!vp) {
    return [{ id: 'v-profile', role: 'volunteer', priority: ACTION, title: 'Finish your volunteer profile', detail: 'Tell us your area and when you are free.', href: '/volunteer', hrefLabel: 'Set up' }];
  }
  for (const r of state.requests.filter((x) => x.volunteerId === me.id)) {
    const listing = state.listings.find((l) => l.id === r.listingId);
    const org = state.organisations.find((o) => o.id === r.orgId);
    const href = `/requests/${r.id}`;
    if (r.status === 'accepted') {
      tasks.push({
        id: `v-collect-${r.id}`, role: 'volunteer', priority: URGENT, tone: 'urgent',
        title: `Collect ${listing?.title ?? 'the item'} in ${listing?.area ?? 'Hyderabad'}`,
        detail: `${r.pickupDeadline ? `By ${when(r.pickupDeadline)}. ` : ''}Ask the donor for their pickup code.`,
        href, hrefLabel: 'Address and code',
        actions: [{ label: "I can't make it", method: 'POST', path: `/api/requests/${r.id}/release`, tone: 'secondary' }],
      });
    } else if (r.status === 'picked_up') {
      tasks.push({ id: `v-deliver-${r.id}`, role: 'volunteer', priority: URGENT, tone: 'urgent', title: `Deliver ${listing?.title ?? 'the item'} to ${org?.name ?? 'the home'}`, detail: `${org?.address ?? ''}. Ask the staff for their delivery code.`, href, hrefLabel: 'Open handoff' });
    }
  }
  if (canVolunteerAcceptDeliveries(vp)) {
    const feed = buildDeliveryFeed({ volunteerUser: me, volunteerProfile: vp, requests: state.requests, listings: state.listings, needs: state.needs, needItems: state.needItems, organisations: state.organisations });
    if (feed.length) tasks.push({ id: 'v-feed', role: 'volunteer', priority: ACTION, title: `${feed.length} ${feed.length === 1 ? 'pickup fits' : 'pickups fit'} your area and free time`, href: '/volunteer', hrefLabel: 'See pickups' });
  }
  const soon = Date.now() + 7 * 86_400_000;
  for (const b of state.bookings.filter((x) => x.userId === me.id && x.status === 'booked')) {
    const s = state.sessions.find((x) => x.id === b.sessionId);
    if (!s || new Date(s.startsAt).getTime() < Date.now() || new Date(s.startsAt).getTime() > soon) continue;
    const org = state.organisations.find((o) => o.id === s.orgId);
    tasks.push({ id: `v-session-${b.id}`, role: 'volunteer', priority: INFO, title: `${s.title} at ${org?.name ?? 'a home'}`, detail: `${when(s.startsAt)}, ${s.hours} hours.`, href: '/volunteer', hrefLabel: 'Details' });
  }
  for (const a of state.volunteerApprovals.filter((x) => x.userId === me.id && x.status === 'pending')) {
    const org = state.organisations.find((o) => o.id === a.orgId);
    tasks.push({ id: `v-approval-${a.id}`, role: 'volunteer', priority: INFO, title: `Waiting for ${org?.name ?? 'a home'} to approve you`, detail: 'Then you can book their sessions.' });
  }
  if (vp.hours > 0 && !state.certificates.some((c) => c.userId === me.id && c.hours === vp.hours)) {
    tasks.push({ id: 'v-cert', role: 'volunteer', priority: INFO, title: `Download your certificate for ${vp.hours} hours`, href: '/volunteer', hrefLabel: 'Get certificate' });
  }
  return tasks;
}

function orgTasks(state: HomeTaskSource, me: User): HomeTask[] {
  const org = state.organisations.find((o) => o.ownerId === me.id && o.status !== 'rejected') ?? state.organisations.find((o) => o.ownerId === me.id);
  if (!org) return [{ id: 'o-register', role: 'organisation', priority: ACTION, title: 'Register your organisation', detail: 'An admin checks it before you can post needs.', href: '/org', hrefLabel: 'Register' }];
  if (org.status === 'pending') return [{ id: 'o-pending', role: 'organisation', priority: INFO, title: `${org.name} is waiting for approval`, detail: 'An admin will check your details. You will be told when it is done.' }];
  if (org.status === 'rejected') return [{ id: 'o-rejected', role: 'organisation', priority: INFO, title: `${org.name} was not approved`, detail: org.rejectionReason }];

  const tasks: HomeTask[] = [];
  // Offers made with "I can give this"
  const myItemIds = new Set(state.needItems.filter((n) => n.orgId === org.id).map((n) => n.id));
  for (const l of state.listings.filter((x) => x.status === 'available' && x.offeredToNeedItemId && myItemIds.has(x.offeredToNeedItemId))) {
    const item = state.needItems.find((n) => n.id === l.offeredToNeedItemId)!;
    const donor = state.users.find((u) => u.id === l.donorId);
    tasks.push({
      id: `o-offer-${l.id}`, role: 'organisation', priority: URGENT, tone: 'urgent',
      title: `${donor?.name ?? 'A donor'} offered ${l.quantity} × ${l.title}`,
      detail: `For "${item.title}". ${l.deliveryPreference === 'donor' ? 'They will bring it to you.' : 'A volunteer will collect it.'}`,
      actions: [
        { label: 'Accept', method: 'POST', path: `/api/offers/${l.id}/respond`, body: { accept: true }, tone: 'primary' },
        { label: 'Decline', method: 'POST', path: `/api/offers/${l.id}/respond`, body: { accept: false }, tone: 'secondary' },
      ],
    });
  }
  // Handoffs that need the home
  for (const r of state.requests.filter((x) => x.orgId === org.id)) {
    const listing = state.listings.find((l) => l.id === r.listingId);
    const href = `/requests/${r.id}`;
    if (r.attempts >= 5 && r.status !== 'delivered' && r.status !== 'cancelled') {
      tasks.push({ id: `o-locked-${r.id}`, role: 'organisation', priority: URGENT, tone: 'urgent', title: `Code entry locked for ${listing?.title ?? 'an item'}`, detail: 'Too many wrong codes. Reset it so they can try again.', href, hrefLabel: 'Details', actions: [{ label: 'Reset attempts', method: 'POST', path: `/api/requests/${r.id}/unlock`, tone: 'primary' }] });
    } else if (r.status === 'picked_up') {
      const vol = state.users.find((u) => u.id === r.volunteerId);
      tasks.push({ id: `o-arriving-${r.id}`, role: 'organisation', priority: URGENT, tone: 'urgent', title: `${vol?.name ?? 'A volunteer'} is bringing ${listing?.title ?? 'an item'}`, detail: 'Have your delivery code ready.', href, hrefLabel: 'Show code' });
    } else if (r.delivery === 'donor' && (r.status === 'pending' || r.status === 'accepted')) {
      const donor = state.users.find((u) => u.id === r.donorId);
      tasks.push({ id: `o-dropoff-${r.id}`, role: 'organisation', priority: ACTION, title: `${donor?.name ?? 'A donor'} is bringing ${listing?.title ?? 'an item'}`, detail: 'Give them your delivery code when they arrive.', href, hrefLabel: 'Show code' });
    }
  }
  // Volunteers asking to join
  for (const a of state.volunteerApprovals.filter((x) => x.orgId === org.id && x.status === 'pending')) {
    const vol = state.users.find((u) => u.id === a.userId);
    // No one-tap approve: approving vouches for the person, so staff confirm the ID check on the organisation page.
    tasks.push({
      id: `o-approval-${a.id}`,
      role: 'organisation',
      priority: ACTION,
      title: `${vol?.name ?? 'A volunteer'} wants to volunteer with you`,
      detail: `${vol ? `${vol.area}. ` : ''}Approve after you have seen their photo ID in person.`,
      href: '/org#volunteers',
      hrefLabel: 'Check ID and approve',
      actions: [{ label: 'Decline', method: 'POST', path: `/api/approvals/${encodeURIComponent(a.id)}/review`, body: { status: 'rejected' }, tone: 'secondary' }],
    });
  }
  // Sessions that finished but nobody confirmed who came
  for (const s of state.sessions.filter((x) => x.orgId === org.id && new Date(x.startsAt).getTime() < Date.now())) {
    const waiting = state.bookings.filter((b) => b.sessionId === s.id && b.status === 'booked').length;
    if (waiting) tasks.push({ id: `o-confirm-${s.id}`, role: 'organisation', priority: ACTION, title: `Confirm who came to ${s.title}`, detail: `${waiting} ${waiting === 1 ? 'volunteer' : 'volunteers'} waiting for their hours.`, href: '/org', hrefLabel: 'Confirm hours' });
  }
  // Suggested matches: the nearest available item for each open need item, max 3.
  const openNeeds = state.needs.filter((n) => n.orgId === org.id && n.status === 'open');
  const suggested = new Set<string>();
  for (const need of openNeeds) {
    for (const item of state.needItems.filter((i) => i.needId === need.id && getRemainingNeedQuantity(i) > 0)) {
      if (suggested.size >= 3) break;
      const [best] = filterListingCandidatesForNeedItem({
        needItem: item, need, organisation: org,
        listings: state.listings.filter((l) => !l.offeredToNeedItemId && !suggested.has(l.id)),
        radiusKm: 15, maxCandidates: 1,
      });
      if (!best) continue;
      suggested.add(best.listing.id);
      tasks.push({
        id: `o-suggest-${item.id}-${best.listing.id}`, role: 'organisation', priority: ACTION,
        title: `${best.listing.title} could fill "${item.title}"`,
        detail: `${best.distanceKm.toFixed(1)} km away in ${best.listing.area}. ${best.listing.deliveryPreference === 'donor' ? 'The donor will bring it.' : 'A volunteer would collect it.'}`,
        href: `/matches?needItem=${item.id}`, hrefLabel: 'More options',
        actions: [{ label: 'Reserve', method: 'POST', path: '/api/requests/reserve', body: { listingId: best.listing.id, needItemId: item.id }, tone: 'primary' }],
      });
    }
  }
  if (!state.needs.some((n) => n.orgId === org.id)) {
    tasks.push({ id: 'o-first-need', role: 'organisation', priority: ACTION, title: 'Post your first need', detail: 'Describe it in one sentence; the app suggests the items.', href: '/org', hrefLabel: 'Post a need' });
  }
  return tasks;
}

function adminTasks(state: HomeTaskSource): HomeTask[] {
  const tasks: HomeTask[] = [];
  const pending = state.organisations.filter((o) => o.status === 'pending').length;
  if (pending) tasks.push({ id: 'a-orgs', role: 'admin', priority: URGENT, tone: 'urgent', title: `${pending} ${pending === 1 ? 'organisation is' : 'organisations are'} waiting for review`, href: '/admin', hrefLabel: 'Review' });
  const reports = state.reports.filter((r) => r.status === 'open').length;
  if (reports) tasks.push({ id: 'a-reports', role: 'admin', priority: URGENT, tone: 'urgent', title: `${reports} ${reports === 1 ? 'report' : 'reports'} to look at`, href: '/admin?tab=reports', hrefLabel: 'Open reports' });
  const stuck = state.requests.filter((r) => stuckReason(r)).length;
  if (stuck) tasks.push({ id: 'a-stuck', role: 'admin', priority: ACTION, title: `${stuck} ${stuck === 1 ? 'handoff needs' : 'handoffs need'} attention`, href: '/admin?tab=handoffs', hrefLabel: 'See handoffs' });
  return tasks;
}

/** Item 1: one "what to do next" list for whoever is signed in, across every role they hold. */
/** Trust steps that unlock everything else, shown first. */
function trustTasks(state: HomeTaskSource, me: User): HomeTask[] {
  const tasks: HomeTask[] = [];
  const role = me.roles.find((r) => r !== 'admin') ?? 'donor';
  if (!me.emailVerifiedAt) {
    tasks.push({
      id: 'trust-email',
      role,
      priority: 0,
      tone: 'urgent',
      title: 'Confirm your email to get started',
      detail: `Enter the 6-digit code we sent to ${me.email}. Until then you can look around but not give, collect or post.`,
      href: '/verify-email',
      hrefLabel: 'Enter code',
    });
  }
  const idChecked = state.volunteerApprovals.some((a) => a.userId === me.id && a.status === 'approved' && a.idChecked);
  const vp = state.volunteerProfiles.find((v) => v.userId === me.id);
  if (me.roles.includes('volunteer') && !idChecked && vp?.helpTypes.some((h) => h === 'delivery' || h === 'both')) {
    const waiting = state.volunteerApprovals.some((a) => a.userId === me.id && a.status === 'pending');
    tasks.push({
      id: 'trust-id',
      role: 'volunteer',
      priority: 1,
      title: waiting ? 'Visit the home to finish your ID check' : 'Get your ID checked before your first pickup',
      detail: waiting
        ? 'Take your original photo ID (Aadhaar, PAN, driving licence, voter ID or passport). Staff will approve you once they have seen it.'
        : 'Pickups mean visiting donors at home, so a partner home must see your photo ID in person first. Ask a home near you.',
      href: '/volunteer#sessions',
      hrefLabel: waiting ? 'See your request' : 'Choose a home',
    });
  }
  return tasks;
}

export function buildHomeTasks(state: HomeTaskSource, me: User): HomeTask[] {
  const tasks = [
    ...trustTasks(state, me),
    ...(me.roles.includes('admin') ? adminTasks(state) : []),
    ...(me.roles.includes('organisation') ? orgTasks(state, me) : []),
    ...(me.roles.includes('volunteer') ? volunteerTasks(state, me) : []),
    ...(me.roles.includes('donor') ? donorTasks(state, me) : []),
  ];
  return tasks.sort((a, b) => a.priority - b.priority);
}

