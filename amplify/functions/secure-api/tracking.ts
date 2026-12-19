/**
 * Live delivery tracking resolvers (Path B). Same behaviour as local-server/tracking.ts and
 * local-server/routes/trips.ts; see docs/LIVE_TRACKING_PLAN.md.
 */
import { DeleteObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  TRACKING,
  distanceM,
  estimateEtaMinutes,
  formatKm,
  handoffCheck,
  isImpossibleJump,
  isTripActive,
  isValidPoint,
  makeFlag,
  nextTarget,
  openFlags,
  phaseAfterPoint,
  recordPoint,
  resolveSignalLost,
} from '../../../shared/geo';
import { checkImageUpload } from '../../../shared/safety';
import { geocodeSchema, locationBatchSchema, pinSchema, resolveTripFlagSchema } from '../../../shared/schemas';
import { awsEtaMinutes, awsGeocode } from '../../../shared/server/awsTracking';
import { moderateImageWithRekognition } from '../../../shared/server/awsAi';
import type { GeoPin, HandoffRecord, TimelineEvent, Trip, TripFlag, TripPoint } from '../../../shared/types';
import { type Caller, type DataClient, type ResolverEvent, firstIssue, getDataClient, jsonArg, listAll, unwrap } from '../shared/lambdaUtils';
import {
  HANDOFF_PHOTO_KEY,
  closeTrip,
  deleteStopGeofences,
  newTrip,
  parseJson,
  parseTimeline,
  putStopGeofences,
  recordInTracker,
  targetsFor,
  trailFromTracker,
  viewFor,
} from '../shared/trips';
import { notifyUsers } from './usability';

const s3 = new S3Client({});

/** The fields of a Request row this module reads (kept narrow: the generated type is very deep). */
interface RequestRow {
  id: string;
  donorId: string;
  orgId: string;
  listingId: string;
  volunteerId?: string | null;
  status?: string | null;
  timeline?: unknown;
  trip?: unknown;
  pastTrips?: unknown;
}

async function loadPin(client: DataClient, id: string): Promise<GeoPin | undefined> {
  const row = unwrap(await client.models.PlacePin.get({ id }), 'Load pin');
  return row ? { lat: row.lat, lng: row.lng, source: (row.source ?? 'manual') as GeoPin['source'], confirmedAt: row.confirmedAt } : undefined;
}

/** Everything needed to work out the stops and who is who on one delivery. */
async function loadContext(client: DataClient, requestId: string) {
  const request = unwrap(await client.models.Request.get({ id: requestId }), 'Load request') as RequestRow | null;
  if (!request) throw new Error('Request not found.');
  const [org, listing, donorPin] = await Promise.all([
    client.models.Organisation.get({ id: request.orgId }).then((r) => unwrap(r, 'Load organisation')),
    client.models.Listing.get({ id: request.listingId }).then((r) => unwrap(r, 'Load listing')),
    loadPin(client, `user:${request.donorId}`),
  ]);
  const orgPin = org ? await loadPin(client, `org:${org.id}`) : undefined;
  const targets = targetsFor({
    donorPin,
    listingLat: (listing as { lat?: number | null } | null)?.lat,
    listingLng: (listing as { lng?: number | null } | null)?.lng,
    orgPin,
    orgLat: org?.lat,
    orgLng: org?.lng,
  });
  const trip = parseJson<Trip>(request.trip);
  return { request, org, listing, trip, targets, homeOwnerId: org?.ownerId };
}

async function saveTrip(client: DataClient, request: RequestRow, trip: Trip, timeline?: TimelineEvent[]) {
  unwrap(
    await client.models.Request.update({
      id: request.id,
      trip: JSON.stringify(trip),
      ...(timeline ? { timeline: JSON.stringify(timeline) } : {}),
    }),
    'Save trip',
  );
  // Tell subscribers something changed; they re-read getTrip with their own permissions.
  await client.mutations.publishTripSignal({ requestId: request.id, phase: trip.phase, at: new Date().toISOString() }).catch(() => undefined);
}

function timelineOf(request: RequestRow): TimelineEvent[] {
  return parseTimeline(request.timeline);
}

