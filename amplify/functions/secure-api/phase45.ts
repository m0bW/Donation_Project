/**
 * Flows 4-5 on AWS: volunteer enrolment, atomic reservation, atomic claim, matched delivery feed.
 * Same rules as local-server/requests.ts and local-server/routes/requests.ts.
 */
import { publicListing } from './views';
import { AdminAddUserToGroupCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { HYDERABAD_LOCALITIES } from '../../../shared/constants';
import { buildDeliveryFeed, canVolunteerAcceptDeliveries } from '../../../shared/requests';
import { reserveListingSchema, volunteerProfileSchema } from '../../../shared/schemas';
import type { Listing, Need, NeedItem, Organisation, Request as DonationRequest, TimelineEvent, VolunteerProfile } from '../../../shared/types';
import { claimRequestCond, reserveListingTx } from '../shared/atomic';
import { schedulePickupTimeout } from './phase9';
import { notifyUsers } from './usability';
import { checkTripClaim, startTripLambda } from './tracking';
import { type Caller, type ResolverEvent, firstIssue, getDataClient, listAll, requireGroup, unwrap } from '../shared/lambdaUtils';

const cognito = new CognitoIdentityProviderClient({});

function parseTimeline(raw: unknown): TimelineEvent[] {
  if (Array.isArray(raw)) return raw as TimelineEvent[];
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as TimelineEvent[];
    } catch {
      return [];
    }
  }
  return [];
}

export async function updateVolunteerProfileLambda(event: ResolverEvent, caller: Caller) {
  const parsed = volunteerProfileSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid volunteer profile'));
  if (caller.groups.includes('admin')) throw new Error('Admin account profiles are managed separately.');
  const data = parsed.data;
  const client = await getDataClient();

  const user = unwrap(await client.models.User.get({ id: caller.sub }), 'Load user');
  if (!user) throw new Error('Finish your profile first (assignSelfRoles).');
  const roles = user.roles.includes('volunteer') ? user.roles : [...user.roles, 'volunteer'];
  unwrap(
    await client.models.User.update({ id: caller.sub, area: data.area, ...HYDERABAD_LOCALITIES[data.area], roles }),
    'Update user',
  );
  if (!caller.groups.includes('volunteer') && process.env.USER_POOL_ID) {
    await cognito.send(new AdminAddUserToGroupCommand({ UserPoolId: process.env.USER_POOL_ID, Username: caller.username, GroupName: 'volunteer' }));
  }

  const fields = {
    helpTypes: [...new Set(data.helpTypes)],
    freeSlots: [...new Set(data.freeSlots)],
    skills: [...new Set(data.skills)],
    adultConfirmed18Plus: true,
    ...(data.urgentEmailAlerts !== undefined ? { urgentEmailAlerts: data.urgentEmailAlerts } : {}),
  };
  const existing = unwrap(await client.models.VolunteerProfile.get({ id: caller.sub }), 'Load volunteer profile');
  const volunteerProfile = existing
    ? unwrap(await client.models.VolunteerProfile.update({ id: caller.sub, ...fields }), 'Update volunteer profile')
    : unwrap(
        await client.models.VolunteerProfile.create({ id: caller.sub, owner: caller.ownerValue, userId: caller.sub, hours: 0, ...fields }),
        'Create volunteer profile',
      );
  return { volunteerProfile, refreshTokens: !caller.groups.includes('volunteer') };
}

export async function reserveListingLambda(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'organisation');
  const parsed = reserveListingSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid reservation'));
  const client = await getDataClient();

  const needItem = unwrap(await client.models.NeedItem.get({ id: parsed.data.needItemId }), 'Load need item');
  if (!needItem) throw new Error('Need item not found.');
  const [need, org, listing] = await Promise.all([
    client.models.Need.get({ id: needItem.needId }).then((r) => unwrap(r, 'Load need')),
    client.models.Organisation.get({ id: needItem.orgId }).then((r) => unwrap(r, 'Load organisation')),
    client.models.Listing.get({ id: parsed.data.listingId }).then((r) => unwrap(r, 'Load listing')),
  ]);
  if (!need || !org) throw new Error('Parent need or organisation not found.');
  if (org.ownerId !== caller.sub) throw new Error('Forbidden: you do not own this organisation.');
  if (org.status !== 'approved') throw new Error('Forbidden: unapproved organisations cannot reserve listings.');
  if (need.status !== 'open') throw new Error('Only open needs can reserve listings.');
  if (!listing || listing.status === 'removed') throw new Error('Listing not found.');
  if (listing.category !== needItem.category) throw new Error('Category mismatch between listing and need.');

  const delivery = (listing.deliveryPreference as 'donor' | 'volunteer' | null) ?? parsed.data.delivery ?? 'volunteer';
  const now = new Date().toISOString();
  const requestId = await reserveListingTx({
    listingId: listing.id,
    needItemId: needItem.id,
    orgId: org.id,
    donorId: listing.donorId,
    quantity: listing.quantity,
    delivery,
    meetingPlace: parsed.data.meetingPlace || (delivery === 'donor' ? org.address : undefined),
    meetingTime: parsed.data.meetingTime || listing.pickupSlot || undefined,
    timeline: [
      {
        status: 'pending',
        at: now,
        actorRole: 'organisation',
        note: delivery === 'volunteer' ? `Reserved by ${org.name}; waiting for an 18+ volunteer` : `Reserved by ${org.name} for donor drop-off`,
      },
    ],
  });
  await notifyUsers(client, [listing.donorId], { kind: 'reserved', title: `${org.name} reserved your ${listing.title}`, link: `/requests/${requestId}` });
  return { requestId, delivery };
}

