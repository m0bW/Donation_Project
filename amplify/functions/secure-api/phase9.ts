/**
 * Flow 9 on AWS: sessions, volunteer approvals, bookings with confirmed hours, certificates,
 * pooled routes (Amazon Location v2) and the EventBridge Scheduler pickup timeout.
 * Same rules as local-server/routes/sessions.ts and local-server/routes/certificatesAndRoutes.ts.
 */
import crypto from 'node:crypto';
import { CreateScheduleCommand, SchedulerClient } from '@aws-sdk/client-scheduler';
import { DEFAULT_PICKUP_TIMEOUT_MINUTES } from '../../../shared/constants';
import { resolveLocalityCoords } from '../../../shared/matching';
import { planPooledRoute, type RouteStopInput } from '../../../shared/routing';
import { confirmBookingSchema, createSessionSchema, reviewVolunteerApprovalSchema } from '../../../shared/schemas';
import { refineRouteWithAmazonLocation } from '../../../shared/server/awsRoutes';
import { bookSessionTx, cancelBookingTx, confirmBookingTx } from '../shared/atomic';
import { type Caller, type ResolverEvent, firstIssue, getDataClient, listAll, requireGroup, unwrap } from '../shared/lambdaUtils';

const scheduler = new SchedulerClient({});

async function approvedOrgOwnedBy(orgId: string, caller: Caller) {
  requireGroup(caller, 'organisation');
  const client = await getDataClient();
  const org = unwrap(await client.models.Organisation.get({ id: orgId }), 'Load organisation');
  if (!org || org.ownerId !== caller.sub) throw new Error('Forbidden: you do not own this organisation.');
  if (org.status !== 'approved') throw new Error(`Forbidden: organisation status is '${org.status}'.`);
  return org;
}

async function requireTimeVolunteer(caller: Caller) {
  requireGroup(caller, 'volunteer');
  const client = await getDataClient();
  const vp = unwrap(await client.models.VolunteerProfile.get({ id: caller.sub }), 'Load volunteer profile');
  if (!vp?.adultConfirmed18Plus) throw new Error('Complete your 18+ volunteer profile first.');
  if (!vp.helpTypes.some((h) => h === 'time' || h === 'both')) {
    throw new Error('Your profile says deliveries only. Add "Time at a home" to join sessions.');
  }
  return vp;
}

export async function createSessionLambda(event: ResolverEvent, caller: Caller) {
  const parsed = createSessionSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid session'));
  const org = await approvedOrgOwnedBy(parsed.data.orgId, caller);
  const client = await getDataClient();
  return unwrap(
    await client.models.Session.create({
      orgId: org.id,
      title: parsed.data.title,
      skills: parsed.data.skills,
      startsAt: new Date(parsed.data.startsAt).toISOString(),
      hours: parsed.data.hours,
      seats: parsed.data.seats,
      seatsBooked: 0,
      description: parsed.data.description || undefined,
    }),
    'Create session',
  );
}

export async function requestVolunteerApprovalLambda(event: ResolverEvent, caller: Caller) {
  await requireTimeVolunteer(caller);
  const client = await getDataClient();
  const orgId = String(event.arguments.orgId);
  const org = unwrap(await client.models.Organisation.get({ id: orgId }), 'Load organisation');
  if (!org || org.status !== 'approved') throw new Error('Organisation not found.');
  const id = `${orgId}#${caller.sub}`;
  const existing = unwrap(await client.models.VolunteerApproval.get({ id }), 'Load approval');
  if (existing) return existing;
  return unwrap(
    await client.models.VolunteerApproval.create({ id, owner: caller.ownerValue, orgId, userId: caller.sub, status: 'pending' }),
    'Create approval',
  );
}

