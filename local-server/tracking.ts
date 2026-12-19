/**
 * Live delivery tracking for the local server: trips start when a volunteer claims a pickup, take in the
 * phone's positions, move through phases, raise accountability flags and end at delivery or cancellation.
 * The rules themselves live in shared/geo.ts; who sees what is decided by Cedar (shared/server/policy.ts).
 */
import {
  type LatLng,
  TRACKING,
  type TripTarget,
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
  watchdog,
} from '../shared/geo';
import { can } from '../shared/server/policy';
import type { TripTracker } from '../shared/server/awsTracking';
import type {
  HandoffRecord,
  LocationPoint,
  Request as DonationRequest,
  Trip,
  TripFlag,
  TripPhase,
  TripPoint,
  TripView,
  User,
} from '../shared/types';
import { notify } from './notifications';
import { emitRequestEventPerViewer } from './requestEvents';
import { signMediaUrl } from './routes/listings';
import type { DatabaseState, LocalStore } from './store';

export interface TrackingOptions {
  /** Road ETA in minutes (Amazon Location Routes when LOCAL_USE_AWS_ROUTES=true). */
  etaProvider?: (from: LatLng, to: LatLng) => Promise<number | null>;
  /** Amazon Location tracker (LOCAL_USE_AWS_TRACKING=true). Local points are always kept too. */
  tracker?: TripTracker;
  /** Address to pin suggestion (Amazon Location Places when LOCAL_USE_AWS_TRACKING=true). */
  geocoder?: (address: string) => Promise<LatLng | null>;
  /** Shortest gap between two location uploads from one phone (tests set 0). */
  locationGapMs?: number;
}

/** Where the volunteer collects from and delivers to: confirmed pins when there are any. */
export function tripTargets(state: DatabaseState, request: DonationRequest): { pickup: TripTarget; drop: TripTarget } {
  const donor = state.users.find((u) => u.id === request.donorId);
  const listing = state.listings.find((l) => l.id === request.listingId);
  const org = state.organisations.find((o) => o.id === request.orgId);
  const fallback = { lat: 17.385, lng: 78.4867 };
  const pickup: TripTarget = donor?.pin
    ? { lat: donor.pin.lat, lng: donor.pin.lng, confirmed: true }
    : { lat: listing?.lat ?? donor?.lat ?? fallback.lat, lng: listing?.lng ?? donor?.lng ?? fallback.lng, confirmed: false };
  const drop: TripTarget = org?.pin
    ? { lat: org.pin.lat, lng: org.pin.lng, confirmed: true }
    : { lat: org?.lat ?? fallback.lat, lng: org?.lng ?? fallback.lng, confirmed: false };
  return { pickup, drop };
}

export function startTrip(request: DonationRequest, volunteerId: string, now = new Date()): Trip {
  const at = now.toISOString();
  if (request.trip) request.pastTrips = [...(request.pastTrips ?? []), request.trip];
  request.trip = { volunteerId, phase: 'to_pickup', consentAt: at, startedAt: at, distanceTravelledKm: 0, flags: [] };
  return request.trip;
}

/** Close a trip. Live sharing stops; the summary and flags stay. */
export function endTrip(store: LocalStore, request: DonationRequest, phase: 'delivered' | 'ended', now = new Date()) {
  if (!request.trip || !isTripActive(request.trip)) return;
  request.trip.phase = phase;
  request.trip.endedAt = now.toISOString();
  request.trip.etaMinutes = undefined;
  request.trip.etaAt = undefined;
  // A delivered or cancelled trip can't lose its signal any more.
  const signal = openFlags(request.trip, 'signal_lost')[0];
  if (signal && !signal.escalated) {
    signal.resolvedAt = request.trip.endedAt;
    signal.resolvedBy = 'system';
    signal.resolution = 'Trip ended.';
  }
  broadcastTrip(store, request);
}

const PHASES_BEFORE_PICKUP: TripPhase[] = ['to_pickup', 'at_pickup'];

