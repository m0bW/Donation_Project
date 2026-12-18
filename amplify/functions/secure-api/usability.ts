/**
 * Usability items on AWS: to-do list, notifications, profile, undo actions, offers, reports and
 * admin tools. Same rules as the local server (local-server/routes/{home,manage,admin,account}.ts);
 * the to-do list and "stuck" rules come from shared/homeTasks.ts so both sides agree exactly.
 */
import { endTripLambda } from './tracking';
import { publicListing } from './views';
import { AdminDisableUserCommand, AdminEnableUserCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { HYDERABAD_LOCALITIES, MAX_CUSTODY_ATTEMPTS } from '../../../shared/constants';
import { buildHomeTasks, stuckReason, type HomeTaskSource } from '../../../shared/homeTasks';
import { createReportSchema, resolveReportSchema, updateListingSchema, updateProfileSchema } from '../../../shared/schemas';
import type { NotificationKind, Request as DonationRequest, TimelineEvent, User } from '../../../shared/types';
import { releaseTimedOutRequest, reserveListingTx } from '../shared/atomic';
import { type Caller, type DataClient, type ResolverEvent, firstIssue, getDataClient, listAll, requireGroup, unwrap } from '../shared/lambdaUtils';

const cognito = new CognitoIdentityProviderClient({});

function parseTimeline(raw: unknown): TimelineEvent[] {
  if (Array.isArray(raw)) return raw as TimelineEvent[];
  try {
    return typeof raw === 'string' ? (JSON.parse(raw) as TimelineEvent[]) : [];
  } catch {
    return [];
  }
}

/** Write an in-app notification for each person (skipping the one who caused it). */
export async function notifyUsers(
  client: DataClient,
  userIds: (string | null | undefined)[],
  input: { kind: NotificationKind; title: string; body?: string; link?: string },
  exclude?: string,
) {
  const targets = [...new Set(userIds.filter((u): u is string => Boolean(u) && u !== exclude))];
  await Promise.all(targets.map((userId) => client.models.Notification.create({ userId, ...input })));
}

async function loadSource(client: DataClient): Promise<HomeTaskSource> {
  const L = <T,>(f: (t?: string | null) => Promise<{ data: T[]; nextToken?: string | null }>, what: string) => listAll(f, what);
  const [users, listings, requests, needs, needItems, organisations, volunteerProfiles, volunteerApprovals, sessions, bookings, certificates, reports] =
    await Promise.all([
      L((t) => client.models.User.list({ limit: 500, nextToken: t }), 'users'),
      L((t) => client.models.Listing.list({ limit: 500, nextToken: t }), 'listings'),
      L((t) => client.models.Request.list({ limit: 500, nextToken: t }), 'requests'),
      L((t) => client.models.Need.list({ limit: 500, nextToken: t }), 'needs'),
      L((t) => client.models.NeedItem.list({ limit: 500, nextToken: t }), 'need items'),
      L((t) => client.models.Organisation.list({ limit: 500, nextToken: t }), 'organisations'),
      L((t) => client.models.VolunteerProfile.list({ limit: 500, nextToken: t }), 'volunteer profiles'),
      L((t) => client.models.VolunteerApproval.list({ limit: 500, nextToken: t }), 'approvals'),
      L((t) => client.models.Session.list({ limit: 500, nextToken: t }), 'sessions'),
      L((t) => client.models.Booking.list({ limit: 500, nextToken: t }), 'bookings'),
      L((t) => client.models.Certificate.list({ limit: 500, nextToken: t }), 'certificates'),
      L((t) => client.models.Report.list({ limit: 500, nextToken: t }), 'reports'),
    ]);
  return {
    users,
    listings,
    requests: requests.map((r) => ({ ...r, timeline: parseTimeline(r.timeline) })),
    needs,
    needItems,
    organisations,
    volunteerProfiles: volunteerProfiles.map((v) => ({ ...v, userId: v.userId })),
    volunteerApprovals,
    sessions,
    bookings,
    certificates,
    reports,
  } as unknown as HomeTaskSource;
}

async function me(client: DataClient, caller: Caller): Promise<User> {
  const user = unwrap(await client.models.User.get({ id: caller.sub }), 'Load user');
  if (!user) throw new Error('Finish your profile first.');
  if (user.suspended) throw new Error('Forbidden: this account is suspended.');
  return { ...user, roles: [...new Set([...(user.roles as User['roles']), ...(caller.groups as User['roles'])])] } as unknown as User;
}

export async function getHomeTasksLambda(caller: Caller) {
  const client = await getDataClient();
  const [user, source] = await Promise.all([me(client, caller), loadSource(client)]);
  return buildHomeTasks(source, user);
}

export async function listNotificationsLambda(caller: Caller) {
  const client = await getDataClient();
  const mine = await listAll((t) => client.models.Notification.list({ filter: { userId: { eq: caller.sub } }, limit: 500, nextToken: t }), 'notifications');
  mine.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  return { notifications: mine.slice(0, 50), unreadCount: mine.filter((n) => !n.readAt).length };
}

export async function markNotificationsReadLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const now = new Date().toISOString();
  const id = event.arguments.id ? String(event.arguments.id) : null;
  const mine = await listAll((t) => client.models.Notification.list({ filter: { userId: { eq: caller.sub } }, limit: 500, nextToken: t }), 'notifications');
  await Promise.all(mine.filter((n) => !n.readAt && (!id || n.id === id)).map((n) => client.models.Notification.update({ id: n.id, readAt: now })));
  return { ok: true };
}

