import { defineFunction } from '@aws-amplify/backend';

/**
 * Flow 9: invoked by a one-shot EventBridge Scheduler schedule at a pickup's deadline.
 * Puts the request back in the volunteer feed only if the same volunteer still holds it unpicked.
 */
export const pickupTimeout = defineFunction({
  name: 'pickup-timeout',
  entry: './handler.ts',
  timeoutSeconds: 15,
  resourceGroupName: 'data',
});
