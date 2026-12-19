import type { TripPoint } from '../../shared/types';
import { nativePlugin } from './nativeApp';

/**
 * Background location in the Android app (see docs/LIVE_TRACKING_PLAN.md): the
 * @capacitor-community/background-geolocation plugin keeps reporting with the screen off, with a persistent
 * notification, as Android requires. In a normal browser this returns null and the web hook uses
 * navigator.geolocation instead.
 */
interface BackgroundGeolocationPlugin {
  addWatcher(
    options: {
      backgroundMessage: string;
      backgroundTitle: string;
      requestPermissions: boolean;
      stale: boolean;
      distanceFilter: number;
    },
    callback: (
      location: { latitude: number; longitude: number; accuracy: number; time: number | null } | undefined,
      error: { code?: string; message: string } | undefined,
    ) => void,
  ): Promise<string>;
  removeWatcher(options: { id: string }): Promise<void>;
}

export interface NativeLocation {
  watch(onPoint: (p: TripPoint) => void, onError: (code: 'denied' | 'error') => void): Promise<() => void>;
}

export function nativeLocation(): NativeLocation | null {
  const plugin = nativePlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');
  if (!plugin) return null;
  return {
    async watch(onPoint, onError) {
      const id = await plugin.addWatcher(
        {
          backgroundTitle: 'Cape of Care',
          backgroundMessage: 'Sharing your location until you deliver the item.',
          requestPermissions: true,
          stale: false,
          distanceFilter: 15,
        },
        (location, error) => {
          if (error) {
            onError(error.code === 'NOT_AUTHORIZED' ? 'denied' : 'error');
            return;
          }
          if (!location) return;
          onPoint({
            lat: location.latitude,
            lng: location.longitude,
            accuracy: Math.round(location.accuracy),
            at: new Date(location.time ?? Date.now()).toISOString(),
          });
        },
      );
      return () => void plugin.removeWatcher({ id });
    },
  };
}