export async function updateMyProfileLambda(event: ResolverEvent, caller: Caller) {
  const parsed = updateProfileSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Check the details.'));
  const client = await getDataClient();
  const d = parsed.data;
  return unwrap(
    await client.models.User.update({
      id: caller.sub,
      ...(d.name ? { name: d.name } : {}),
      ...(d.area ? { area: d.area, ...HYDERABAD_LOCALITIES[d.area] } : {}),
      ...(d.addressPrivate !== undefined ? { addressPrivate: d.addressPrivate || null } : {}),
    }),
    'Update profile',
  );
}

export async function updateListingLambda(event: ResolverEvent, caller: Caller) {
  const { id, ...rest } = event.arguments as Record<string, unknown>;
  const parsed = updateListingSchema.safeParse(rest);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Check the details.'));
  const client = await getDataClient();
  const listing = unwrap(await client.models.Listing.get({ id: String(id) }), 'Load listing');
  if (!listing || listing.donorId !== caller.sub) throw new Error('Listing not found.');
  if (listing.status !== 'available') throw new Error('A home has already reserved this item, so it can no longer be edited.');
  const { addressPrivate, ...fields } = parsed.data;
  if (addressPrivate !== undefined) await client.models.ListingPrivate.update({ id: listing.id, addressPrivate });
  return unwrap(await client.models.Listing.update({ id: listing.id, ...fields }), 'Update listing');
}

async function cancelRequestRow(client: DataClient, r: DonationRequest & { orgOwner?: string }, actorId: string, actorRole: string, reason: string, relist: boolean) {
  const [listing, item] = await Promise.all([
    client.models.Listing.get({ id: r.listingId }).then((x) => unwrap(x, 'Load listing')),
    client.models.NeedItem.get({ id: r.needItemId }).then((x) => unwrap(x, 'Load need item')),
  ]);
  const timeline = [...parseTimeline(r.timeline), { status: 'cancelled', at: new Date().toISOString(), actorRole, note: reason }];
  await client.models.Request.update({ id: r.id, status: 'cancelled', pickupDeadline: null, timeline: JSON.stringify(timeline) });
  if (listing && listing.status === 'reserved' && relist) await client.models.Listing.update({ id: listing.id, status: 'available' });
  if (item && listing) {
    await client.models.NeedItem.update({ id: item.id, quantityPledged: Math.max(item.quantityReceived, item.quantityPledged - listing.quantity) });
  }
  await notifyUsers(client, [r.donorId, r.volunteerId, r.orgOwner], { kind: 'cancelled', title: `Delivery cancelled: ${listing?.title ?? 'item'}`, body: reason, link: `/requests/${r.id}` }, actorId);
}

async function loadRequest(client: DataClient, id: string) {
  const r = unwrap(await client.models.Request.get({ id }), 'Load request');
  if (!r) throw new Error('Request not found.');
  const org = unwrap(await client.models.Organisation.get({ id: r.orgId }), 'Load organisation');
  return { ...(r as unknown as DonationRequest), orgOwner: org?.ownerId };
}

export async function withdrawListingLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const listing = unwrap(await client.models.Listing.get({ id: String(event.arguments.id) }), 'Load listing');
  if (!listing || listing.donorId !== caller.sub) throw new Error('Listing not found.');
  if (listing.status === 'donated' || listing.status === 'removed') throw new Error('This item can no longer be withdrawn.');
  const reqs = await listAll((t) => client.models.Request.list({ filter: { listingId: { eq: listing.id } }, limit: 100, nextToken: t }), 'requests');
  const active = reqs.find((r) => r.status === 'pending' || r.status === 'accepted' || r.status === 'picked_up');
  if (active?.status === 'picked_up') throw new Error('A volunteer has already collected this item.');
  if (active) await cancelRequestRow(client, await loadRequest(client, active.id), caller.sub, 'donor', 'The donor withdrew the item.', false);
  return unwrap(await client.models.Listing.update({ id: listing.id, status: 'removed', removedReason: 'withdrawn', offeredToNeedItemId: null }), 'Withdraw');
}

