import './env';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createAwsProvider, createSimulatorProvider } from './aiProvider';
import { createLocalApp } from './app';
import { createBedrockMatchRanker } from './matching';
import { startPickupTimeoutSweeper } from './timeouts';
import { createFileStore } from './store';

const port = Number(process.env.LOCAL_API_PORT || 8787);
const store = createFileStore();
const useAws = process.env.LOCAL_USE_AWS_AI === 'true';
const ai = useAws ? await createAwsProvider() : createSimulatorProvider();
const useAwsRoutes = process.env.LOCAL_USE_AWS_ROUTES === 'true';
const routeRefiner = useAwsRoutes ? (await import('../shared/server/awsRoutes')).refineRouteWithAmazonLocation : undefined;
// Live tracking on AWS: Amazon Location tracker for positions and route replay, Places for address pins.
// Arrival times use Amazon Location Routes whenever LOCAL_USE_AWS_ROUTES is on.
const useAwsTracking = process.env.LOCAL_USE_AWS_TRACKING === 'true';
const awsTracking = useAwsTracking || useAwsRoutes ? await import('../shared/server/awsTracking') : undefined;
const app = createLocalApp(store, {
  ai,
  matchRanker: useAws ? createBedrockMatchRanker() : undefined,
  routeRefiner,
  etaProvider: useAwsRoutes ? awsTracking?.awsEtaMinutes : undefined,
  tracker: useAwsTracking ? awsTracking?.createAwsTracker() : undefined,
  geocoder: useAwsTracking ? awsTracking?.awsGeocode : undefined,
});
startPickupTimeoutSweeper(store);

// Single-server hosting (EC2 or Lightsail): after `npm run build`, serve the website from the same
// process as the API. In local development Vite serves the site instead and dist/ may not exist.
const dist = fileURLToPath(new URL('../dist', import.meta.url));
if (process.env.SERVE_WEB === 'true' && existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(`${dist}/index.html`));
}

app.listen(port, () => {
  const state = store.getState();
  console.log(
    `[Cape of Care API] listening on http://localhost:${port} ` +
      `(ai=${ai.name}, tracking=${useAwsTracking ? 'amazon-location' : 'local'}, orgs=${state.organisations.length}, needs=${state.needs.length}, ` +
      `listings=${state.listings.length}, volunteers=${state.volunteerProfiles.length})`,
  );
});
