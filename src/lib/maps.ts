/**
 * Street maps (Amazon Location tiles drawn by MapLibre), used by the live delivery map, the route and the pin.
 * Without a key, or when the map cannot load, those components show a simple drawing instead.
 */
// MapLibre cannot find its background worker once the site is bundled, so ship the file and say where it is.
// Copy it untouched (`?url`, not `?worker`): bundling it again breaks it, and maps stay blank.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

const KEY = (import.meta.env.VITE_LOCATION_API_KEY as string | undefined) || '';
const REGION = (import.meta.env.VITE_AWS_REGION as string | undefined) || 'ap-south-1';

export const HAS_MAP_KEY = Boolean(KEY);
export const MAP_STYLE = `https://maps.geo.${REGION}.amazonaws.com/v2/styles/Standard/descriptor?key=${KEY}&color-scheme=Light`;

/** Loaded only when a map is on screen, because it is large. */
export async function loadMapLibre() {
  const [ml] = await Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')]);
  ml.setWorkerUrl(workerUrl);
  return ml;
}

/**
 * Calls onFail when the map never appears: an error before its first full draw, or 15 seconds without one.
 * Browsers pause drawing while the page is hidden (someone switched apps), so that time does not count.
 * Later errors, such as one missing tile on a weak connection, leave a working map alone.
 */
export function watchMap(map: { on: (event: 'load' | 'error', fn: () => void) => unknown }, onFail: () => void): () => void {
  let settled = false;
  const settle = (failed: boolean) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (failed) onFail();
  };
  const giveUp = () => {
    if (document.hidden) timer = setTimeout(giveUp, 15_000);
    else settle(true);
  };
  let timer = setTimeout(giveUp, 15_000);
  map.on('load', () => settle(false));
  map.on('error', () => settle(true));
  return () => settle(false);
}