/** Called from acceptDeliveryRequest: consent is required and three open warnings pause claims. */
export async function checkTripClaim(client: DataClient, caller: Caller, consent: unknown) {
  if (consent !== true) throw new Error('Forbidden: agree to share your live location for this delivery before you claim it.');
  const mine = await listAll((t) => client.models.Request.list({ filter: { volunteerId: { eq: caller.sub } }, limit: 500, nextToken: t }), 'requests');
  const open = mine
    .flatMap((r) => [...(parseJson<Trip[]>(r.pastTrips) ?? []), ...(parseJson<Trip>(r.trip) ? [parseJson<Trip>(r.trip)!] : [])])
    .filter((t) => t.volunteerId === caller.sub)
    .reduce((n, t) => n + t.flags.filter((f) => !f.resolvedAt).length, 0);
  if (open >= 3) throw new Error('Forbidden: three warnings from your recent trips are waiting for an admin to look at them.');
}

/** Called right after a successful claim. */
export async function startTripLambda(client: DataClient, requestId: string, volunteerId: string) {
  const ctx = await loadContext(client, requestId);
  const pastTrips = [...(parseJson<Trip[]>(ctx.request.pastTrips) ?? []), ...(ctx.trip ? [ctx.trip] : [])];
  const trip = newTrip(volunteerId);
  await client.models.Request.update({ id: requestId, pastTrips: JSON.stringify(pastTrips) });
  const timeline = [...timelineOf(ctx.request), { status: 'trip_started', at: trip.startedAt, actorRole: 'volunteer', note: 'Volunteer agreed to share live location until delivery.' }];
  await saveTrip(client, ctx.request, trip, timeline);
  await putStopGeofences(requestId, ctx.targets);
}

/** Called from cancel / release / timeout. */
export async function endTripLambda(client: DataClient, requestId: string) {
  const ctx = await loadContext(client, requestId).catch(() => null);
  if (!ctx?.trip || !isTripActive(ctx.trip)) return;
  await saveTrip(client, ctx.request, closeTrip(ctx.trip, 'ended'));
  await deleteStopGeofences(requestId);
}

async function announce(client: DataClient, request: RequestRow, homeOwnerId: string | undefined | null, flag: TripFlag) {
  const admins = await listAll((t) => client.models.User.list({ limit: 500, nextToken: t }), 'users').then((us) =>
    us.filter((u) => u.roles?.includes('admin')).map((u) => u.id),
  );
  const home = flag.kind === 'signal_lost' || flag.kind === 'stopped' ? [homeOwnerId] : [];
  const alert = { kind: 'trip_alert' as const, title: `Trip warning: ${flag.kind.replace('_', ' ')}`, body: flag.detail };
  await notifyUsers(client, home, { ...alert, link: `/requests/${request.id}` });
  await notifyUsers(client, admins, { ...alert, link: '/admin?tab=live' });
}

