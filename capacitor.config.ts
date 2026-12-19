import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The Android app: the live website inside a native shell, so both always run the same code and the app
 * needs no update when the site changes. The shell adds what a browser can't do: location with the screen
 * off (src/lib/nativeLocation.ts) and sharing a certificate PDF (src/lib/certificatePdf.ts).
 *
 * To load another address, set CAPACITOR_SERVER_URL before `npm run app:sync`, and change the address in
 * app-shell/index.html, the page shown when the site can't be reached.
 */
const config: CapacitorConfig = {
  appId: 'org.capeofcare.app',
  appName: 'Cape of Care',
  webDir: 'app-shell',
  server: {
    url: process.env.CAPACITOR_SERVER_URL ?? 'https://main.d3m86x808szd08.amplifyapp.com',
    cleartext: false,
    errorPath: 'index.html',
  },
  android: {
    backgroundColor: '#24337A',
    adjustMarginsForEdgeToEdge: 'auto',
    minWebViewVersion: 111, // the oldest one the site's styles work in
  },
};

export default config;