export async function cancelDeliveryLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const r = await loadRequest(client, String(event.arguments.requestId));
  const role = caller.sub === r.donorId ? 'donor' : caller.sub === r.orgOwner ? 'organisation' : caller.groups.includes('admin') ? 'admin' : null;
  if (!role) throw new Error('Forbidden: only the donor or the receiving home can cancel this delivery.');
  if (r.status !== 'pending' && r.status !== 'accepted') throw new Error('This delivery can no longer be cancelled.');
  const who = role === 'donor' ? 'The donor' : role === 'admin' ? 'The Cape of Care team' : 'The home';
  const reason = event.arguments.reason ? `${who} cancelled: ${String(event.arguments.reason).slice(0, 200)}` : `${who} cancelled the delivery.`;
  await cancelRequestRow(client, r, caller.sub, role, reason, true);
  await endTripLambda(client, r.id);
  return { ok: true };
}

export async function releasePickupLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const r = await loadRequest(client, String(event.arguments.requestId));
  if (r.volunteerId !== caller.sub || r.status !== 'accepted') throw new Error('Only pickups you have not collected yet can be handed back.');
  const timeline = [...parseTimeline(r.timeline), { status: 'pending', at: new Date().toISOString(), actorRole: 'volunteer', note: "The volunteer can't make it; back in the pickup list." }];
  if (!(await releaseTimedOutRequest(r.id, caller.sub, timeline))) throw new Error('This pickup changed in the meantime. Refresh and try again.');
  await endTripLambda(client, r.id);
  await notifyUsers(client, [r.donorId, r.orgOwner], { kind: 'released', title: "The volunteer can't collect it", body: "It's back in the pickup list for another volunteer.", link: `/requests/${r.id}` });
  return { ok: true };
}

export async function unlockDeliveryLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const r = await loadRequest(client, String(event.arguments.requestId));
  if (!(caller.groups.includes('admin') || caller.sub === r.orgOwner)) throw new Error('Forbidden: only the receiving home or an admin can reset code attempts.');
  if (r.attempts < MAX_CUSTODY_ATTEMPTS) throw new Error('This delivery is not locked.');
  await client.models.Request.update({ id: r.id, attempts: 0 });
  await notifyUsers(client, [r.donorId, r.volunteerId], { kind: 'unlocked', title: 'You can enter the code again', link: `/requests/${r.id}` }, caller.sub);
  return { ok: true };
}

export async function setNeedStatusLambda(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'organisation');
  const client = await getDataClient();
  const need = unwrap(await client.models.Need.get({ id: String(event.arguments.needId) }), 'Load need');
  if (!need) throw new Error('Need not found.');
  const org = unwrap(await client.models.Organisation.get({ id: need.orgId }), 'Load organisation');
  if (!org || org.ownerId !== caller.sub || org.status !== 'approved') throw new Error('Forbidden: not your organisation.');
  if (need.status === 'fulfilled') throw new Error('This need is already fulfilled.');
  return unwrap(await client.models.Need.update({ id: need.id, status: event.arguments.open ? 'open' : 'closed' }), 'Update need');
}

export async function listOffersLambda(caller: Caller) {
  const client = await getDataClient();
  const [orgs, items, listings, users] = await Promise.all([
    listAll((t) => client.models.Organisation.list({ filter: { ownerId: { eq: caller.sub } }, limit: 100, nextToken: t }), 'organisations'),
    listAll((t) => client.models.NeedItem.list({ limit: 500, nextToken: t }), 'need items'),
    listAll((t) => client.models.Listing.list({ filter: { status: { eq: 'available' } }, limit: 500, nextToken: t }), 'listings'),
    listAll((t) => client.models.User.list({ limit: 500, nextToken: t }), 'users'),
  ]);
  const myOrgIds = new Set(orgs.map((o) => o.id));
  const offers = listings
    .filter((l) => l.offeredToNeedItemId)
    .map((l) => ({ listing: l, needItem: items.find((i) => i.id === l.offeredToNeedItemId) }))
    .filter((o) => o.needItem && myOrgIds.has(o.needItem.orgId))
    .map((o) => ({ ...o, donorName: users.find((u) => u.id === o.listing.donorId)?.name ?? 'A donor' }));
  return Promise.all(offers.map(async (o) => ({ ...o, listing: await publicListing(o.listing as unknown as Parameters<typeof publicListing>[0]) })));
}