export async function updateTripLocationLambda(event: ResolverEvent, caller: Caller) {
  const parsed = locationBatchSchema.safeParse({ points: jsonArg(event.arguments.points) });
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid location.'));
  const client = await getDataClient();
  const ctx = await loadContext(client, String(event.arguments.requestId));
  const { request, targets } = ctx;
  const trip = ctx.trip;
  if (!trip || trip.volunteerId !== caller.sub || !isTripActive(trip) || (request.status !== 'accepted' && request.status !== 'picked_up')) {
    throw new Error('Forbidden: only the volunteer carrying this item can share its location, and only until it is delivered.');
  }
  const now = new Date();
  const startPhase = trip.phase;
  const timeline = timelineOf(request);
  const kept: TripPoint[] = [];
  let rejected = 0;
  for (const raw of [...parsed.data.points].sort((a, b) => a.at.localeCompare(b.at))) {
    const point: TripPoint = { lat: raw.lat, lng: raw.lng, accuracy: raw.accuracy, at: new Date(Math.min(Date.parse(raw.at), now.getTime())).toISOString() };
    if (!isValidPoint(point) || (trip.lastPoint && point.at <= trip.lastPoint.at)) {
      rejected += 1;
      continue;
    }
    if (trip.lastPoint && isImpossibleJump(trip.lastPoint, point)) {
      rejected += 1;
      if (!openFlags(trip, 'impossible_jump').length) {
        const flag = makeFlag('impossible_jump', `Jumped ${formatKm(distanceM(trip.lastPoint, point))}. The point was ignored.`, now.toISOString());
        trip.flags.push(flag);
        await announce(client, request, ctx.homeOwnerId, flag);
      }
      continue;
    }
    kept.push(point);
    recordPoint(trip, point, targets.drop);
    if (resolveSignalLost(trip, point.at)) timeline.push({ status: 'location', at: point.at, actorRole: 'system', note: 'Live location is back.' });
    if (point.accuracy === undefined || point.accuracy <= TRACKING.maxAccuracyM) {
      const next = phaseAfterPoint(trip.phase, point, targets.pickup, targets.drop);
      if (next !== trip.phase) {
        trip.phase = next;
        timeline.push({ status: next, at: point.at, actorRole: 'system' });
      }
    }
  }
  if (kept.length && trip.lastPoint) {
    const target = nextTarget(trip.phase, targets.pickup, targets.drop);
    const stale = !trip.etaAt || now.getTime() - Date.parse(trip.etaAt) > 120_000;
    if (target && (stale || trip.phase !== startPhase)) {
      const minutes = await awsEtaMinutes(trip.lastPoint, target).catch(() => null);
      trip.etaSource = minutes ? 'amazon-location' : 'estimate';
      trip.etaMinutes = minutes ?? estimateEtaMinutes(trip.lastPoint, target);
      trip.etaAt = now.toISOString();
    }
    await recordInTracker(request.id, kept);
  }
  await saveTrip(client, request, trip, timeline);
  if (trip.phase !== startPhase && trip.phase === 'at_pickup') {
    await notifyUsers(client, [request.donorId], { kind: 'trip_update', title: 'Your volunteer has arrived', body: 'Have your pickup code ready.', link: `/requests/${request.id}` });
  }
  if (trip.phase !== startPhase && trip.phase === 'arriving') {
    await notifyUsers(client, [ctx.homeOwnerId], { kind: 'trip_update', title: 'The volunteer is nearly there', body: 'Have your delivery code ready.', link: `/requests/${request.id}` });
  }
  return {
    accepted: kept.length,
    rejected,
    phase: trip.phase,
    trip: await viewFor(trip, { ...request, homeOwnerId: ctx.homeOwnerId, status: request.status ?? '' }, { id: caller.sub, isAdmin: false }, targets),
  };
}

export async function getTripLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const ctx = await loadContext(client, String(event.arguments.requestId));
  const view = await viewFor(ctx.trip, { ...ctx.request, homeOwnerId: ctx.homeOwnerId, status: ctx.request.status ?? '' }, { id: caller.sub, isAdmin: caller.groups.includes('admin') }, ctx.targets);
  if (!view) throw new Error('Forbidden: only people on this delivery can follow it.');
  return { trip: view };
}

export async function getTripTrailLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const ctx = await loadContext(client, String(event.arguments.requestId));
  if (!ctx.trip) throw new Error('No trip for this delivery.');
  if (!caller.groups.includes('admin') && ctx.trip.volunteerId !== caller.sub) throw new Error('Forbidden: only admins and the volunteer can replay a route.');
  return { points: await trailFromTracker(ctx.request.id, ctx.trip.startedAt) };
}

/**
 * The volunteer uploads the photo to S3 under handoffs/{identityId}/ (storage rule), then calls this.
 * Rekognition must pass it (no faces, no IDs), or it is deleted. Fails closed.
 */