/** The part of a trip this viewer may see. Undefined when they may see none of it. */
export function viewTrip(state: DatabaseState, request: DonationRequest, viewer: User): TripView | undefined {
  const trip = request.trip;
  if (!trip || !can(state, viewer, 'ViewTrip', request)) return undefined;
  const isAdmin = viewer.roles.includes('admin');
  const isDonor = viewer.id === request.donorId;
  const isVolunteer = viewer.id === request.volunteerId;
  const canSeePosition = can(state, viewer, 'ViewLivePosition', request);
  const { pickup, drop } = tripTargets(state, request);
  // The pickup spot is the donor's home: only the donor, the volunteer carrying the item and admins see it.
  const seesPickupSpot = isDonor || isVolunteer || isAdmin;
  const photo = (h?: HandoffRecord) => (h ? { ...h, photoKey: undefined, photoUrl: h.photoKey ? signMediaUrl(h.photoKey) : undefined } : undefined);
  return {
    phase: trip.phase,
    startedAt: trip.startedAt,
    endedAt: trip.endedAt,
    etaMinutes: trip.etaMinutes,
    etaAt: trip.etaAt,
    etaSource: trip.etaSource,
    distanceTravelledKm: trip.distanceTravelledKm,
    position: canSeePosition && isTripActive(trip) ? trip.lastPoint : undefined,
    lastSeenAt: trip.lastPoint?.at,
    pickupTarget: seesPickupSpot ? pickup : undefined,
    dropTarget: drop,
    pickup: photo(trip.pickup),
    delivery: photo(trip.delivery),
    // Warnings are for the volunteer, the home and admins; donors only see progress.
    flags: isDonor && !isAdmin ? undefined : trip.flags,
    canSeePosition: canSeePosition && isTripActive(trip),
  };
}

/** Push each subscriber their own view of the trip over the live stream. */
export function broadcastTrip(store: LocalStore, request: DonationRequest) {
  const state = store.getState();
  emitRequestEventPerViewer(request.id, 'trip', (userId) => {
    const viewer = state.users.find((u) => u.id === userId);
    const view = viewer ? viewTrip(state, request, viewer) : undefined;
    return view ? { trip: view, status: request.status } : null;
  });
}

function adminIds(state: DatabaseState) {
  return state.users.filter((u) => u.roles.includes('admin') && !u.suspended).map((u) => u.id);
}

function homeOwnerId(state: DatabaseState, request: DonationRequest) {
  return state.organisations.find((o) => o.id === request.orgId)?.ownerId;
}

const PHASE_NOTES: Partial<Record<TripPhase, string>> = {
  at_pickup: 'Volunteer arrived at the pickup spot (from live location).',
  arriving: 'Volunteer is close to the home (from live location).',
};

/** Tell the right people about a new flag, and add it to the timeline. */
function announceFlag(store: LocalStore, request: DonationRequest, flag: TripFlag, volunteerName: string) {
  const state = store.getState();
  const link = `/requests/${request.id}`;
  if (flag.kind === 'signal_lost' && !flag.escalated) {
    notify(store, [request.volunteerId], {
      kind: 'trip_alert',
      title: 'Your live location has stopped',
      body: 'Open Cape of Care and keep it on screen until you deliver the item.',
      link,
    });
    return;
  }
  const label: Record<TripFlag['kind'], string> = {
    signal_lost: `${volunteerName}'s location has been off for a while`,
    stopped: `${volunteerName} has been stopped for a while`,
    off_route: `${volunteerName} is moving away from the home`,
    impossible_jump: `${volunteerName}'s location jumped impossibly far`,
    handoff_far: `A code was entered far from the address`,
  };
  // Homes hear about problems while the item is theirs to wait for; admins hear about everything.
  const home = flag.kind === 'signal_lost' || flag.kind === 'stopped' ? [homeOwnerId(state, request)] : [];
  const alert = { kind: 'trip_alert' as const, title: label[flag.kind], body: flag.detail };
  notify(store, home, { ...alert, link });
  // The delivery page (chat, codes) is only for the people on it; admins act from the live trips tab.
  notify(store, adminIds(state), { ...alert, link: '/admin?tab=live' });
  request.timeline.push({ status: 'flagged', at: flag.at, actorRole: 'system', note: `${label[flag.kind]}. ${flag.detail}` });
}

