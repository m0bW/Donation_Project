/**
 * Flow 9: Amazon Location Service v2 routing (server-only). Keeps our pooled stop order and asks
 * CalculateRoutes for real road distance and travel time on a two-wheeler. Any failure leaves the
 * straight-line estimate in place.
 */
import { CalculateRoutesCommand, GeoRoutesClient } from '@aws-sdk/client-geo-routes';
import type { PlannedRoute, RoutePoint } from '../routing';

let client: GeoRoutesClient | undefined;
const getClient = () => (client ??= new GeoRoutesClient({ region: process.env.AWS_REGION || 'ap-south-1' }));

/** Location v2 takes [longitude, latitude]. */
const pos = (p: RoutePoint) => [p.lng, p.lat];

export async function refineRouteWithAmazonLocation(route: PlannedRoute, start: RoutePoint): Promise<PlannedRoute> {
  if (route.stops.length === 0) return route;
  const last = route.stops[route.stops.length - 1];
  const res = await getClient().send(
    new CalculateRoutesCommand({
      Origin: pos(start),
      Destination: pos(last),
      Waypoints: route.stops.slice(0, -1).map((s) => ({ Position: pos(s), StopDuration: 300 })),
      TravelMode: 'Scooter',
      DepartNow: true,
      ...(process.env.LOCATION_API_KEY ? { Key: process.env.LOCATION_API_KEY } : {}),
    }),
  );
  const summary = res.Routes?.[0]?.Summary;
  if (!summary?.Distance || !summary.Duration) return route;
  return {
    ...route,
    totalKm: Number((summary.Distance / 1000).toFixed(1)),
    estimatedMinutes: Math.round(summary.Duration / 60),
    source: 'amazon-location',
  };
}
