import './env';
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
const app = createLocalApp(store, { ai, matchRanker: useAws ? createBedrockMatchRanker() : undefined, routeRefiner });
startPickupTimeoutSweeper(store);

app.listen(port, () => {
  const state = store.getState();
  console.log(
    `[SevaSetu Local API] listening on http://localhost:${port} ` +
      `(ai=${ai.name}, orgs=${state.organisations.length}, needs=${state.needs.length}, ` +
      `listings=${state.listings.length}, volunteers=${state.volunteerProfiles.length})`,
  );
});
