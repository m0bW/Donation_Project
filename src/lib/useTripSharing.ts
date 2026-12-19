import { useCallback, useEffect, useRef, useState } from 'react';
import type { TripPoint, TripView } from '../../shared/types';
import { api } from './api';
import { IS_DEMO } from './demo';
import { nativeLocation } from './nativeLocation';

/**
 * Shares the volunteer's live location while they carry an item.
 *
 * - Web: navigator.geolocation.watchPosition while the page is open, plus a Screen Wake Lock so the
 *   phone doesn't sleep mid-ride. Browsers stop GPS when the screen locks; the page says so.
 * - Native app (Capacitor build, Phase 4): a background-location plugin keeps sending with the screen off.
 * - Points are queued (and kept in localStorage) when the network drops, then sent together, up to 20
 *   at a time. The server ignores duplicates and impossible jumps.
 */
export type SharingStatus = 'idle' | 'starting' | 'sharing' | 'denied' | 'unsupported' | 'error';

const SEND_EVERY_MS = 5000;
const MIN_MOVE_M = 15;
const queueKey = (id: string) => `capeofcare_trip_queue_${id}`;

function readQueue(id: string): TripPoint[] {
  try {
    return JSON.parse(localStorage.getItem(queueKey(id)) ?? '[]') as TripPoint[];
  } catch {
    return [];
  }
}
function writeQueue(id: string, q: TripPoint[]) {
  try {
    if (q.length) localStorage.setItem(queueKey(id), JSON.stringify(q.slice(-200)));
    else localStorage.removeItem(queueKey(id));
  } catch {
    /* storage full or blocked: points stay in memory */
  }
}

function metres(a: TripPoint, b: TripPoint) {
  const r = 6_371_000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

export function useTripSharing(
  requestId: string | undefined,
  active: boolean,
  onTrip?: (trip: TripView) => void,
  /** The demo drives a pretend phone; the visitor's own location is never asked for. */
  demoPosition?: { lat: number; lng: number; accuracy?: number },
) {
  const [status, setStatus] = useState<SharingStatus>('idle');
  const [lastSentAt, setLastSentAt] = useState<string | null>(null);
  const [queued, setQueued] = useState(0);
  const [hidden, setHidden] = useState(false);
  const latest = useRef<TripPoint | null>(null);
  const lastQueued = useRef<TripPoint | null>(null);
  const queue = useRef<TripPoint[]>([]);
  const stopWatch = useRef<(() => void) | null>(null);
  const wakeLock = useRef<{ release: () => Promise<void> } | null>(null);
  const onTripRef = useRef(onTrip);
  onTripRef.current = onTrip;

  const enqueue = useCallback(
    (p: TripPoint) => {
      latest.current = p;
      // Keep a point every 15 m of movement, and at least one per send interval while standing still.
      const prev = lastQueued.current;
      if (prev && metres(prev, p) < MIN_MOVE_M && Date.parse(p.at) - Date.parse(prev.at) < SEND_EVERY_MS * 6) return;
      lastQueued.current = p;
      queue.current.push(p);
      if (requestId) writeQueue(requestId, queue.current);
      setQueued(queue.current.length);
    },
    [requestId],
  );

  const flush = useCallback(async () => {
    if (!requestId || queue.current.length === 0) return;
    const batch = queue.current.slice(0, 20);
    try {
      const res = await api.sendLocation(requestId, batch);
      queue.current = queue.current.slice(batch.length);
      writeQueue(requestId, queue.current);
      setQueued(queue.current.length);
      setLastSentAt(new Date().toISOString());
      if (res.trip) onTripRef.current?.(res.trip);
    } catch (err) {
      // 403: the trip is over (delivered, handed back). Stop quietly.
      if (err instanceof Error && 'status' in err && (err as { status: number }).status === 403) {
        queue.current = [];
        writeQueue(requestId, []);
        stopWatch.current?.();
        setStatus('idle');
      }
      // Anything else (offline, 429): keep the points and try again on the next tick.
    }
  }, [requestId]);

  const acquireWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
      if (nav.wakeLock && document.visibilityState === 'visible') wakeLock.current = await nav.wakeLock.request('screen');
    } catch {
      /* not supported or refused: GPS still works while the screen is on */
    }
  }, []);

  const start = useCallback(async () => {
    if (!requestId) return;
    if (IS_DEMO) return setStatus('sharing');
    setStatus('starting');
    queue.current = readQueue(requestId);
    setQueued(queue.current.length);
    const onPoint = (p: TripPoint) => {
      setStatus('sharing');
      enqueue(p);
    };
    const onError = (code: 'denied' | 'error') => setStatus(code);

    const native = await nativeLocation();
    if (native) {
      stopWatch.current = await native.watch(onPoint, onError);
      return;
    }
    if (!('geolocation' in navigator)) {
      setStatus('unsupported');
      return;
    }
    const watchId = navigator.geolocation.watchPosition(
      (pos) =>
        onPoint({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
          at: new Date(pos.timestamp || Date.now()).toISOString(),
        }),
      (err) => onError(err.code === err.PERMISSION_DENIED ? 'denied' : 'error'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    stopWatch.current = () => navigator.geolocation.clearWatch(watchId);
    await acquireWakeLock();
  }, [requestId, enqueue, acquireWakeLock]);

  const stop = useCallback(() => {
    stopWatch.current?.();
    stopWatch.current = null;
    void wakeLock.current?.release().catch(() => undefined);
    wakeLock.current = null;
    setStatus('idle');
  }, []);

  // Start automatically on the trip screen; stop when the trip ends or the page closes.
  useEffect(() => {
    if (!active || !requestId) return;
    void start();
    const timer = setInterval(() => void flush(), SEND_EVERY_MS);
    const onVisible = () => {
      const isHidden = document.visibilityState !== 'visible';
      setHidden(isHidden);
      if (!isHidden) {
        void acquireWakeLock();
        void flush();
      }
    };
    const onOnline = () => void flush();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      stop();
    };
  }, [active, requestId, start, stop, flush, acquireWakeLock]);

  /** Where the phone is now, for the handoff check. Falls back to a fresh fix if nothing came in yet. */
  const currentPosition = useCallback(async (): Promise<{ lat: number; lng: number; accuracy?: number } | undefined> => {
    if (IS_DEMO) return demoPosition;
    const fresh = latest.current && Date.now() - Date.parse(latest.current.at) < 60_000 ? latest.current : null;
    if (fresh) return { lat: fresh.lat, lng: fresh.lng, accuracy: fresh.accuracy };
    if (!('geolocation' in navigator)) return undefined;
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) }),
        () => resolve(undefined),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 },
      );
    });
  }, [demoPosition]);

  return { status, lastSentAt, queued, hidden, start, currentPosition };
}
