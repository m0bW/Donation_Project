import { useEffect, useMemo, useRef, useState } from 'react';
import type { TripPoint } from '../../shared/types';
import { HAS_MAP_KEY, MAP_STYLE, loadMapLibre, watchMap } from '../lib/maps';

/**
 * The live delivery map. With VITE_LOCATION_API_KEY it renders Amazon Location tiles through MapLibre
 * and moves the volunteer marker smoothly between updates. Without a key it draws the same picture as a
 * schematic, so local testing and weak connections still show where things are.
 */

export interface LiveMapProps {
  pickup?: { lat: number; lng: number; confirmed: boolean };
  drop?: { lat: number; lng: number; confirmed: boolean };
  position?: TripPoint;
  /** Route replay for admins: the full trail. */
  trail?: TripPoint[];
  /** A faint fixed point (e.g. the neighbourhood centre) so moving a pin is visible on the schematic. */
  reference?: { lat: number; lng: number; label: string };
  /** Closest zoom of the schematic, in degrees (default ~440 m). */
  minSpanDeg?: number;
  label?: string;
}

const COLORS = { pickup: '#e3a92b', drop: '#3c7a4c', rider: '#24337a', trail: '#b23a2e' };

function Schematic({ pickup, drop, position, trail, reference, minSpanDeg = 0.004, label }: LiveMapProps) {
  const W = 560;
  const H = 280;
  const pad = 40;
  const points = [pickup, drop, position, reference, ...(trail ?? [])].filter(Boolean) as { lat: number; lng: number }[];
  if (!points.length) return null;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const span = Math.max(maxLat - minLat, maxLng - minLng, minSpanDeg);
  const cx = (minLng + maxLng) / 2;
  const cy = (minLat + maxLat) / 2;
  const scale = Math.min(W - 2 * pad, H - 2 * pad) / span;
  const sx = (lng: number) => W / 2 + (lng - cx) * scale;
  const sy = (lat: number) => H / 2 - (lat - cy) * scale;
  const trailPath = trail?.length ? trail.map((p, i) => `${i ? 'L' : 'M'}${sx(p.lng).toFixed(1)},${sy(p.lat).toFixed(1)}`).join(' ') : '';
  const stop = (p: { lat: number; lng: number; confirmed: boolean }, color: string, text: string) => (
    <g>
      {!p.confirmed && <circle cx={sx(p.lng)} cy={sy(p.lat)} r={26} fill={color} opacity={0.15} />}
      <rect x={sx(p.lng) - 10} y={sy(p.lat) - 10} width="20" height="20" transform={`rotate(45 ${sx(p.lng)} ${sy(p.lat)})`} fill={color} />
      <text x={sx(p.lng)} y={sy(p.lat) + 30} fontSize="13" fontWeight="700" textAnchor="middle" fill="#161f4d">
        {text}
      </text>
    </g>
  );
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full rounded-[var(--radius-control)] bg-wash-50" role="img" aria-label={label ?? 'Map of the delivery'}>
      <defs>
        <pattern id="live-grid" width="28" height="28" patternUnits="userSpaceOnUse">
          <path d="M28 0H0V28" fill="none" stroke="#dfe3f0" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width={W} height={H} fill="url(#live-grid)" />
      {pickup && drop && (
        <path d={`M${sx(pickup.lng)},${sy(pickup.lat)} L${sx(drop.lng)},${sy(drop.lat)}`} stroke="#24337a" strokeOpacity="0.35" strokeWidth="3" strokeDasharray="7 6" />
      )}
      {reference && (
        <g opacity="0.55">
          <circle cx={sx(reference.lng)} cy={sy(reference.lat)} r="5" fill="none" stroke="#24337a" strokeWidth="2" strokeDasharray="3 3" />
          <text x={sx(reference.lng)} y={sy(reference.lat) - 12} fontSize="12" textAnchor="middle" fill="#24337a">
            {reference.label}
          </text>
        </g>
      )}
      {trailPath && <path d={trailPath} fill="none" stroke={COLORS.trail} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />}
      {pickup && stop(pickup, COLORS.pickup, 'Pickup')}
      {drop && stop(drop, COLORS.drop, 'Home')}
      {position && (
        <g style={{ transform: `translate(${sx(position.lng)}px, ${sy(position.lat)}px)`, transition: 'transform 1.8s linear' }}>
          <circle r="18" fill={COLORS.rider} opacity="0.18" className="motion-safe:animate-ping" style={{ transformOrigin: 'center', transformBox: 'fill-box' }} />
          <circle r="9" fill={COLORS.rider} stroke="#fff" strokeWidth="3" />
        </g>
      )}
    </svg>
  );
}