export async function reviewVolunteerApprovalLambda(event: ResolverEvent, caller: Caller) {
  const parsed = reviewVolunteerApprovalSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error('Choose approve or reject.');
  const client = await getDataClient();
  const approval = unwrap(await client.models.VolunteerApproval.get({ id: String(event.arguments.id) }), 'Load approval');
  if (!approval) throw new Error('Approval request not found.');
  await approvedOrgOwnedBy(approval.orgId, caller);
  const approving = parsed.data.status === 'approved';
  // Same rule as Cedar policy "volunteer-id-not-seen": approving vouches for the person.
  if (approving && parsed.data.idSeen !== true) {
    throw new Error('Forbidden: confirm you saw their original photo ID in person before approving.');
  }
  return unwrap(
    await client.models.VolunteerApproval.update({
      id: approval.id,
      status: parsed.data.status,
      reviewedAt: new Date().toISOString(),
      idChecked: approving,
      idCheckedBy: approving ? caller.sub : null,
    }),
    'Review approval',
  );
}

export async function bookSessionLambda(event: ResolverEvent, caller: Caller) {
  await requireTimeVolunteer(caller);
  const client = await getDataClient();
  const session = unwrap(await client.models.Session.get({ id: String(event.arguments.sessionId) }), 'Load session');
  if (!session) throw new Error('Session not found.');
  if (new Date(session.startsAt).getTime() <= Date.now()) throw new Error('This session has already started.');
  const approval = unwrap(await client.models.VolunteerApproval.get({ id: `${session.orgId}#${caller.sub}` }), 'Load approval');
  if (approval?.status !== 'approved') throw new Error('Forbidden: this home must approve you before you can book.');
  const bookingId = await bookSessionTx({ sessionId: session.id, orgId: session.orgId, userId: caller.sub, ownerValue: caller.ownerValue });
  return { bookingId };
}

export async function cancelBookingLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const booking = unwrap(await client.models.Booking.get({ id: String(event.arguments.bookingId) }), 'Load booking');
  if (!booking || booking.userId !== caller.sub) throw new Error('Booking not found.');
  const session = unwrap(await client.models.Session.get({ id: booking.sessionId }), 'Load session');
  if (session && new Date(session.startsAt).getTime() <= Date.now()) throw new Error('The session has already started.');
  await cancelBookingTx(booking.id, booking.sessionId, caller.sub);
  return { bookingId: booking.id, status: 'cancelled' };
}

export async function confirmBookingLambda(event: ResolverEvent, caller: Caller) {
  const parsed = confirmBookingSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error('Invalid confirmation.');
  const client = await getDataClient();
  const booking = unwrap(await client.models.Booking.get({ id: String(event.arguments.bookingId) }), 'Load booking');
  if (!booking) throw new Error('Booking not found.');
  await approvedOrgOwnedBy(booking.orgId, caller);
  const session = unwrap(await client.models.Session.get({ id: booking.sessionId }), 'Load session');
  if (!session) throw new Error('Session not found.');
  if (new Date(session.startsAt).getTime() > Date.now()) throw new Error('Confirm attendance after the session starts.');
  const hours = parsed.data.attended ? Math.min(parsed.data.hours ?? session.hours, session.hours) : 0;
  await confirmBookingTx(booking.id, booking.userId, parsed.data.attended, hours);
  return { bookingId: booking.id, status: parsed.data.attended ? 'attended' : 'cancelled', hoursConfirmed: hours };
}

