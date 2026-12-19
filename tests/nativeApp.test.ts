import { afterEach, describe, expect, it, vi } from 'vitest';
import { nativeLocation } from '../src/lib/nativeLocation';

describe('location in the Android app', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is left to the browser on the website', () => {
    vi.stubGlobal('window', {});
    expect(nativeLocation()).toBeNull();
  });

  it('uses the plugin the app puts in the page, which keeps going with the screen off', async () => {
    let report: (location?: object, error?: object) => void = () => undefined;
    const removeWatcher = vi.fn();
    const addWatcher = vi.fn(async (_options: object, callback: typeof report) => ((report = callback), 'watch-1'));
    // Exactly what the app provides to a page it loads from the web: no registerPlugin.
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true, Plugins: { BackgroundGeolocation: { addWatcher, removeWatcher } } } });

    const onPoint = vi.fn();
    const onError = vi.fn();
    const stop = await nativeLocation()!.watch(onPoint, onError);
    report({ latitude: 17.44, longitude: 78.39, accuracy: 8.6, time: 0 });
    expect(onPoint).toHaveBeenCalledWith({ lat: 17.44, lng: 78.39, accuracy: 9, at: '1970-01-01T00:00:00.000Z' });
    report(undefined, { code: 'NOT_AUTHORIZED', message: 'no' });
    expect(onError).toHaveBeenCalledWith('denied');
    stop();
    expect(removeWatcher).toHaveBeenCalledWith({ id: 'watch-1' });
  });
});