export async function attachHandoffPhotoLambda(event: ResolverEvent, caller: Caller) {
  const stage = String(event.arguments.stage);
  const photoKey = String(event.arguments.photoKey);
  if (stage !== 'pickup' && stage !== 'delivery') throw new Error('Stage must be pickup or delivery.');
  if (!HANDOFF_PHOTO_KEY.test(photoKey)) throw new Error('The photo must be uploaded under handoffs/.');
  const client = await getDataClient();
  const ctx = await loadContext(client, String(event.arguments.requestId));
  const trip = ctx.trip ?? (ctx.request.volunteerId === caller.sub ? newTrip(caller.sub) : undefined);
  if (!trip || trip.volunteerId !== caller.sub) throw new Error('Forbidden: only the volunteer carrying this item takes the handoff photos.');
  if (ctx.request.status !== (stage === 'pickup' ? 'accepted' : 'picked_up')) throw new Error(stage === 'pickup' ? 'The pickup is already confirmed.' : 'Confirm the pickup first.');

  const Bucket = process.env.MEDIA_BUCKET_NAME!;
  const obj = await s3.send(new GetObjectCommand({ Bucket, Key: photoKey }));
  const bytes = await obj.Body!.transformToByteArray();
  const check = checkImageUpload(bytes, obj.ContentType ?? '');
  const decision = check.ok ? await moderateImageWithRekognition(bytes) : null;
  if (!check.ok || !decision?.allowed) {
    await s3.send(new DeleteObjectCommand({ Bucket, Key: photoKey }));
    return { ok: false, blocked: true, reasons: decision?.reasons ?? [{ code: 'invalid_image', message: check.error }] };
  }
  const old = trip[stage]?.photoKey;
  if (old && old !== photoKey) await s3.send(new DeleteObjectCommand({ Bucket, Key: old })).catch(() => undefined);
  trip[stage] = { ...(trip[stage] ?? {}), photoKey, photoAt: new Date().toISOString() };
  await saveTrip(client, ctx.request, trip);
  return { ok: true, stage };
}

/** Used by verifyPickupCode / verifyDeliveryCode before the code is checked. */
export async function requireHandoffPhoto(client: DataClient, requestId: string, stage: 'pickup' | 'delivery') {
  const ctx = await loadContext(client, requestId);
  if (!ctx.trip?.[stage]?.photoKey) throw new Error('Forbidden: take a photo of the item first. It proves the handoff happened.');
}

/** After a correct code: record where it was entered and move the trip on. Returns the timeline note. */
export async function recordHandoffLambda(
  client: DataClient,
  requestId: string,
  stage: 'pickup' | 'delivery',
  position: { lat: number; lng: number; accuracy?: number } | undefined,
): Promise<string> {
  const ctx = await loadContext(client, requestId);
  const trip = ctx.trip;
  if (!trip) return '';
  const target = stage === 'pickup' ? ctx.targets.pickup : ctx.targets.drop;
  const check = handoffCheck(position, target);
  const now = new Date();
  const record: HandoffRecord = { ...(trip[stage] ?? {}), ...check, at: now.toISOString() };
  trip[stage] = record;
  if (position && (!trip.lastPoint || now.toISOString() > trip.lastPoint.at)) recordPoint(trip, { ...position, at: now.toISOString() }, ctx.targets.drop);
  if (check.verified === false) {
    const flag = makeFlag('handoff_far', `${stage === 'pickup' ? 'Pickup' : 'Delivery'} code entered ${formatKm(check.distanceM!)} from the confirmed spot.`, now.toISOString());
    trip.flags.push(flag);
    await announce(client, ctx.request, ctx.homeOwnerId, flag);
  }
  let next = trip;
  if (stage === 'pickup') {
    trip.phase = 'to_home';
    trip.stillSince = trip.lastPoint;
    trip.closestToHomeM = trip.lastPoint ? Math.round(distanceM(trip.lastPoint, ctx.targets.drop)) : undefined;
    trip.closestToHomeAt = trip.lastPoint?.at;
    if (trip.lastPoint) {
      trip.etaMinutes = estimateEtaMinutes(trip.lastPoint, ctx.targets.drop);
      trip.etaSource = 'estimate';
      trip.etaAt = now.toISOString();
    }
  } else {
    next = closeTrip(trip, 'delivered', now);
    await deleteStopGeofences(requestId);
  }
  await saveTrip(client, ctx.request, next);
  if (check.verified === true) return ` Location verified (${formatKm(check.distanceM!)} from the spot). Photo of the item taken.`;
  if (check.verified === false) return ` Entered ${formatKm(check.distanceM!)} from the spot: flagged for review. Photo of the item taken.`;
  return ' Photo of the item taken.';
}

