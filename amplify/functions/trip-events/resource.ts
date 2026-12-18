import { defineFunction } from '@aws-amplify/backend';

/**
 * Live tracking: Amazon Location geofence ENTER events (via EventBridge) for each delivery's pickup and
 * drop-off circles. Moves the trip to "at pickup" / "nearly there" even if the phone's own update was lost.
 */
export const tripEvents = defineFunction({
  name: 'trip-events',
  entry: './handler.ts',
  timeoutSeconds: 15,
  resourceGroupName: 'data',
});
