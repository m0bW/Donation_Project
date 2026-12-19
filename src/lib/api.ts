/**
 * One API for every page, two backends:
 * - local (default): the Express server in local-server/ (`npm run dev`), see api.local.ts;
 * - aws: Cognito, AppSync and S3 from the Amplify Gen 2 backend in amplify/, see api.aws.ts.
 *
 * VITE_RUNTIME_MODE is fixed at build time, so the bundle only carries the backend it uses. The hosted site
 * also has a demo (see demo.ts): the local server, running in the visitor's browser on sample data.
 */
import { awsApi, configureAmplify, getAwsSessionMarker, setAwsSessionMarker, subscribeToTripSignals } from './api.aws';
import type { MessageKey } from '../i18n/en';
import { getLocalToken, localApi, setLocalToken, transport } from './api.local';
import { IS_DEMO } from './demo';

export * from './api.local';

const IS_AWS = import.meta.env.VITE_RUNTIME_MODE === 'aws' && !IS_DEMO;
export const RUNTIME_MODE: 'local' | 'aws' = IS_AWS ? 'aws' : 'local';

/**
 * The AI drafts (Bedrock) and "Speak the need" (Transcribe) are built, but the live site's AWS account cannot
 * use them yet. The screens say so until the site is built with VITE_AWS_PAID_PLAN=true.
 */
export const NEEDS_AWS_UPGRADE = IS_AWS && import.meta.env.VITE_AWS_PAID_PLAN !== 'true';

/** What to say next to the AI help, if anything. */
export const AI_NOTE: MessageKey | null = IS_DEMO ? 'demo.ai' : NEEDS_AWS_UPGRADE ? 'upgrade.ai' : null;

export const api = IS_AWS ? awsApi : localApi;

/** Something that says "this browser has a session" (a token locally, a marker on AWS). */
export function getStoredToken(): string | null {
  return IS_AWS ? getAwsSessionMarker() : getLocalToken();
}

/** Save the session, or end it with null (on AWS that also signs out of Cognito). */
export function setStoredToken(token: string | null) {
  if (IS_AWS) setAwsSessionMarker(token);
  else setLocalToken(token);
}

/** Run once before the app renders: the deployment's addresses on AWS, or the demo's in-browser server. */
export async function prepareApi() {
  if (IS_AWS) return configureAmplify();
  // The build-time check keeps the demo out of local builds.
  if (import.meta.env.VITE_RUNTIME_MODE === 'aws') {
    const { startDemoServer } = await import('../demo/server');
    Object.assign(transport, startDemoServer());
  }
}

/** Instant trip updates on AWS; locally the server-sent event stream does this. */
export function watchTrip(requestId: string, onChange: () => void): () => void {
  if (!IS_AWS) return () => undefined;
  try {
    return subscribeToTripSignals(requestId, onChange);
  } catch {
    return () => undefined;
  }
}