export async function listSessionsLambda(event: ResolverEvent, caller: Caller | null) {
  const client = await getDataClient();
  const [sessions, orgs] = await Promise.all([
    listAll((t) => client.models.Session.list({ limit: 500, nextToken: t }), 'List sessions'),
    listAll((t) => client.models.Organisation.list({ limit: 500, nextToken: t }), 'List organisations'),
  ]);
  const mine = event.arguments.scope === 'mine' && caller;
  const myOrgIds = new Set(orgs.filter((o) => caller && o.ownerId === caller.sub).map((o) => o.id));
  const approved = new Set(orgs.filter((o) => o.status === 'approved').map((o) => o.id));
  // The viewer's own bookings and approvals, so each session shows "Booked" / "Waiting for approval".
  const [myBookings, myApprovals] = caller
    ? await Promise.all([
        listAll((t) => client.models.Booking.list({ filter: { userId: { eq: caller.sub } }, limit: 500, nextToken: t }), 'List my bookings'),
        listAll((t) => client.models.VolunteerApproval.list({ filter: { userId: { eq: caller.sub } }, limit: 500, nextToken: t }), 'List my approvals'),
      ])
    : [[], []];
  // Same view as the local server (presentSession in local-server/routes/sessions.ts).
  return sessions
    .filter((s) => (mine ? myOrgIds.has(s.orgId) : approved.has(s.orgId) && new Date(s.startsAt).getTime() > Date.now() - 6 * 3600_000))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map((s) => {
      const org = orgs.find((o) => o.id === s.orgId);
      return {
        ...s,
        orgName: org?.name ?? 'Organisation',
        orgArea: org?.area ?? 'Hyderabad',
        seatsLeft: Math.max(0, s.seats - s.seatsBooked),
        started: new Date(s.startsAt).getTime() <= Date.now(),
        myBooking: myBookings.find((b) => b.sessionId === s.id && b.status !== 'cancelled') ?? null,
        myApprovalStatus: myApprovals.find((a) => a.orgId === s.orgId)?.status ?? null,
      };
    });
}

export async function issueCertificateLambda(caller: Caller) {
  requireGroup(caller, 'volunteer');
  const client = await getDataClient();
  const [vp, user] = await Promise.all([
    client.models.VolunteerProfile.get({ id: caller.sub }).then((r) => unwrap(r, 'Load volunteer profile')),
    client.models.User.get({ id: caller.sub }).then((r) => unwrap(r, 'Load user')),
  ]);
  if (!vp || vp.hours <= 0 || !user) throw new Error('Certificates are issued once a home has confirmed some of your hours.');
  const id = crypto.randomBytes(8).toString('base64url').replace(/[-_]/g, '').slice(0, 10).toUpperCase().padEnd(10, 'X');
  return unwrap(
    await client.models.Certificate.create({
      id,
      owner: caller.ownerValue,
      userId: caller.sub,
      volunteerName: user.name,
      hours: vp.hours,
      issuedAt: new Date().toISOString(),
    }),
    'Issue certificate',
  );
}

export async function getPooledRouteLambda(caller: Caller) {
  requireGroup(caller, 'volunteer');
  const client = await getDataClient();
  const [user, requests] = await Promise.all([
    client.models.User.get({ id: caller.sub }).then((r) => unwrap(r, 'Load user')),
    listAll((t) => client.models.Request.list({ filter: { volunteerId: { eq: caller.sub } }, limit: 500, nextToken: t }), 'List requests'),
  ]);
  const active = requests.filter((r) => r.delivery === 'volunteer' && (r.status === 'accepted' || r.status === 'picked_up'));
  const stops: RouteStopInput[] = [];
  for (const r of active) {
    const [listing, priv, org] = await Promise.all([
      client.models.Listing.get({ id: r.listingId }).then((x) => unwrap(x, 'Load listing')),
      client.models.ListingPrivate.get({ id: r.listingId }).then((x) => unwrap(x, 'Load pickup point')),
      client.models.Organisation.get({ id: r.orgId }).then((x) => unwrap(x, 'Load organisation')),
    ]);
    if (!listing || !org) continue;
    if (r.status === 'accepted') {
      const p = resolveLocalityCoords(listing.area, priv?.lat ?? undefined, priv?.lng ?? undefined);
      stops.push({ requestId: r.id, kind: 'pickup', label: `Collect ${listing.title}`, area: listing.area, ...p });
    }
    stops.push({ requestId: r.id, kind: 'dropoff', label: `Deliver to ${org.name}`, area: org.area, lat: org.lat, lng: org.lng });
  }
  const start = resolveLocalityCoords(user?.area ?? 'Madhapur', user?.lat ?? undefined, user?.lng ?? undefined);
  let route = planPooledRoute(start, stops);
  if (route.stops.length > 1) {
    try {
      route = await refineRouteWithAmazonLocation(route, start);
    } catch {
      // Keep the straight-line estimate.
    }
  }
  return { requestCount: active.length, pooled: active.length >= 2, start, route };
}

