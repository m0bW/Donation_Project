/**
 * One API for every page, two backends:
 * - local (default): the Express server in local-server/ (`npm run dev`), see api.local.ts;
 * - aws: Cognito, AppSync and S3 from the Amplify Gen 2 backend in amplify/, see api.aws.ts.
 *
 * VITE_RUNTIME_MODE is fixed at build time, so the bundle only carries the backend it uses.
 */
import { awsApi, configureAmplify, getAwsSessionMarker, setAwsSessionMarker, subscribeToTripSignals } from './api.aws';
import { getLocalToken, localApi, setLocalToken } from './api.local';

export * from './api.local';

export const RUNTIME_MODE: 'local' | 'aws' = import.meta.env.VITE_RUNTIME_MODE === 'aws' ? 'aws' : 'local';
const IS_AWS = import.meta.env.VITE_RUNTIME_MODE === 'aws';

/**
 * The AI drafts (Bedrock) and "Speak the need" (Transcribe) are built, but the live site's AWS account cannot
 * use them yet. The screens say so until the site is built with VITE_AWS_PAID_PLAN=true.
 */
export const NEEDS_AWS_UPGRADE = IS_AWS && import.meta.env.VITE_AWS_PAID_PLAN !== 'true';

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

/** Run once before the app renders. Only AWS needs set-up (the deployment's addresses). */
export async function prepareApi() {
  if (IS_AWS) await configureAmplify();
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
