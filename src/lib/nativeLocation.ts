import type { TripPoint } from '../../shared/types';

/**
 * Phase 4: background location in the Android/iOS app (Capacitor wrapper, see docs/LIVE_TRACKING_PLAN.md).
 *
 * In the native build, Capacitor injects `window.Capacitor` and the
 * @capacitor-community/background-geolocation plugin, which keeps reporting with the screen off (with a
 * persistent "Sharing location for a delivery" notification, as Android requires). In a normal browser
 * this returns null and the web hook uses navigator.geolocation instead. Nothing here is bundled from
 * npm, so the website build is unchanged.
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

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  registerPlugin?: <T>(name: string) => T;
}

export interface NativeLocation {
  watch(onPoint: (p: TripPoint) => void, onError: (code: 'denied' | 'error') => void): Promise<() => void>;
}

export async function nativeLocation(): Promise<NativeLocation | null> {
  const cap = (window as Window & { Capacitor?: CapacitorGlobal }).Capacitor;
  if (!cap?.isNativePlatform?.() || !cap.registerPlugin) return null;
  const plugin = cap.registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');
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