/**
 * Called right after a successful claim: one-shot EventBridge schedule that invokes the
 * pickup-timeout Lambda at the deadline. ActionAfterCompletion=DELETE cleans it up.
 */
export async function schedulePickupTimeout(requestId: string, volunteerId: string): Promise<{ deadline: string; scheduleName?: string }> {
  const minutes = Number(process.env.PICKUP_TIMEOUT_MINUTES) || DEFAULT_PICKUP_TIMEOUT_MINUTES;
  const deadline = new Date(Date.now() + minutes * 60_000);
  const targetArn = process.env.PICKUP_TIMEOUT_FUNCTION_ARN;
  const roleArn = process.env.SCHEDULER_ROLE_ARN;
  if (!targetArn || !roleArn) return { deadline: deadline.toISOString() };
  const scheduleName = `pickup-${requestId.slice(0, 40)}-${Date.now()}`.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 64);
  await scheduler.send(
    new CreateScheduleCommand({
      Name: scheduleName,
      ScheduleExpression: `at(${deadline.toISOString().slice(0, 19)})`,
      ScheduleExpressionTimezone: 'UTC',
      FlexibleTimeWindow: { Mode: 'OFF' },
      ActionAfterCompletion: 'DELETE',
      Target: { Arn: targetArn, RoleArn: roleArn, Input: JSON.stringify({ requestId, volunteerId }) },
    }),
  );
  return { deadline: deadline.toISOString(), scheduleName };
}

/** Volunteers see their own approval requests; organisation owners see requests to their home. */
export async function listVolunteerApprovalsLambda(caller: Caller) {
  const client = await getDataClient();
  const [approvals, orgs] = await Promise.all([
    listAll((t) => client.models.VolunteerApproval.list({ limit: 500, nextToken: t }), 'List approvals'),
    listAll((t) => client.models.Organisation.list({ filter: { ownerId: { eq: caller.sub } }, limit: 500, nextToken: t }), 'List organisations'),
  ]);
  const mine = new Set(orgs.map((o) => o.id));
  const visible = approvals.filter((a) => a.userId === caller.sub || mine.has(a.orgId));
  // Names, skills and hours so a home can decide (same view as the local server).
  return Promise.all(
    visible.map(async (a) => {
      const [vol, vp, org] = await Promise.all([
        client.models.User.get({ id: a.userId }).then((r) => unwrap(r, 'Load volunteer')),
        client.models.VolunteerProfile.get({ id: a.userId }).then((r) => unwrap(r, 'Load volunteer profile')),
        client.models.Organisation.get({ id: a.orgId }).then((r) => unwrap(r, 'Load organisation')),
      ]);
      return {
        ...a,
        orgName: org?.name,
        volunteerName: vol?.name,
        volunteerArea: vol?.area,
        volunteerSkills: vp?.skills ?? [],
        volunteerHours: vp?.hours ?? 0,
      };
    }),
  );
}

/** Bookings for one session, visible only to the home running it. */
export async function listSessionBookingsLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const session = unwrap(await client.models.Session.get({ id: String(event.arguments.sessionId) }), 'Load session');
  if (!session) throw new Error('Session not found.');
  const org = unwrap(await client.models.Organisation.get({ id: session.orgId }), 'Load organisation');
  if (!org || org.ownerId !== caller.sub) throw new Error('Forbidden: only the home running this session can see its bookings.');
  const bookings = await listAll((t) => client.models.Booking.list({ filter: { sessionId: { eq: session.id } }, limit: 500, nextToken: t }), 'List bookings');
  return Promise.all(
    bookings.map(async (b) => ({
      ...b,
      volunteerName: unwrap(await client.models.User.get({ id: b.userId }), 'Load volunteer')?.name ?? 'Volunteer',
    })),
  );
}
