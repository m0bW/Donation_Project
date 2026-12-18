import { defineFunction } from '@aws-amplify/backend';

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
});
