/**
 * Live delivery tracking rules. Pure functions only, so the local server, the Lambdas and the tests share
 * one definition of "arrived", "stopped", "off route" and the rest.
 */
import type { Trip, TripFlag, TripFlagKind, TripPhase, TripPoint } from './types';

export interface LatLng {
  lat: number;
  lng: number;
}

/** A trip target: the confirmed pin if there is one, otherwise the neighbourhood centre. */
export interface TripTarget extends LatLng {
  confirmed: boolean;
}

export const TRACKING = {
  /** Within this of a confirmed pickup pin, the volunteer has arrived at the donor. */
  arrivedM: 150,
  /** Within this of the home's pin, the home is told the volunteer is arriving. */
  arrivingM: 500,
  /** Without a confirmed pin we only know the neighbourhood, so arrival is detected loosely. */
  unconfirmedM: 1500,
  /** A code entered further than this from a confirmed pin is flagged for admins. */
  handoffFarM: 300,
  /** Signal lost: remind the volunteer after this many minutes, then tell the home and admins. */
  signalReminderMin: 5,
  signalEscalateMin: 15,
  /** Stopped: moved less than stillRadiusM for stoppedMin while still far from the home. */
  stillRadiusM: 100,
  stoppedMin: 20,
  /** Off route: the distance to the home has grown by offRouteGrowthM over offRouteMin. */
  offRouteMin: 10,
  offRouteGrowthM: 500,
  /** Two points implying more than this are treated as a faked or broken location. */
  maxSpeedKmh: 120,
  /** Below this distance a jump is GPS noise, not travel. */
  jumpNoiseM: 200,
  /** Points less accurate than this are ignored for phase changes and checks. */
  maxAccuracyM: 250,
  /** City scooter speed used when Amazon Location can't give an ETA. */
  fallbackSpeedKmh: 18,
  /** The volunteer's phone may send one batch this often. */
  minUpdateGapMs: 4_000,
  /** Raw points are deleted after this many days; only the trip summary stays. */
  retentionDays: 30,
  /** Three unresolved flags pause a volunteer's claiming until an admin reviews them. */
  reviewThreshold: 3,
} as const;

const EARTH_M = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

const minutesBetween = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 60_000;

export function isValidPoint(p: Partial<TripPoint>): p is TripPoint {
  return (
    typeof p.lat === 'number' &&
    typeof p.lng === 'number' &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180 &&
    typeof p.at === 'string' &&
    !Number.isNaN(new Date(p.at).getTime())
  );
}

/** True when moving from `prev` to `next` needs an impossible speed (a faked or glitching location). */
export function isImpossibleJump(prev: TripPoint, next: TripPoint): boolean {
  const metres = distanceM(prev, next);
  if (metres < TRACKING.jumpNoiseM) return false;
  const hours = Math.max(minutesBetween(prev.at, next.at), 1 / 60) / 60;
  return metres / 1000 / hours > TRACKING.maxSpeedKmh;
}

/** How close counts as "arrived" for a target, depending on whether its pin is confirmed. */
export function arrivalRadius(target: TripTarget, confirmedRadius: number): number {
  return target.confirmed ? confirmedRadius : TRACKING.unconfirmedM;
}

/** Phase after a new position. Code-based steps (picked up, delivered) are set by the custody routes. */
export function phaseAfterPoint(phase: TripPhase, point: LatLng, pickup: TripTarget, drop: TripTarget): TripPhase {
  if (phase === 'to_pickup' && distanceM(point, pickup) <= arrivalRadius(pickup, TRACKING.arrivedM)) return 'at_pickup';
  if (phase === 'to_home' && distanceM(point, drop) <= arrivalRadius(drop, TRACKING.arrivingM)) return 'arriving';
  return phase;
}

/** Where the volunteer is heading next. */
export function nextTarget(phase: TripPhase, pickup: TripTarget, drop: TripTarget): TripTarget | null {
  if (phase === 'to_pickup' || phase === 'at_pickup') return pickup;
  if (phase === 'to_home' || phase === 'arriving') return drop;
  return null;
}

/** Straight-line ETA at city scooter speed, used when Amazon Location is off or fails. */
export function estimateEtaMinutes(from: LatLng, to: LatLng): number {
  // Roads are rarely straight: add 30 % to the straight-line distance.
  const km = (distanceM(from, to) * 1.3) / 1000;
  return Math.max(1, Math.round((km / TRACKING.fallbackSpeedKmh) * 60));
}

/** Check a handoff position against the target. Unconfirmed pins are never flagged. */
export function handoffCheck(point: LatLng | undefined, target: TripTarget): { distanceM?: number; verified?: boolean } {
  if (!point) return {};
  const d = Math.round(distanceM(point, target));
  if (!target.confirmed) return { distanceM: d };
  return { distanceM: d, verified: d <= TRACKING.handoffFarM };
}

export function openFlags(trip: Trip | undefined, kind?: TripFlagKind): TripFlag[] {
  return (trip?.flags ?? []).filter((f) => !f.resolvedAt && (!kind || f.kind === kind));
}

export function isTripActive(trip: Trip | undefined): boolean {
  return Boolean(trip && trip.phase !== 'delivered' && trip.phase !== 'ended');
}