function LocationMap(props: LiveMapProps & { onFail: () => void }) {
  const { pickup, drop, position, trail, onFail } = props;
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<{ map: any; rider?: any; ml: any } | null>(null);
  // Counts the maps created, so the volunteer's marker is added as soon as one exists.
  const [mapCount, setMapCount] = useState(0);
  const bounds = useMemo(
    () => [pickup, drop, position, ...(trail ?? [])].filter(Boolean).map((p) => [p!.lng, p!.lat] as [number, number]),
    // Re-fit only when the stops change, not on every move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pickup?.lat, pickup?.lng, drop?.lat, drop?.lng, trail?.length],
  );

  useEffect(() => {
    let cancelled = false;
    let stopWatching: (() => void) | undefined;
    (async () => {
      try {
        const ml = await loadMapLibre();
        if (cancelled || !ref.current || !bounds.length) return;
        const map = new ml.Map({
          container: ref.current,
          style: MAP_STYLE,
          bounds: bounds.reduce((b, c) => b.extend(c), new ml.LngLatBounds(bounds[0], bounds[0])),
          fitBoundsOptions: { padding: 48, maxZoom: 16 },
        });
        mapRef.current = { map, ml };
        stopWatching = watchMap(map, onFail);
        setMapCount((n) => n + 1);
        map.on('load', () => {
          const pin = (p: { lat: number; lng: number }, color: string) => {
            const el = document.createElement('div');
            el.style.cssText = `width:18px;height:18px;background:${color};transform:rotate(45deg);border:2px solid #fff`;
            new ml.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(map);
          };
          if (pickup) pin(pickup, COLORS.pickup);
          if (drop) pin(drop, COLORS.drop);
          if (trail?.length) {
            map.addSource('trail', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: trail.map((p) => [p.lng, p.lat]) } } });
            map.addLayer({ id: 'trail', type: 'line', source: 'trail', paint: { 'line-color': COLORS.trail, 'line-width': 4 } });
          }
        });
      } catch {
        onFail();
      }
    })();
    return () => {
      cancelled = true;
      stopWatching?.();
      mapRef.current?.map.remove();
      mapRef.current = null;
    };
  }, [bounds, onFail]);

  // Move the rider marker; MapLibre markers are DOM nodes, so a CSS transition animates the move. The transition
  // is on only during a move: left on, the marker would drift behind when someone drags or zooms the map.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !position) return;
    if (!m.rider) {
      const el = document.createElement('div');
      el.style.cssText = `width:18px;height:18px;border-radius:9999px;background:${COLORS.rider};border:3px solid #fff;box-shadow:0 0 0 6px rgba(36,51,122,.2)`;
      m.rider = new m.ml.Marker({ element: el }).setLngLat([position.lng, position.lat]).addTo(m.map);
    } else {
      const el = m.rider.getElement() as HTMLElement;
      el.style.transition = 'transform 1.8s linear';
      m.rider.setLngLat([position.lng, position.lat]);
      const done = setTimeout(() => (el.style.transition = ''), 1900);
      return () => clearTimeout(done);
    }
  }, [position?.lat, position?.lng, mapCount]);

  return <div ref={ref} className="h-72 w-full overflow-hidden rounded-[var(--radius-control)] bg-wash-100" aria-label={props.label ?? 'Map of the delivery'} />;
}

export function LiveMap(props: LiveMapProps) {
  const [failed, setFailed] = useState(false);
  const onFail = useMemo(() => () => setFailed(true), []);
  return HAS_MAP_KEY && !failed ? <LocationMap {...props} onFail={onFail} /> : <Schematic {...props} />;
}