export async function acceptDeliveryRequestLambda(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'volunteer');
  const client = await getDataClient();
  // Same rules as Cedar "location-consent-required" and "volunteer-under-review".
  await checkTripClaim(client, caller, event.arguments.locationConsent);
  const profile = unwrap(await client.models.VolunteerProfile.get({ id: caller.sub }), 'Load volunteer profile');
  if (!profile?.adultConfirmed18Plus) throw new Error('Forbidden: 18+ volunteer enrolment is required.');
  if (!canVolunteerAcceptDeliveries(profile as unknown as VolunteerProfile)) {
    throw new Error('Forbidden: your help type must include deliveries.');
  }
  // Same rule as Cedar policy "id-not-checked": a partner home must have seen the volunteer's photo ID.
  const approvals = unwrap(
    await client.models.VolunteerApproval.list({ filter: { userId: { eq: caller.sub }, idChecked: { eq: true } } }),
    'Check ID',
  );
  if (!approvals.some((a) => a.status === 'approved')) {
    throw new Error('Forbidden: a partner home must see your photo ID in person before your first pickup.');
  }
  // Same rule as Cedar "new-volunteer-limit": one pickup at a time until 2 deliveries or 4 confirmed hours.
  const carried = await listAll(
    (t) => client.models.Request.list({ filter: { volunteerId: { eq: caller.sub } }, limit: 500, nextToken: t }),
    'List my pickups',
  );
  const delivered = carried.filter((r) => r.status === 'delivered').length;
  const active = carried.filter((r) => r.status === 'accepted' || r.status === 'picked_up').length;
  if (delivered < 2 && Math.floor(profile.hours ?? 0) < 4 && active >= 1) {
    throw new Error('Forbidden: new volunteers carry one item at a time. Deliver your current pickup first.');
  }
  const requestId = String(event.arguments.requestId ?? '');
  const request = unwrap(await client.models.Request.get({ id: requestId }), 'Load request');
  if (!request) throw new Error('Delivery request not found.');
  const user = unwrap(await client.models.User.get({ id: caller.sub }), 'Load user');

  const timeline = [
    ...parseTimeline(request.timeline),
    { status: 'accepted', at: new Date().toISOString(), actorRole: 'volunteer', note: `Accepted by ${user?.name ?? 'a volunteer'} (18+ verified)` },
  ];
  // Flow 9: deadline + one-shot EventBridge schedule. The claim itself is the conditional write below.
  const minutes = Number(process.env.PICKUP_TIMEOUT_MINUTES) || 180;
  const deadline = new Date(Date.now() + minutes * 60_000).toISOString();
  // Conditional write: throws a 409-style error if anyone else got there first.
  await claimRequestCond(requestId, caller.sub, timeline, deadline);
  const { scheduleName } = await schedulePickupTimeout(requestId, caller.sub).catch(() => ({ scheduleName: undefined }));
  if (scheduleName) await client.models.Request.update({ id: requestId, timeoutScheduleName: scheduleName });
  await startTripLambda(client, requestId, caller.sub);
  const org = unwrap(await client.models.Organisation.get({ id: request.orgId }), 'Load organisation');
  await notifyUsers(client, [request.donorId, org?.ownerId], {
    kind: 'claimed',
    title: `${user?.name ?? 'A volunteer'} will collect the item`,
    link: `/requests/${requestId}`,
  });
  return { requestId, status: 'accepted', pickupDeadline: deadline };
}

export async function listDeliveryFeedLambda(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'volunteer');
  const client = await getDataClient();
  const [user, profile] = await Promise.all([
    client.models.User.get({ id: caller.sub }).then((r) => unwrap(r, 'Load user')),
    client.models.VolunteerProfile.get({ id: caller.sub }).then((r) => unwrap(r, 'Load volunteer profile')),
  ]);
  if (!user || !profile?.adultConfirmed18Plus) throw new Error('Complete 18+ volunteer enrolment first.');
  if (!canVolunteerAcceptDeliveries(profile as unknown as VolunteerProfile)) {
    return { eligibleForDelivery: false, volunteerArea: user.area, freeSlots: profile.freeSlots, items: [] };
  }
  const [requests, listings, needs, needItems, organisations] = await Promise.all([
    listAll((t) => client.models.Request.list({ filter: { status: { eq: 'pending' } }, limit: 500, nextToken: t }), 'List requests'),
    listAll((t) => client.models.Listing.list({ filter: { status: { eq: 'reserved' } }, limit: 500, nextToken: t }), 'List listings'),
    listAll((t) => client.models.Need.list({ limit: 500, nextToken: t }), 'List needs'),
    listAll((t) => client.models.NeedItem.list({ limit: 500, nextToken: t }), 'List need items'),
    listAll((t) => client.models.Organisation.list({ limit: 500, nextToken: t }), 'List organisations'),
  ]);
  const items = buildDeliveryFeed({
    volunteerUser: { id: user.id, area: user.area, lat: user.lat ?? undefined, lng: user.lng ?? undefined },
    volunteerProfile: profile as unknown as VolunteerProfile,
    requests: requests.map((r) => ({ ...r, timeline: parseTimeline(r.timeline) })) as unknown as DonationRequest[],
    listings: listings as unknown as Listing[],
    needs: needs as unknown as Need[],
    needItems: needItems as unknown as NeedItem[],
    organisations: organisations as unknown as Organisation[],
    includeUnmatched: event.arguments.showAll === true,
  });
  const withPhotos = await Promise.all(
    items.map(async (item) => ({ ...item, listing: await publicListing(item.listing as unknown as Parameters<typeof publicListing>[0]) })),
  );
  return { eligibleForDelivery: true, volunteerArea: user.area, freeSlots: profile.freeSlots, items: withPhotos };
}
