import './shims/globals';
import initCedar from '@cedar-policy/cedar-wasm/web';
import cedarFile from '@cedar-policy/cedar-wasm/web/cedar_wasm_bg.wasm?url';
import { createLocalApp } from '../../local-server/app';
import { type DatabaseState, type LocalStore, createMemoryStore, isSafeMediaKey } from '../../local-server/store';
import { startPickupTimeoutSweeper } from '../../local-server/timeouts';
import { ingestPoints } from '../../local-server/tracking';
import { type LatLng, distanceM, isTripActive } from '../../shared/geo';
import { LIVE_REQUEST, LIVE_ROUTE } from './route';
import type { DemoApp } from './shims/express';
import { buildShowcase } from './showcase';

/**
 * The whole local server (local-server/), running inside the visitor's browser on made-up data. Every visitor
 * gets a private copy kept in their own browser storage: nothing they do is sent anywhere, and nothing here can
 * reach real accounts. vite.config.ts swaps Express and the few Node modules for the stand-ins in shims/.
 */
const STATE_KEY = 'capeofcare_demo_state';
/** Sample dates are relative to the first visit, so an old copy is rebuilt. */
const FRESH_MS = 12 * 3_600_000;

interface Saved {
  version: number;
  startedAt: number;
  state: DatabaseState;
}
/** Raise when the sample data changes shape. */
const VERSION = 1;

function readSaved(raw: string | null): Saved | null {
  try {
    const saved = JSON.parse(raw ?? 'null') as Saved | null;
    return saved?.version === VERSION && Date.now() - saved.startedAt < FRESH_MS ? saved : null;
  } catch {
    return null;
  }
}

/** Photos taken in the demo. IndexedDB holds more than localStorage, and only loses them if it is blocked. */
function photoShelf(photos: Map<string, Uint8Array>) {
  const open = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open('capeofcare-demo', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('photos');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  const write = (run: (store: IDBObjectStore) => void) =>
    void open.then((db) => {
      if (db) run(db.transaction('photos', 'readwrite').objectStore('photos'));
    });
  const ready = open.then(
    (db) =>
      new Promise<void>((resolve) => {
        if (!db) return resolve();
        const req = db.transaction('photos').objectStore('photos').openCursor();
        req.onerror = () => resolve();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return resolve();
          photos.set(String(cursor.key), cursor.value as Uint8Array);
          cursor.continue();
        };
      }),
  );
  return {
    ready,
    put: (key: string, bytes: Uint8Array) => write((s) => void s.put(new Uint8Array(bytes), key)),
    remove: (key: string) => write((s) => void s.delete(key)),
    clear: () => write((s) => void s.clear()),
  };
}

function createBrowserStore() {
  const photos = new Map<string, Uint8Array>();
  const shelf = photoShelf(photos);
  const fresh = (): Saved => ({ version: VERSION, startedAt: Date.now(), state: buildShowcase() });
  const stored = (() => {
    try {
      return readSaved(localStorage.getItem(STATE_KEY));
    } catch {
      return null;
    }
  })();
  let saved = stored ?? fresh();
  if (!stored) shelf.clear();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(saved));
    } catch {
      // Storage full or blocked: the demo still works until the page closes.
    }
  };
  const save = () => {
    timer ??= setTimeout(flush, 400);
  };
  window.addEventListener('pagehide', () => timer && flush());
  // A second tab changed something (for example a donor and a volunteer side by side).
  window.addEventListener('storage', (e) => {
    const other = e.key === STATE_KEY ? readSaved(e.newValue) : null;
    if (other) saved = other;
  });
  if (!stored) save();

  const store: LocalStore = {
    ...createMemoryStore(),
    getState: () => saved.state,
    save,
    resetDemoData: () => {
      saved = fresh();
      photos.clear();
      shelf.clear();
      flush();
      return saved.state;
    },
    putMedia: (key, bytes) => {
      if (!isSafeMediaKey(key)) throw new Error('Unsafe media key');
      photos.set(key, new Uint8Array(bytes));
      shelf.put(key, bytes);
    },
    getMedia: (key) => photos.get(key) as ReturnType<LocalStore['getMedia']>,
    deleteMedia: (key) => {
      photos.delete(key);
      shelf.remove(key);
    },
  };
  return { store, photosReady: shelf.ready };
}

