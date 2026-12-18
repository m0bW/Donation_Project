import { defineFunction } from '@aws-amplify/backend';

/**
 * Live tracking accountability, every minute: lost signal (reminder at 5 min, home and admins at 15),
 * long stops while carrying an item, and moving away from the home. Same rules as the local sweeper.
 */
export const tripWatchdog = defineFunction({
  name: 'trip-watchdog',
  entry: './handler.ts',
  timeoutSeconds: 60,
  schedule: 'every 1m',
  resourceGroupName: 'data',
});
