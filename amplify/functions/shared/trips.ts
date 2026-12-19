/**
 * Live delivery tracking on AWS (Path B). The rules are the same pure functions the local server uses
 * (shared/geo.ts); this file adds the AWS plumbing: Amazon Location tracker + geofences, presigned photo
 * links, and the role-filtered trip view (the same rules as the Cedar trip policies).
 */
import {
  BatchDeleteGeofenceCommand,
  BatchPutGeofenceCommand,
  BatchUpdateDevicePositionCommand,
  GetDevicePositionHistoryCommand,
  LocationClient,
} from '@aws-sdk/client-location';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { TRACKING, type TripTarget, isTripActive } from '../../../shared/geo';
import type { GeoPin, HandoffRecord, TimelineEvent, Trip, TripPoint, TripView } from '../../../shared/types';

const location = new LocationClient({});
const s3 = new S3Client({});
const tracker = () => process.env.LOCATION_TRACKER_NAME || 'capeofcare-trips';
const geofences = () => process.env.LOCATION_GEOFENCE_COLLECTION || 'capeofcare-stops';

export const HANDOFF_PHOTO_KEY = /^handoffs\/[^/]+\/[^/]+\.(jpe?g|png|webp)$/i;

/**
 * AWSJSON fields come back as an object, as JSON text, or as JSON text inside JSON text: the direct DynamoDB
 * writes (atomic.ts, the timers) store text, which AppSync then encodes once more. Unwrap until it is data.
 * These fields always hold an object or a list, so text that never becomes one is not usable.
 */
export function parseJson<T>(value: unknown): T | undefined {
  let current = value;
  for (let i = 0; typeof current === 'string' && i < 5; i += 1) {
    try {
      current = JSON.parse(current);
    } catch {
      return undefined;
    }
  }
  return current && typeof current === 'object' ? (current as T) : undefined;
}

/** A delivery's history, oldest first, however it was stored. */
export function parseTimeline(value: unknown): TimelineEvent[] {
  const parsed = parseJson<TimelineEvent[]>(value);
  return Array.isArray(parsed) ? [...parsed] : [];
}

export function newTrip(volunteerId: string, now = new Date()): Trip {
  const at = now.toISOString();
  return { volunteerId, phase: 'to_pickup', consentAt: at, startedAt: at, distanceTravelledKm: 0, flags: [] };
}

/** Pickup = the donor's confirmed pin, else the listing's neighbourhood. Drop = the home's pin, else its centroid. */
export function targetsFor(input: {
  donorPin?: GeoPin;
  listingLat?: number | null;
  listingLng?: number | null;
  orgPin?: GeoPin;
  orgLat?: number | null;
  orgLng?: number | null;
}): { pickup: TripTarget; drop: TripTarget } {
  const fallback = { lat: 17.385, lng: 78.4867 };
  return {
    pickup: input.donorPin
      ? { lat: input.donorPin.lat, lng: input.donorPin.lng, confirmed: true }
      : { lat: input.listingLat ?? fallback.lat, lng: input.listingLng ?? fallback.lng, confirmed: false },
    drop: input.orgPin
      ? { lat: input.orgPin.lat, lng: input.orgPin.lng, confirmed: true }
      : { lat: input.orgLat ?? fallback.lat, lng: input.orgLng ?? fallback.lng, confirmed: false },
  };
}

async function signedPhoto(key?: string): Promise<string | undefined> {
  const Bucket = process.env.MEDIA_BUCKET_NAME;
  if (!key || !Bucket) return undefined;
  return getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: key }), { expiresIn: 600 });
}

export type TripViewer = { id: string; isAdmin: boolean };
export type TripParties = { donorId: string; volunteerId?: string | null; homeOwnerId?: string | null; status: string };

/**
 * What one viewer may see of a trip. Mirrors the Cedar policies in shared/policies/capeofcare.cedar:
 * donor sees the moving position until pickup, the home after pickup, the volunteer and admins always.
 */