/** Photo links from the server (/api/media?...) become addresses an <img> can open without one. */
function photoLinks(store: LocalStore) {
  const made = new Map<string, string>();
  const addressOf = (key: string) => {
    const sample = /^(?:listings|certificates)\/sample\/([\w-]+)\.png$/.exec(key);
    if (sample) return `/demo/${sample[1]}.svg`;
    const bytes = store.getMedia(key);
    if (!bytes) return '';
    if (!made.has(key)) {
      const type = key.endsWith('.pdf') ? 'application/pdf' : `image/${key.endsWith('.jpg') ? 'jpeg' : key.split('.').pop()}`;
      made.set(key, URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type })));
    }
    return made.get(key)!;
  };
  return (text: string) => text.replace(/\/api\/media\?key=([^&"]+)&exp=\d+&sig=[\w-]+/g, (_all, key: string) => addressOf(decodeURIComponent(key)));
}

/** The ride cut into even steps, so the rider moves at scooter speed and takes about ten minutes. */
const STEP_MS = 4000;
const ROUTE_STEPS: LatLng[] = LIVE_ROUTE.slice(1).flatMap((to, i) => {
  const from = LIVE_ROUTE[i];
  const steps = Math.max(1, Math.round(distanceM(from, to) / 18));
  return Array.from({ length: steps }, (_, n) => ({
    lat: from.lat + ((to.lat - from.lat) * (n + 1)) / steps,
    lng: from.lng + ((to.lng - from.lng) * (n + 1)) / steps,
  }));
});

/** Phones on the road: one rider keeps moving, the others report from where they stand. */
function startPhones(store: LocalStore) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const state = store.getState();
      for (const request of state.requests) {
        const { trip } = request;
        const rider = state.users.find((u) => u.id === request.volunteerId);
        if (!trip?.lastPoint || !rider || !isTripActive(trip)) continue;
        const at = new Date().toISOString();
        const last = trip.lastPoint;
        const silentFor = Date.now() - new Date(last.at).getTime();
        if (request.id === LIVE_REQUEST && request.status === 'picked_up') {
          const here = ROUTE_STEPS.reduce((best, p, i) => (distanceM(p, last) < distanceM(ROUTE_STEPS[best], last) ? i : best), 0);
          const started = distanceM(LIVE_ROUTE[0], last) > 1;
          const next = ROUTE_STEPS[started ? here + 1 : 0];
          if (next) {
            await ingestPoints(store, request, rider, [{ ...next, accuracy: 9, at }], {}, new Date(), true);
            continue;
          }
        }
        if (silentFor > 45_000) await ingestPoints(store, request, rider, [{ ...last, at }], {}, new Date(), true);
      }
    } finally {
      busy = false;
    }
  };
  void tick();
  setInterval(() => void tick(), STEP_MS);
}

/** Pages that don't need a permission decision open before the rules engine (about 1.5 MB) has arrived. */
const opensWithoutRules = (method: string, path: string) =>
  method === 'GET' ? !/\/(requests|live)\b/.test(path) : path === '/api/auth/demo-switch';

export function startDemoServer() {
  const { store, photosReady } = createBrowserStore();
  const app = createLocalApp(store, { enableDemoSwitch: true }) as unknown as DemoApp;
  const withPhotos = photoLinks(store);

  const rulesReady = fetch(cedarFile)
    .then((res) => {
      if (!res.ok) throw new Error(`The rules engine did not load (${res.status}).`);
      return res.arrayBuffer();
    })
    .then((bytes) => initCedar({ module_or_path: bytes }));
  rulesReady.then(() => {
    startPickupTimeoutSweeper(store);
    startPhones(store);
  }, console.error);

  const call = async (method: string, url: string, init: { headers?: Record<string, string>; body?: unknown; onChunk?: (text: string) => void } = {}) => {
    await photosReady;
    if (!opensWithoutRules(method, url.split('?')[0])) await rulesReady;
    const answer = await app.handle({ method, url, ...init, onChunk: init.onChunk && ((text) => init.onChunk!(withPhotos(text))) });
    return { ...answer, text: withPhotos(answer.text) };
  };

  return {
    /** Same shape as window.fetch, answered here. */
    async fetch(url: string, init: RequestInit = {}): Promise<Response> {
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      const { status, text } = await call(init.method ?? 'GET', url, { headers: Object.fromEntries(new Headers(init.headers)), body });
      return new Response(text, { status, headers: { 'Content-Type': 'application/json' } });
    },

    /** Same shape as EventSource, for the live delivery events. */
    openStream(url: string): EventSource {
      const target = new EventTarget() as EventTarget & { close: () => void; onerror: ((e: Event) => void) | null };
      let close = () => undefined as void;
      let closed = false;
      target.onerror = null;
      target.close = () => {
        closed = true;
        close();
      };
      const onChunk = (text: string) => {
        const found = /^event: (\w+)\ndata: (.*)\n\n$/s.exec(text);
        // Deliver after the page has attached its listeners, as a network would.
        if (found) setTimeout(() => !closed && target.dispatchEvent(new MessageEvent(found[1], { data: found[2] })));
      };
      void call('GET', url, { onChunk }).then((answer) => {
        close = answer.close;
        if (closed) close();
        else if (answer.status !== 200) target.onerror?.(new Event('error'));
      });
      return target as unknown as EventSource;
    },

    startOver: () => void store.resetDemoData(),
  };
}

export type DemoServer = ReturnType<typeof startDemoServer>;
