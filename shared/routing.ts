import { CITY_SPEED_KMH } from './constants';
import { haversineDistanceKm } from './matching';

/**
 * Flow 9 pooled pickups: order a volunteer's accepted pickups into one run.
 * Collect every item first (nearest-neighbour from the volunteer's area), then drop off at each home
 * (nearest-neighbour from the last pickup). Used directly when Amazon Location is unavailable, and to
 * choose the waypoint order sent to Location v2 CalculateRoutes when it is.
 */
export interface RoutePoint {
  lat: number;
  lng: number;
}

export interface RouteStopInput extends RoutePoint {
  requestId: string;
  kind: 'pickup' | 'dropoff';
  label: string;
  area: string;
}

export interface PlannedStop extends RouteStopInput {
  order: number;
  legKm: number;
  /** All requests handled at this stop (several items can go to the same home in one drop). */
  requestIds: string[];
}

export interface PlannedRoute {
  stops: PlannedStop[];
  totalKm: number;
  estimatedMinutes: number;
  source: 'amazon-location' | 'haversine';
}

function nearestNeighbour<T extends RoutePoint>(from: RoutePoint, points: T[]): T[] {
  const remaining = [...points];
  const ordered: T[] = [];
  let current = from;
  while (remaining.length) {
    let best = 0;
    for (let i = 1; i < remaining.length; i += 1) {
      if (haversineDistanceKm(current, remaining[i]) < haversineDistanceKm(current, remaining[best])) best = i;
    }
    const [next] = remaining.splice(best, 1);
    ordered.push(next);
    current = next;
  }
  return ordered;
}

export function planPooledRoute(start: RoutePoint, stops: RouteStopInput[]): PlannedRoute {
  const pickups = nearestNeighbour(start, stops.filter((s) => s.kind === 'pickup'));
  const lastPickup = pickups[pickups.length - 1] ?? start;
  // A home receiving several items is visited once per request but ends up adjacent in the order.
  // One drop per home: several items for the same home are handed over together.
  const byPlace = new Map<string, RouteStopInput & { requestIds: string[] }>();
  for (const s of stops.filter((x) => x.kind === 'dropoff')) {
    const key = `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`;
    const existing = byPlace.get(key);
    if (existing) existing.requestIds.push(s.requestId);
    else byPlace.set(key, { ...s, requestIds: [s.requestId] });
  }
  const dropoffs = nearestNeighbour(lastPickup, [...byPlace.values()]).map((d) =>
    d.requestIds.length > 1 ? { ...d, label: `${d.label} (${d.requestIds.length} items)` } : d,
  );
  const ordered = [...pickups.map((p) => ({ ...p, requestIds: [p.requestId] })), ...dropoffs];

  let prev: RoutePoint = start;
  let totalKm = 0;
  const planned = ordered.map((stop, i) => {
    const legKm = haversineDistanceKm(prev, stop);
    totalKm += legKm;
    prev = stop;
    return { ...stop, order: i + 1, legKm: Number(legKm.toFixed(2)) };
  });

  // Road distance is typically ~1.3x straight-line distance in Hyderabad traffic.
  const roadKm = totalKm * 1.3;
  return {
    stops: planned,
    totalKm: Number(roadKm.toFixed(1)),
    estimatedMinutes: Math.round((roadKm / CITY_SPEED_KMH) * 60 + planned.length * 5),
    source: 'haversine',
  };
}
