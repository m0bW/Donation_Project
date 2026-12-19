import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?url', () => ({ default: '/worker.js' }));
import { watchMap } from '../src/lib/maps';

const page = { hidden: false };
const fakeMap = () => {
  const on: Record<string, () => void> = {};
  return { on: (e: 'load' | 'error', fn: () => void) => void (on[e] = fn), fire: (e: 'load' | 'error') => on[e]() };
};

describe('street map fallback', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    page.hidden = false;
    vi.stubGlobal('document', page);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows the drawing when the map fails to start or never appears', () => {
    const failed = vi.fn();
    const map = fakeMap();
    watchMap(map, failed);
    map.fire('error');
    watchMap(fakeMap(), failed);
    vi.advanceTimersByTime(15_000);
    expect(failed).toHaveBeenCalledTimes(2);
  });

  it('keeps a working map when a later tile fails', () => {
    const failed = vi.fn();
    const map = fakeMap();
    watchMap(map, failed);
    map.fire('load');
    map.fire('error');
    vi.advanceTimersByTime(60_000);
    expect(failed).not.toHaveBeenCalled();
  });

  it('waits while the page is hidden', () => {
    const failed = vi.fn();
    page.hidden = true;
    watchMap(fakeMap(), failed);
    vi.advanceTimersByTime(60_000);
    expect(failed).not.toHaveBeenCalled();
    page.hidden = false;
    vi.advanceTimersByTime(15_000);
    expect(failed).toHaveBeenCalledTimes(1);
  });
});