export function makeFlag(kind: TripFlagKind, detail: string, at: string): TripFlag {
  return { id: `${kind}-${new Date(at).getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, kind, at, detail };
}

/**
 * Update watchdog state with a new accepted point: distance travelled, the "standing still" anchor and
 * the closest approach to the home. Mutates and returns the trip.
 */
export function recordPoint(trip: Trip, point: TripPoint, drop: TripTarget): Trip {
  if (trip.lastPoint) trip.distanceTravelledKm = round2(trip.distanceTravelledKm + distanceM(trip.lastPoint, point) / 1000);
  trip.lastPoint = point;
  if (!trip.stillSince || distanceM(trip.stillSince, point) > TRACKING.stillRadiusM) trip.stillSince = point;
  if (trip.phase === 'to_home' || trip.phase === 'arriving') {
    const d = distanceM(point, drop);
    if (trip.closestToHomeM === undefined || d < trip.closestToHomeM) {
      trip.closestToHomeM = Math.round(d);
      trip.closestToHomeAt = point.at;
    }
  }
  return trip;
}

export interface WatchdogResult {
  /** New flags to add to the trip. */
  added: TripFlag[];
  /** Existing flags that changed (for example signal_lost escalated). */
  escalated: TripFlag[];
}

/**
 * The rules that keep a trip accountable, run every 30 seconds over active trips. Each kind of flag is
 * raised at most once while it stays unresolved, so nobody gets the same alert every half minute.
 */
export function watchdog(trip: Trip, drop: TripTarget, now: Date): WatchdogResult {
  const added: TripFlag[] = [];
  const escalated: TripFlag[] = [];
  if (!isTripActive(trip)) return { added, escalated };
  const nowIso = now.toISOString();
  const lastSeen = trip.lastPoint?.at ?? trip.startedAt;
  const silentMin = minutesBetween(lastSeen, nowIso);

  const signal = openFlags(trip, 'signal_lost').find((f) => !f.recoveredAt);
  if (silentMin >= TRACKING.signalReminderMin && !signal) {
    added.push(makeFlag('signal_lost', `No location for ${Math.floor(silentMin)} minutes.`, nowIso));
  } else if (signal && !signal.escalated && silentMin >= TRACKING.signalEscalateMin) {
    signal.escalated = true;
    signal.detail = `No location for ${Math.floor(silentMin)} minutes.`;
    escalated.push(signal);
  }

  const carrying = trip.phase === 'to_home' || trip.phase === 'arriving';
  if (carrying && trip.lastPoint && trip.stillSince && !openFlags(trip, 'stopped').length) {
    const stillMin = minutesBetween(trip.stillSince.at, trip.lastPoint.at);
    if (stillMin >= TRACKING.stoppedMin && distanceM(trip.lastPoint, drop) > TRACKING.arrivingM) {
      added.push(makeFlag('stopped', `Stopped for ${Math.round(stillMin)} minutes, ${formatKm(distanceM(trip.lastPoint, drop))} from the home.`, nowIso));
    }
  }

  if (carrying && trip.lastPoint && trip.closestToHomeAt && trip.closestToHomeM !== undefined && !openFlags(trip, 'off_route').length) {
    const growth = distanceM(trip.lastPoint, drop) - trip.closestToHomeM;
    if (minutesBetween(trip.closestToHomeAt, trip.lastPoint.at) >= TRACKING.offRouteMin && growth >= TRACKING.offRouteGrowthM) {
      added.push(makeFlag('off_route', `Moving away from the home for ${Math.round(minutesBetween(trip.closestToHomeAt, trip.lastPoint.at))} minutes (${formatKm(growth)} further than closest).`, nowIso));
    }
  }
  return { added, escalated };
}

/** When a signal comes back, the open signal_lost flag resolves itself. */
/**
 * Location is back. A short gap clears itself; a long one (escalated to the home and admins) stays open
 * for an admin to look at, marked as recovered so a later gap is caught again.
 */
export function resolveSignalLost(trip: Trip, at: string): TripFlag | undefined {
  const flag = openFlags(trip, 'signal_lost').find((f) => !f.recoveredAt);
  if (!flag) return undefined;
  if (flag.escalated) {
    flag.recoveredAt = at;
    return flag;
  }
  flag.resolvedAt = at;
  flag.resolvedBy = 'system';
  flag.resolution = 'Location came back.';
  return flag;
}

export function formatKm(metres: number): string {
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Plain-language label for each flag kind. */
export const FLAG_LABELS: Record<TripFlagKind, string> = {
  signal_lost: 'Location lost',
  stopped: 'Stopped for a long time',
  off_route: 'Moving away from the home',
  impossible_jump: 'Impossible jump in location',
  handoff_far: 'Code entered far from the address',
};

/** Points along a straight line between two places, for the demo trip simulator. */
export function interpolate(from: LatLng, to: LatLng, steps: number): LatLng[] {
  const out: LatLng[] = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    // A small sideways wobble so the simulated drive doesn't look like a ruler line.
    const wobble = Math.sin(t * Math.PI * 3) * 0.0006 * (1 - t);
    out.push({ lat: from.lat + (to.lat - from.lat) * t + wobble, lng: from.lng + (to.lng - from.lng) * t - wobble });
  }
  return out;
}