async function refreshEta(request: DonationRequest, state: DatabaseState, options: TrackingOptions, force: boolean) {
  const trip = request.trip;
  if (!trip?.lastPoint) return;
  const { pickup, drop } = tripTargets(state, request);
  const target = nextTarget(trip.phase, pickup, drop);
  if (!target) return;
  const stale = !trip.etaAt || Date.now() - new Date(trip.etaAt).getTime() > 60_000;
  // Amazon Location (paid) is asked at most once a minute or on a phase change; the free straight-line
  // estimate follows every point in between, unless a fresh road-based answer is already there.
  if (!force && !stale) {
    if (trip.etaSource !== 'amazon-location') {
      trip.etaMinutes = estimateEtaMinutes(trip.lastPoint, target);
      trip.etaSource = 'estimate';
    }
    return;
  }
  let minutes: number | null = null;
  if (options.etaProvider) {
    minutes = await Promise.race([
      options.etaProvider(trip.lastPoint, target).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
  }
  trip.etaSource = minutes ? 'amazon-location' : 'estimate';
  trip.etaMinutes = minutes ?? estimateEtaMinutes(trip.lastPoint, target);
  trip.etaAt = new Date().toISOString();
}

export interface IngestResult {
  accepted: number;
  rejected: number;
  phase: TripPhase;
}

/**
 * Take in a batch of positions from the volunteer's phone. Points are checked one by one: impossible
 * jumps are discarded and flagged, inaccurate points are stored but don't move the phase.
 */
export async function ingestPoints(
  store: LocalStore,
  request: DonationRequest,
  volunteer: User,
  points: TripPoint[],
  options: TrackingOptions,
  now = new Date(),
  /** Demo drives run faster than real time, so the speed check would flag every step. */
  timeCompressed = false,
): Promise<IngestResult> {
  const state = store.getState();
  const trip = request.trip!;
  const { pickup, drop } = tripTargets(state, request);
  const startPhase = trip.phase;
  let accepted = 0;
  let rejected = 0;
  const kept: TripPoint[] = [];
  const sorted = [...points].sort((a, b) => a.at.localeCompare(b.at));
  for (const raw of sorted) {
    // Never trust a phone clock that claims the future.
    const point: TripPoint = { ...raw, at: new Date(Math.min(new Date(raw.at).getTime(), now.getTime())).toISOString() };
    if (!isValidPoint(point) || (trip.lastPoint && point.at <= trip.lastPoint.at)) {
      rejected += 1;
      continue;
    }
    if (!timeCompressed && trip.lastPoint && isImpossibleJump(trip.lastPoint, point)) {
      rejected += 1;
      if (!openFlags(trip, 'impossible_jump').length) {
        const flag = makeFlag('impossible_jump', `Jumped ${formatKm(distanceM(trip.lastPoint, point))} in ${Math.max(1, Math.round((new Date(point.at).getTime() - new Date(trip.lastPoint.at).getTime()) / 1000))} seconds. The point was ignored.`, now.toISOString());
        trip.flags.push(flag);
        announceFlag(store, request, flag, volunteer.name);
      }
      continue;
    }
    accepted += 1;
    kept.push(point);
    state.locationPoints.push({
      requestId: request.id,
      volunteerId: volunteer.id,
      lat: point.lat,
      lng: point.lng,
      accuracy: point.accuracy,
      recordedAt: point.at,
      receivedAt: now.toISOString(),
    } satisfies LocationPoint);
    recordPoint(trip, point, drop);
    if (resolveSignalLost(trip, point.at)) {
      request.timeline.push({ status: 'location', at: point.at, actorRole: 'system', note: 'Live location is back.' });
    }
    if (point.accuracy === undefined || point.accuracy <= TRACKING.maxAccuracyM) {
      const next = phaseAfterPoint(trip.phase, point, pickup, drop);
      if (next !== trip.phase) {
        trip.phase = next;
        request.timeline.push({ status: next, at: point.at, actorRole: 'system', note: PHASE_NOTES[next] });
      }
    }
  }

  if (accepted) {
    await refreshEta(request, state, options, trip.phase !== startPhase);
    if (options.tracker) void options.tracker.record(request.id, kept).catch(() => undefined);
  }
  if (trip.phase !== startPhase) {
    const link = `/requests/${request.id}`;
    if (trip.phase === 'at_pickup') {
      notify(store, [request.donorId], { kind: 'trip_update', title: `${volunteer.name} has arrived`, body: 'Have your pickup code ready.', link });
    }
    if (trip.phase === 'arriving') {
      notify(store, [homeOwnerId(state, request)], { kind: 'trip_update', title: `${volunteer.name} is nearly there`, body: 'Have your delivery code ready.', link });
    }
  }
  store.save();
  broadcastTrip(store, request);
  return { accepted, rejected, phase: trip.phase };
}

/**
 * Record a handoff (pickup or delivery): where the phone was when the code was entered, checked against
 * the confirmed pin. A far-away code is flagged for admins, not blocked: GPS indoors is often 100–300 m off.
 */
export function recordHandoff(
  store: LocalStore,
  request: DonationRequest,
  stage: 'pickup' | 'delivery',
  position: (LatLng & { accuracy?: number }) | undefined,
  volunteerName: string,
  now = new Date(),
): HandoffRecord | undefined {
  const trip = request.trip;
  if (!trip) return undefined;
  const state = store.getState();
  const { pickup, drop } = tripTargets(state, request);
  const check = handoffCheck(position, stage === 'pickup' ? pickup : drop);
  const record: HandoffRecord = { ...(trip[stage] ?? {}), ...check, at: now.toISOString() };
  trip[stage] = record;
  if (position) {
    const point: TripPoint = { ...position, at: now.toISOString() };
    if (!trip.lastPoint || point.at > trip.lastPoint.at) recordPoint(trip, point, drop);
  }
  if (check.verified === false) {
    const flag = makeFlag('handoff_far', `${stage === 'pickup' ? 'Pickup' : 'Delivery'} code entered ${formatKm(check.distanceM!)} from the confirmed spot.`, now.toISOString());
    trip.flags.push(flag);
    announceFlag(store, request, flag, volunteerName);
  }
  if (stage === 'pickup') {
    trip.phase = 'to_home';
    trip.stillSince = trip.lastPoint;
    trip.closestToHomeM = trip.lastPoint ? Math.round(distanceM(trip.lastPoint, drop)) : undefined;
    trip.closestToHomeAt = trip.lastPoint?.at;
    // The next stop is now the home: replace the old time-to-pickup straight away.
    if (trip.lastPoint) {
      trip.etaMinutes = estimateEtaMinutes(trip.lastPoint, drop);
      trip.etaSource = 'estimate';
      trip.etaAt = now.toISOString();
    }
  }
  return record;
}

/** Timeline wording for a handoff check. */
export function handoffNote(record: HandoffRecord | undefined): string {
  if (!record) return '';
  const photo = record.photoKey ? ' Photo of the item taken.' : '';
  if (record.verified === true) return ` Location verified (${formatKm(record.distanceM!)} from the spot).${photo}`;
  if (record.verified === false) return ` Entered ${formatKm(record.distanceM!)} from the spot: flagged for review.${photo}`;
  if (record.distanceM !== undefined) return ` ${formatKm(record.distanceM)} from the neighbourhood centre (exact spot not confirmed).${photo}`;
  return ` No location at the handoff.${photo}`;
}

/**
 * Run the accountability rules over every active trip and delete raw points older than the retention
 * period. Called every 30 seconds by the sweeper.
 */
export function sweepTrips(store: LocalStore, now = new Date()): TripFlag[] {
  const state = store.getState();
  const raised: TripFlag[] = [];
  let changed = false;
  for (const request of state.requests) {
    if (!request.trip || !isTripActive(request.trip)) continue;
    const { drop } = tripTargets(state, request);
    const volunteerName = state.users.find((u) => u.id === request.volunteerId)?.name ?? 'The volunteer';
    const { added, escalated } = watchdog(request.trip, drop, now);
    for (const flag of added) {
      request.trip.flags.push(flag);
      announceFlag(store, request, flag, volunteerName);
      raised.push(flag);
    }
    for (const flag of escalated) {
      announceFlag(store, request, flag, volunteerName);
      raised.push(flag);
    }
    if (added.length || escalated.length) {
      changed = true;
      broadcastTrip(store, request);
    }
  }
  const cutoff = now.getTime() - TRACKING.retentionDays * 86_400_000;
  const before = state.locationPoints.length;
  state.locationPoints = state.locationPoints.filter((p) => new Date(p.receivedAt).getTime() >= cutoff);
  if (changed || state.locationPoints.length !== before) store.save();
  return raised;
}

/** Positions of one trip, oldest first: from the Amazon Location tracker when on, else the local copy. */
export async function tripTrail(state: DatabaseState, request: DonationRequest, options: TrackingOptions): Promise<TripPoint[]> {
  if (options.tracker && request.trip) {
    const fromAws = await options.tracker.history(request.id, request.trip.startedAt).catch(() => null);
    if (fromAws && fromAws.length) return fromAws;
  }
  return state.locationPoints
    .filter((p) => p.requestId === request.id)
    .map((p) => ({ lat: p.lat, lng: p.lng, accuracy: p.accuracy, at: p.recordedAt }))
    .sort((a, b) => a.at.localeCompare(b.at));
}

export function isBeforePickup(trip: Trip | undefined) {
  return Boolean(trip && PHASES_BEFORE_PICKUP.includes(trip.phase));
}
