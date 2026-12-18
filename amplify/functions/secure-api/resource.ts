import { defineFunction, secret } from '@aws-amplify/backend';

/**
 * Every privileged write goes through this resolver so the same rules as the
 * local dev server are enforced on AWS: no self-assigned admin, org status forced
 * to pending, approved-org gate on needs, listing validation, admin-only review.
 * Lives in the data stack so it can reference auth + storage without cycles.
 */
export const secureApi = defineFunction({
  name: 'secure-api',
  entry: './handler.ts',
  timeoutSeconds: 15,
  memoryMB: 512,
  resourceGroupName: 'data',
  environment: {
    // Derives the 6-digit custody codes. Set with: npx ampx sandbox secret set CUSTODY_SECRET
    CUSTODY_SECRET: secret('CUSTODY_SECRET'),
    // Makes getCustodySecret() refuse to fall back to the public dev secret.
    NODE_ENV: 'production',
  },
});
