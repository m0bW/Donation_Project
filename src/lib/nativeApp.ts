/**
 * Plugins of the Android app (see capacitor.config.ts). The app puts `window.Capacitor` into the page; in a
 * normal browser this returns null. Nothing here is bundled from npm, so the website build is unchanged.
 */
export function nativePlugin<T>(name: string): T | null {
  const cap = (window as Window & { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> } }).Capacitor;
  return cap?.isNativePlatform?.() ? ((cap.Plugins?.[name] as T | undefined) ?? null) : null;
}
