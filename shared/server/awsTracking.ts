/**
 * Live tracking on AWS (server-only):
 * - Amazon Location tracker: stores every position (distance filtering drops GPS jitter under 30 m) and
 *   answers route replay with GetDevicePositionHistory. Device id = the delivery's request id.
 * - Amazon Location Routes (v2): arrival time on a two-wheeler from the last position to the next stop.
 * - Amazon Location Places (v2): turns a typed address into a pin suggestion.
 * Every call fails soft: the local copy of the points, the straight-line ETA and manual pins still work.
 */
import { BatchUpdateDevicePositionCommand, GetDevicePositionHistoryCommand, LocationClient } from '@aws-sdk/client-location';
import { GeoPlacesClient, GeocodeCommand } from '@aws-sdk/client-geo-places';
import { CalculateRoutesCommand, GeoRoutesClient } from '@aws-sdk/client-geo-routes';
import type { LatLng } from '../geo';
import type { TripPoint } from '../types';

const region = () => process.env.AWS_REGION || 'ap-south-1';
const trackerName = () => process.env.LOCATION_TRACKER_NAME || 'capeofcare-trips';
const apiKey = () => (process.env.LOCATION_API_KEY ? { Key: process.env.LOCATION_API_KEY } : {});

let location: LocationClient | undefined;
let routes: GeoRoutesClient | undefined;
let places: GeoPlacesClient | undefined;
const locationClient = () => (location ??= new LocationClient({ region: region() }));
const routesClient = () => (routes ??= new GeoRoutesClient({ region: region() }));
const placesClient = () => (places ??= new GeoPlacesClient({ region: region() }));

export interface TripTracker {
  record(requestId: string, points: TripPoint[]): Promise<void>;
  history(requestId: string, since: string): Promise<TripPoint[] | null>;
}

/** Amazon Location tracker. Create it once (see docs/DEPLOYMENT.md) with distance-based filtering. */
export function createAwsTracker(): TripTracker {
  return {
    async record(requestId, points) {
      // The API takes at most 10 updates per call.
      for (let i = 0; i < points.length; i += 10) {
        await locationClient().send(
          new BatchUpdateDevicePositionCommand({
            TrackerName: trackerName(),
            Updates: points.slice(i, i + 10).map((p) => ({
              DeviceId: requestId,
              Position: [p.lng, p.lat],
              SampleTime: new Date(p.at),
              ...(p.accuracy !== undefined ? { Accuracy: { Horizontal: p.accuracy } } : {}),
            })),
          }),
        );
      }
    },
    async history(requestId, since) {
      const out: TripPoint[] = [];
      let nextToken: string | undefined;
      do {
        const res = await locationClient().send(
          new GetDevicePositionHistoryCommand({
            TrackerName: trackerName(),
            DeviceId: requestId,
            StartTimeInclusive: new Date(since),
            NextToken: nextToken,
          }),
        );
        for (const p of res.DevicePositions ?? []) {
          if (!p.Position || !p.SampleTime) continue;
          out.push({ lng: p.Position[0], lat: p.Position[1], at: p.SampleTime.toISOString(), accuracy: p.Accuracy?.Horizontal });
        }
        nextToken = res.NextToken;
      } while (nextToken && out.length < 5000);
      return out;
    },
  };
}

/** Minutes by two-wheeler from `from` to `to`, or null if Amazon Location can't say. */
export async function awsEtaMinutes(from: LatLng, to: LatLng): Promise<number | null> {
  const res = await routesClient().send(
    new CalculateRoutesCommand({
      Origin: [from.lng, from.lat],
      Destination: [to.lng, to.lat],
      TravelMode: 'Scooter',
      DepartNow: true,
      ...apiKey(),
    }),
  );
  const seconds = res.Routes?.[0]?.Summary?.Duration;
  return seconds ? Math.max(1, Math.round(seconds / 60)) : null;
}

/** Best match for an Indian address, biased towards Hyderabad. */
export async function awsGeocode(address: string): Promise<LatLng | null> {
  const res = await placesClient().send(
    new GeocodeCommand({
      QueryText: address,
      MaxResults: 1,
      BiasPosition: [78.4867, 17.385],
      Filter: { IncludeCountries: ['IND'] },
      ...apiKey(),
    }),
  );
  const p = res.ResultItems?.[0]?.Position;
  return p ? { lng: p[0], lat: p[1] } : null;
}