export async function respondToOfferLambda(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'organisation');
  const client = await getDataClient();
  const listing = unwrap(await client.models.Listing.get({ id: String(event.arguments.listingId) }), 'Load listing');
  const item = listing?.offeredToNeedItemId ? unwrap(await client.models.NeedItem.get({ id: listing.offeredToNeedItemId }), 'Load need item') : null;
  if (!listing || !item) throw new Error('Offer not found.');
  const org = unwrap(await client.models.Organisation.get({ id: item.orgId }), 'Load organisation');
  if (!org || org.ownerId !== caller.sub || org.status !== 'approved') throw new Error('Forbidden: not your organisation.');
  await client.models.Listing.update({ id: listing.id, offeredToNeedItemId: null });
  if (!event.arguments.accept) {
    await notifyUsers(client, [listing.donorId], { kind: 'offer_declined', title: `${org.name} can't use your ${listing.title} right now`, body: 'It stays listed for other homes.' });
    return { ok: true };
  }
  const delivery = (listing.deliveryPreference as 'donor' | 'volunteer' | null) ?? 'volunteer';
  const requestId = await reserveListingTx({
    listingId: listing.id,
    needItemId: item.id,
    orgId: org.id,
    donorId: listing.donorId,
    quantity: listing.quantity,
    delivery,
    meetingPlace: delivery === 'donor' ? org.address : undefined,
    meetingTime: listing.pickupSlot ?? undefined,
    timeline: [{ status: 'pending', at: new Date().toISOString(), actorRole: 'organisation', note: `Accepted your offer for "${item.title}"` }],
  });
  await notifyUsers(client, [listing.donorId], { kind: 'reserved', title: `${org.name} accepted your ${listing.title}`, link: `/requests/${requestId}` });
  return { requestId };
}

export async function createReportLambda(event: ResolverEvent, caller: Caller) {
  const parsed = createReportSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Check the report.'));
  const client = await getDataClient();
  await client.models.Report.create({ reporterId: caller.sub, ...parsed.data, status: 'open' });
  return { message: 'Thanks. The Cape of Care team will review it.' };
}

export async function listReportsLambda() {
  const client = await getDataClient();
  const [reports, users, listings, needs, orgs] = await Promise.all([
    listAll((t) => client.models.Report.list({ limit: 500, nextToken: t }), 'reports'),
    listAll((t) => client.models.User.list({ limit: 500, nextToken: t }), 'users'),
    listAll((t) => client.models.Listing.list({ limit: 500, nextToken: t }), 'listings'),
    listAll((t) => client.models.Need.list({ limit: 500, nextToken: t }), 'needs'),
    listAll((t) => client.models.Organisation.list({ limit: 500, nextToken: t }), 'organisations'),
  ]);
  // Same view as the local server: what was reported, in words, and who reported it.
  const describe = async (r: (typeof reports)[number]): Promise<string> => {
    switch (r.targetType) {
      case 'listing':
        return `Item: ${listings.find((l) => l.id === r.targetId)?.title ?? 'deleted'}`;
      case 'need':
        return `Need: ${needs.find((n) => n.id === r.targetId)?.title ?? 'deleted'}`;
      case 'message': {
        const m = unwrap(await client.models.Message.get({ id: r.targetId }), 'Load message');
        return `Message: "${m?.text.slice(0, 80) ?? 'deleted'}"`;
      }
      case 'user':
        return `Person: ${users.find((u) => u.id === r.targetId)?.name ?? 'deleted'}`;
      default:
        return `Organisation: ${orgs.find((o) => o.id === r.targetId)?.name ?? 'deleted'}`;
    }
  };
  const sorted = [...reports].sort(
    (a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.createdAt.localeCompare(a.createdAt),
  );
  return Promise.all(
    sorted.map(async (r) => ({ ...r, target: await describe(r), reporterName: users.find((u) => u.id === r.reporterId)?.name })),
  );
}

export async function resolveReportLambda(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'admin');
  const parsed = resolveReportSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error('Choose remove or dismiss.');
  const client = await getDataClient();
  const report = unwrap(await client.models.Report.get({ id: String(event.arguments.id) }), 'Load report');
  if (!report || report.status !== 'open') throw new Error('This report was already handled.');
  if (parsed.data.action === 'remove') {
    if (report.targetType === 'listing') await client.models.Listing.update({ id: report.targetId, status: 'removed', removedReason: 'admin' });
    if (report.targetType === 'need') await client.models.Need.update({ id: report.targetId, status: 'closed' });
    if (report.targetType === 'message') await client.models.Message.update({ id: report.targetId, text: '[Removed by the Cape of Care team]' });
    if (report.targetType === 'organisation') await client.models.Organisation.update({ id: report.targetId, status: 'rejected', rejectionReason: 'Removed after a report.' });
    if (report.targetType === 'user') await setSuspended(client, report.targetId, true);
  }
  await client.models.Report.update({ id: report.id, status: parsed.data.action === 'remove' ? 'removed' : 'dismissed', resolvedAt: new Date().toISOString(), resolvedBy: caller.sub });
  await notifyUsers(client, [report.reporterId], { kind: 'report_resolved', title: parsed.data.action === 'remove' ? 'Thanks: we removed what you reported' : 'We looked at your report' });
  return { ok: true };
}

