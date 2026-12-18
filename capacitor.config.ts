import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Phase 4 of live tracking: the Android (and later iOS) app. It is the same website inside a native
 * shell, plus @capacitor-community/background-geolocation so volunteers keep sharing location with the
 * screen off. src/lib/nativeLocation.ts switches to the plugin automatically inside the app.
 *
 * The shell loads your deployed HTTPS site (Path A in docs/DEPLOYMENT.md), so the app and the website
 * always run the same code. Set CAPACITOR_SERVER_URL before `npx cap sync`, for example:
 *   CAPACITOR_SERVER_URL=https://capeofcare.example.org npx cap sync android
 * Without it the bundled build in dist/ is used (handy for UI checks; API calls then need a server URL).
 */
const serverUrl = process.env.CAPACITOR_SERVER_URL;

const config: CapacitorConfig = {
  appId: 'org.capeofcare.app',
  appName: 'Cape of Care',
  webDir: 'dist',
  ...(serverUrl ? { server: { url: serverUrl, cleartext: false } } : {}),
  android: {
    // The background-location plugin's foreground-service notification uses this colour (neel).
    backgroundColor: '#24337A',
  },
};

export default config;
