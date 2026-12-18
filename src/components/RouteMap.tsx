import { useEffect, useMemo, useRef, useState } from 'react';
import type { PlannedStop } from '../../shared/routing';

/**
 * Flow 9 route view. With VITE_LOCATION_API_KEY set it renders a MapLibre GL map on Amazon Location
 * Service v2 tiles (ap-south-1). Without a key (local dev) it draws a schematic of the same stops,
 * so the route is still readable offline.
 */
const LOCATION_KEY = (import.meta.env.VITE_LOCATION_API_KEY as string | undefined) || '';
const REGION = (import.meta.env.VITE_AWS_REGION as string | undefined) || 'ap-south-1';

interface Props {
  start: { lat: number; lng: number };
  stops: PlannedStop[];
}

function Schematic({ start, stops }: Props) {
  const W = 560;
  const H = 300;
  const pad = 36;
  const points = [start, ...stops];
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const sx = (lng: number) => pad + ((lng - minLng) / Math.max(maxLng - minLng, 0.01)) * (W - 2 * pad);
  const sy = (lat: number) => H - pad - ((lat - minLat) / Math.max(maxLat - minLat, 0.01)) * (H - 2 * pad);
  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.lng).toFixed(1)},${sy(p.lat).toFixed(1)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full rounded-[var(--radius-control)] bg-wash-50" role="img" aria-label="Schematic of the pooled pickup route">
      <path d={path} fill="none" stroke="#24337a" strokeWidth="3" strokeDasharray="7 5" strokeLinejoin="round" />
      <g>
        <rect x={sx(start.lng) - 7} y={sy(start.lat) - 7} width="14" height="14" fill="#161f4d" />
        <text x={sx(start.lng) + 12} y={sy(start.lat) + 5} fontSize="13" fill="#161f4d" fontWeight="600">
          You
        </text>
      </g>
      {stops.map((s) => (
        <g key={`${s.requestId}-${s.kind}`}>
          <rect
            x={sx(s.lng) - 11}
            y={sy(s.lat) - 11}
            width="22"
            height="22"
            transform={`rotate(45 ${sx(s.lng)} ${sy(s.lat)})`}
            fill={s.kind === 'pickup' ? '#e3a92b' : '#3c7a4c'}
          />
          <text x={sx(s.lng)} y={sy(s.lat) + 5} fontSize="13" fontWeight="700" textAnchor="middle" fill="#161f4d">
            {s.order}
          </text>
        </g>
      ))}
    </svg>
  );
}

function LocationMap({ start, stops }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const coords = useMemo(() => [start, ...stops].map((p) => [p.lng, p.lat] as [number, number]), [start, stops]);

  useEffect(() => {
    let map: { remove: () => void } | undefined;
    (async () => {
      try {
        const maplibre = await import('maplibre-gl');
        await import('maplibre-gl/dist/maplibre-gl.css');
        if (!ref.current) return;
        const m = new maplibre.Map({
          container: ref.current,
          style: `https://maps.geo.${REGION}.amazonaws.com/v2/styles/Standard/descriptor?key=${LOCATION_KEY}&color-scheme=Light`,
          bounds: coords.reduce((b, c) => b.extend(c), new maplibre.LngLatBounds(coords[0], coords[0])),
          fitBoundsOptions: { padding: 40 },
        });
        map = m;
        m.on('load', () => {
          m.addSource('route', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } } });
          m.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': '#24337a', 'line-width': 4, 'line-dasharray': [2, 1.5] } });
          stops.forEach((s) => {
            const el = document.createElement('div');
            el.textContent = String(s.order);
            el.style.cssText = `width:24px;height:24px;display:grid;place-items:center;font:700 13px sans-serif;color:#161f4d;background:${s.kind === 'pickup' ? '#e3a92b' : '#3c7a4c'};border-radius:4px`;
            new maplibre.Marker({ element: el }).setLngLat([s.lng, s.lat]).addTo(m);
          });
        });
        m.on('error', () => setFailed(true));
      } catch {
        setFailed(true);
      }
    })();
    return () => map?.remove();
  }, [coords, stops]);

  if (failed) return <Schematic start={start} stops={stops} />;
  return <div ref={ref} className="h-72 w-full overflow-hidden rounded-[var(--radius-control)] bg-wash-100" aria-label="Map of the pooled pickup route" />;
}

export function RouteMap(props: Props) {
  return LOCATION_KEY ? <LocationMap {...props} /> : <Schematic {...props} />;
}