async function setSuspended(client: DataClient, userId: string, suspended: boolean) {
  const user = unwrap(await client.models.User.get({ id: userId }), 'Load user');
  if (!user) throw new Error('Person not found.');
  if (user.roles.includes('admin')) throw new Error('Admin accounts are managed by the platform team.');
  await client.models.User.update({ id: userId, suspended });
  // Disabling the Cognito user blocks sign-in and token refresh everywhere.
  if (process.env.USER_POOL_ID) {
    const Cmd = suspended ? AdminDisableUserCommand : AdminEnableUserCommand;
    await cognito.send(new Cmd({ UserPoolId: process.env.USER_POOL_ID, Username: userId }));
  }
}

export async function listUsersAdminLambda(event: ResolverEvent) {
  const client = await getDataClient();
  const q = String(event.arguments.q ?? '').toLowerCase();
  const [users, listings, requests, profiles, reports] = await Promise.all([
    listAll((t) => client.models.User.list({ limit: 500, nextToken: t }), 'users'),
    listAll((t) => client.models.Listing.list({ limit: 500, nextToken: t }), 'listings'),
    listAll((t) => client.models.Request.list({ limit: 500, nextToken: t }), 'requests'),
    listAll((t) => client.models.VolunteerProfile.list({ limit: 500, nextToken: t }), 'volunteer profiles'),
    listAll((t) => client.models.Report.list({ limit: 500, nextToken: t }), 'reports'),
  ]);
  // Same row as the local server's admin People tab.
  return users
    .filter((u) => !q || `${u.name} ${u.email} ${u.area}`.toLowerCase().includes(q))
    .map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      roles: u.roles,
      area: u.area,
      createdAt: u.createdAt,
      isDemo: u.isDemo ?? undefined,
      suspended: Boolean(u.suspended),
      listings: listings.filter((l) => l.donorId === u.id).length,
      deliveries: requests.filter((r) => r.volunteerId === u.id && r.status === 'delivered').length,
      hours: profiles.find((v) => v.id === u.id)?.hours ?? 0,
      openReports: reports.filter((r) => r.status === 'open' && r.targetType === 'user' && r.targetId === u.id).length,
    }))
    .sort((a, b) => b.openReports - a.openReports || a.name.localeCompare(b.name));
}

export async function suspendUserLambda(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'admin');
  const client = await getDataClient();
  await setSuspended(client, String(event.arguments.id), Boolean(event.arguments.suspended));
  return { ok: true };
}

export async function listStuckDeliveriesLambda() {
  const client = await getDataClient();
  const [requests, listings, orgs, users] = await Promise.all([
    listAll((t) => client.models.Request.list({ limit: 500, nextToken: t }), 'requests'),
    listAll((t) => client.models.Listing.list({ limit: 500, nextToken: t }), 'listings'),
    listAll((t) => client.models.Organisation.list({ limit: 500, nextToken: t }), 'organisations'),
    listAll((t) => client.models.User.list({ limit: 500, nextToken: t }), 'users'),
  ]);
  const nameOf = (id?: string | null) => (id ? users.find((u) => u.id === id)?.name : undefined);
  return requests
    .map((r) => ({ ...r, timeline: parseTimeline(r.timeline) }))
    .map((r) => ({ r, reason: stuckReason(r as unknown as DonationRequest) }))
    .filter((x) => x.reason)
    .map(({ r, reason }) => ({
      id: r.id,
      status: r.status,
      attempts: r.attempts,
      reason,
      listingTitle: listings.find((l) => l.id === r.listingId)?.title ?? 'Item',
      orgName: orgs.find((o) => o.id === r.orgId)?.name ?? 'Organisation',
      donorName: nameOf(r.donorId) ?? 'Donor',
      volunteerName: nameOf(r.volunteerId),
      updatedAt: r.timeline.at(-1)?.at ?? r.createdAt,
    }));
}