export async function viewFor(trip: Trip | undefined, parties: TripParties, viewer: TripViewer, targets: { pickup: TripTarget; drop: TripTarget }): Promise<TripView | undefined> {
  if (!trip) return undefined;
  const isDonor = viewer.id === parties.donorId;
  const isVolunteer = viewer.id === trip.volunteerId;
  const isHome = viewer.id === parties.homeOwnerId;
  if (!isDonor && !isVolunteer && !isHome && !viewer.isAdmin) return undefined;
  const active = isTripActive(trip) && (parties.status === 'accepted' || parties.status === 'picked_up');
  const beforePickup = parties.status === 'accepted' || trip.phase === 'to_pickup' || trip.phase === 'at_pickup';
  const canSeePosition = active && (isVolunteer || viewer.isAdmin || (isDonor && beforePickup) || (isHome && !beforePickup));
  const photo = async (h?: HandoffRecord) => (h ? { ...h, photoKey: undefined, photoUrl: await signedPhoto(h.photoKey) } : undefined);
  return {
    phase: trip.phase,
    startedAt: trip.startedAt,
    endedAt: trip.endedAt,
    etaMinutes: trip.etaMinutes,
    etaAt: trip.etaAt,
    etaSource: trip.etaSource,
    distanceTravelledKm: trip.distanceTravelledKm,
    position: canSeePosition ? trip.lastPoint : undefined,
    lastSeenAt: trip.lastPoint?.at,
    pickupTarget: isDonor || isVolunteer || viewer.isAdmin ? targets.pickup : undefined,
    dropTarget: targets.drop,
    pickup: await photo(trip.pickup),
    delivery: await photo(trip.delivery),
    flags: isDonor && !viewer.isAdmin ? undefined : trip.flags,
    canSeePosition,
  };
}

/** Store positions in the Amazon Location tracker (device id = request id). Fails soft. */
export async function recordInTracker(requestId: string, points: TripPoint[]) {
  for (let i = 0; i < points.length; i += 10) {
    await location
      .send(
        new BatchUpdateDevicePositionCommand({
          TrackerName: tracker(),
          Updates: points.slice(i, i + 10).map((p) => ({
            DeviceId: requestId,
            Position: [p.lng, p.lat],
            SampleTime: new Date(p.at),
            ...(p.accuracy !== undefined ? { Accuracy: { Horizontal: p.accuracy } } : {}),
          })),
        }),
      )
      .catch(() => undefined);
  }
}

export async function trailFromTracker(requestId: string, since: string): Promise<TripPoint[]> {
  const out: TripPoint[] = [];
  let NextToken: string | undefined;
  do {
    const res = await location.send(
      new GetDevicePositionHistoryCommand({ TrackerName: tracker(), DeviceId: requestId, StartTimeInclusive: new Date(since), NextToken }),
    );
    for (const p of res.DevicePositions ?? []) {
      if (p.Position && p.SampleTime) out.push({ lng: p.Position[0], lat: p.Position[1], at: p.SampleTime.toISOString(), accuracy: p.Accuracy?.Horizontal });
    }
    NextToken = res.NextToken;
  } while (NextToken && out.length < 5000);
  return out;
}

/** Circle geofences around both stops; ENTER events reach the trip-events function through EventBridge. */
export async function putStopGeofences(requestId: string, targets: { pickup: TripTarget; drop: TripTarget }) {
  const circle = (t: TripTarget, radius: number) => ({ Circle: { Center: [t.lng, t.lat], Radius: t.confirmed ? radius : TRACKING.unconfirmedM } });
  await location
    .send(
      new BatchPutGeofenceCommand({
        CollectionName: geofences(),
        Entries: [
          { GeofenceId: `${requestId}.pickup`, Geometry: circle(targets.pickup, TRACKING.arrivedM) },
          { GeofenceId: `${requestId}.drop`, Geometry: circle(targets.drop, TRACKING.arrivingM) },
        ],
      }),
    )
    .catch(() => undefined);
}

export async function deleteStopGeofences(requestId: string) {
  await location
    .send(new BatchDeleteGeofenceCommand({ CollectionName: geofences(), GeofenceIds: [`${requestId}.pickup`, `${requestId}.drop`] }))
    .catch(() => undefined);
}

/** End a trip: sharing stops, the short signal gaps clear, evidence and warnings stay. */
export function closeTrip(trip: Trip, phase: 'delivered' | 'ended', now = new Date()): Trip {
  if (!isTripActive(trip)) return trip;
  const at = now.toISOString();
  return {
    ...trip,
    phase,
    endedAt: at,
    etaMinutes: undefined,
    etaAt: undefined,
    flags: trip.flags.map((f) =>
      f.kind === 'signal_lost' && !f.resolvedAt && !f.escalated ? { ...f, resolvedAt: at, resolvedBy: 'system', resolution: 'Trip ended.' } : f,
    ),
  };
}

/** Open warnings across a volunteer's trips; three pause new claims (Cedar "volunteer-under-review"). */
export function openFlagCount(requests: { trip?: unknown; pastTrips?: unknown }[], volunteerId: string): number {
  return requests
    .flatMap((r) => [...(parseJson<Trip[]>(r.pastTrips) ?? []), ...(parseJson<Trip>(r.trip) ? [parseJson<Trip>(r.trip)!] : [])])
    .filter((t) => t.volunteerId === volunteerId)
    .reduce((n, t) => n + t.flags.filter((f) => !f.resolvedAt).length, 0);
}
