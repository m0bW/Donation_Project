import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Crosshair, MapPin, Search, ShieldCheck } from 'lucide-react';
import type { GeoPin } from '../../shared/types';
import { api } from '../lib/api';
import { HAS_MAP_KEY, MAP_STYLE, loadMapLibre, watchMap } from '../lib/maps';
import { useT } from '../i18n';
import { LiveMap } from './LiveMap';
import { Button, Notice, Panel, inputClass } from './ui';

const NUDGE_M = 25;

type Spot = { lat: number; lng: number; source: 'geocode' | 'manual' };

/** Drag-the-pin map on Amazon Location tiles (when a key is set). */
function DraggableMap({ spot, onMove, onFail }: { spot: Spot; onMove: (s: Spot) => void; onFail: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const marker = useRef<any>(null);
  const mapRef = useRef<any>(null);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  useEffect(() => {
    let map: any;
    let cancelled = false;
    let stopWatching: (() => void) | undefined;
    (async () => {
      const ml = await loadMapLibre();
      if (cancelled || !ref.current) return;
      map = new ml.Map({
        container: ref.current,
        style: MAP_STYLE,
        center: [spot.lng, spot.lat],
        zoom: 16,
      });
      mapRef.current = map;
      stopWatching = watchMap(map, onFail);
      marker.current = new ml.Marker({ draggable: true, color: '#24337a' }).setLngLat([spot.lng, spot.lat]).addTo(map);
      marker.current.on('dragend', () => {
        const p = marker.current.getLngLat();
        onMoveRef.current({ lat: p.lat, lng: p.lng, source: 'manual' });
      });
    })().catch(onFail);
    return () => {
      cancelled = true;
      stopWatching?.();
      map?.remove();
    };
    // The map is created once; later moves go through the marker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    marker.current?.setLngLat([spot.lng, spot.lat]);
    // "Find from address" and "Use where I am now" can land outside the visible map: follow the pin there.
    const map = mapRef.current;
    if (map && !map.getBounds().contains([spot.lng, spot.lat])) map.jumpTo({ center: [spot.lng, spot.lat] });
  }, [spot.lat, spot.lng]);
  return <div ref={ref} className="h-64 w-full overflow-hidden rounded-[var(--radius-control)] bg-wash-100" aria-label="Drag the pin to your gate" />;
}

/**
 * Confirm the exact spot for pickups (donors) or drop-offs (homes). Addresses in Hyderabad often don't
 * geocode to the right gate, so the person always confirms the pin themselves.
 */
export function PinPicker({
  kind,
  pin,
  address,
  fallback,
  orgId,
  onSaved,
}: {
  kind: 'pickup' | 'home';
  pin?: GeoPin;
  address?: string;
  fallback: { lat: number; lng: number };
  orgId?: string;
  onSaved?: (pin: GeoPin) => void;
}) {
  const t = useT();
  const [spot, setSpot] = useState<Spot>(pin ? { lat: pin.lat, lng: pin.lng, source: pin.source } : { ...fallback, source: 'manual' });
  const [query, setQuery] = useState(address ?? '');
  const [saved, setSaved] = useState<GeoPin | undefined>(pin);
  const [rough, setRough] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [busy, setBusy] = useState<'here' | 'find' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const changed = !saved || Math.abs(saved.lat - spot.lat) > 1e-6 || Math.abs(saved.lng - spot.lng) > 1e-6;

  const nudge = (dLatM: number, dLngM: number) =>
    setSpot((s) => ({
      lat: s.lat + dLatM / 111_320,
      lng: s.lng + dLngM / (111_320 * Math.cos((s.lat * Math.PI) / 180)),
      source: 'manual',
    }));

  const useHere = () => {
    if (!('geolocation' in navigator)) return setError(t('trip.share.unsupported'));
    setBusy('here');
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setSpot({ lat: pos.coords.latitude, lng: pos.coords.longitude, source: 'manual' });
        setRough(false);
        setBusy(null);
      },
      () => {
        setError(t('trip.share.denied'));
        setBusy(null);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const find = async () => {
    setBusy('find');
    setError(null);
    try {
      const found = await api.geocode(query);
      setSpot({ lat: found.lat, lng: found.lng, source: 'geocode' });
      setRough(!found.precise);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not find that address.');
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy('save');
    setError(null);
    try {
      const res = orgId ? await api.setOrgPin(orgId, spot) : await api.setMyPin(spot);
      setSaved(res.pin);
      setRough(false);
      onSaved?.(res.pin);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the spot.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel tone="quiet" title={t(kind === 'home' ? 'pin.titleHome' : 'pin.title')} description={t('pin.body')}>
      <div className="space-y-4">
        <p className="flex items-center gap-1.5 text-sm">
          {saved ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-neem-700">
              <ShieldCheck className="h-4 w-4" aria-hidden /> {t('pin.saved')} · {new Date(saved.confirmedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
            </span>
          ) : (
            <span className="text-ink-500">{t('pin.none')}</span>
          )}
        </p>

        <div className="flex flex-col gap-2 sm:flex-row">
          <input className={inputClass} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="House, street, area" aria-label="Address to look up" />
          <Button variant="secondary" loading={busy === 'find'} disabled={query.trim().length < 4} onClick={() => void find()}>
            <Search className="h-4 w-4" aria-hidden /> {t('pin.find')}
          </Button>
        </div>
        <Button variant="ghost" loading={busy === 'here'} onClick={useHere}>
          <Crosshair className="h-4 w-4" aria-hidden /> {t('pin.useHere')}
        </Button>

        {HAS_MAP_KEY && !mapFailed ? (
          <DraggableMap spot={spot} onMove={setSpot} onFail={() => setMapFailed(true)} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <LiveMap
              drop={{ lat: spot.lat, lng: spot.lng, confirmed: !changed }}
              reference={Math.abs(spot.lat - fallback.lat) + Math.abs(spot.lng - fallback.lng) > 1e-4 ? { ...fallback, label: 'Area centre' } : undefined}
              minSpanDeg={0.0015}
              label="Your spot"
            />
            <div className="grid grid-cols-3 gap-1 justify-self-center" aria-label={`Move the pin ${NUDGE_M} metres`}>
              <span />
              <Button size="sm" variant="secondary" aria-label="Move north" onClick={() => nudge(NUDGE_M, 0)}><ArrowUp className="h-4 w-4" /></Button>
              <span />
              <Button size="sm" variant="secondary" aria-label="Move west" onClick={() => nudge(0, -NUDGE_M)}><ArrowLeft className="h-4 w-4" /></Button>
              <span className="grid place-items-center"><MapPin className="h-4 w-4 text-neel-600" aria-hidden /></span>
              <Button size="sm" variant="secondary" aria-label="Move east" onClick={() => nudge(0, NUDGE_M)}><ArrowRight className="h-4 w-4" /></Button>
              <span />
              <Button size="sm" variant="secondary" aria-label="Move south" onClick={() => nudge(-NUDGE_M, 0)}><ArrowDown className="h-4 w-4" /></Button>
              <span />
            </div>
          </div>
        )}
        <p className="text-xs text-ink-500">{spot.lat.toFixed(5)}, {spot.lng.toFixed(5)}</p>
        {rough && <Notice tone="warning">{t('pin.rough')}</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        <Button variant="primary" loading={busy === 'save'} disabled={!changed} onClick={() => void save()}>
          <MapPin className="h-4 w-4" aria-hidden /> {t('pin.save')}
        </Button>
      </div>
    </Panel>
  );
}