export async function listLiveTripsLambda() {
  const client = await getDataClient();
  const all = await listAll((t) => client.models.Request.list({ limit: 500, nextToken: t }), 'requests');
  const rows = all.filter((r) => {
    const trip = parseJson<Trip>(r.trip);
    return trip && (isTripActive(trip) || openFlags(trip).length);
  });
  return Promise.all(
    rows.map(async (r) => {
      const ctx = await loadContext(client, r.id);
      const [volunteer, donor] = await Promise.all([
        client.models.User.get({ id: ctx.trip!.volunteerId }).then((x) => unwrap(x, 'Load volunteer')),
        client.models.User.get({ id: r.donorId }).then((x) => unwrap(x, 'Load donor')),
      ]);
      return {
        requestId: r.id,
        status: r.status,
        itemTitle: ctx.listing?.title ?? 'Item',
        volunteerName: volunteer?.name ?? 'Volunteer',
        donorName: donor?.name ?? 'Donor',
        orgName: ctx.org?.name ?? 'Home',
        trip: await viewFor(ctx.trip, { ...r, homeOwnerId: ctx.homeOwnerId, status: r.status ?? '' }, { id: 'admin', isAdmin: true }, ctx.targets),
      };
    }),
  );
}

export async function resolveTripFlagLambda(event: ResolverEvent, caller: Caller) {
  const parsed = resolveTripFlagSchema.safeParse({ resolution: event.arguments.resolution });
  if (!parsed.success) throw new Error('Say briefly what you found.');
  const client = await getDataClient();
  const ctx = await loadContext(client, String(event.arguments.requestId));
  const flagId = String(event.arguments.flagId);
  const at = new Date().toISOString();
  const resolve = (t: Trip): Trip => ({
    ...t,
    flags: t.flags.map((f) => (f.id === flagId && !f.resolvedAt ? { ...f, resolvedAt: at, resolvedBy: caller.sub, resolution: parsed.data.resolution } : f)),
  });
  const past = (parseJson<Trip[]>(ctx.request.pastTrips) ?? []).map(resolve);
  await client.models.Request.update({ id: ctx.request.id, pastTrips: JSON.stringify(past) });
  if (ctx.trip) await saveTrip(client, ctx.request, resolve(ctx.trip));
  return { ok: true, flagId };
}

export async function setMyPinLambda(event: ResolverEvent, caller: Caller) {
  const parsed = pinSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error('Drop the pin on the map first.');
  return savePin(`user:${caller.sub}`, parsed.data);
}

export async function setOrganisationPinLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const org = unwrap(await client.models.Organisation.get({ id: String(event.arguments.orgId) }), 'Load organisation');
  if (!org || org.ownerId !== caller.sub) throw new Error('Forbidden: only the home’s own staff can set its drop-off spot.');
  const parsed = pinSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error('Drop the pin on the map first.');
  return savePin(`org:${org.id}`, parsed.data);
}

async function savePin(id: string, pin: { lat: number; lng: number; source: 'geocode' | 'manual' }) {
  const client = await getDataClient();
  const row = { id, lat: pin.lat, lng: pin.lng, source: pin.source, confirmedAt: new Date().toISOString() };
  const existing = unwrap(await client.models.PlacePin.get({ id }), 'Load pin');
  unwrap(existing ? await client.models.PlacePin.update(row) : await client.models.PlacePin.create(row), 'Save pin');
  return { pin: { lat: row.lat, lng: row.lng, source: row.source, confirmedAt: row.confirmedAt } };
}

export async function geocodeAddressLambda(event: ResolverEvent) {
  const parsed = geocodeSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error('Type the address first.');
  const found = await awsGeocode(parsed.data.address).catch(() => null);
  return found ? { ...found, precise: true } : { lat: 17.385, lng: 78.4867, precise: false };
}

/** Trip fields never leave the Lambda raw: callers get the filtered view from getTrip. */
export function withoutTrip<T extends { trip?: unknown; pastTrips?: unknown }>(row: T): Omit<T, 'trip' | 'pastTrips'> {
  const { trip: _t, pastTrips: _p, ...rest } = row;
  return rest;
}
