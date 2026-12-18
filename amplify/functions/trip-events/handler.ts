import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { TimelineEvent, Trip, TripPhase } from '../../../shared/types';
import { parseJson } from '../shared/trips';

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

/** EventBridge "Location Geofence Event" detail. */
interface GeofenceEvent {
  id?: string;
  detail?: { EventType?: 'ENTER' | 'EXIT'; GeofenceId?: string; DeviceId?: string; SampleTime?: string };
}

/**
 * Geofence ids are "<requestId>.pickup" and "<requestId>.drop"; the device id is the request id.
 * EventBridge can deliver an event twice, so this only ever moves a trip forward (idempotent).
 */
export const handler = async (event: GeofenceEvent) => {
  const d = event.detail;
  if (d?.EventType !== 'ENTER' || !d.GeofenceId || !d.DeviceId) return { moved: false };
  const [requestId, stop] = d.GeofenceId.split('.');
  if (requestId !== d.DeviceId) return { moved: false };
  const res = await doc.send(new GetCommand({ TableName: process.env.REQUEST_TABLE, Key: { id: requestId } }));
  const trip = parseJson<Trip>(res.Item?.trip);
  if (!res.Item || !trip) return { moved: false };
  const next: TripPhase | null =
    stop === 'pickup' && trip.phase === 'to_pickup' ? 'at_pickup' : stop === 'drop' && trip.phase === 'to_home' ? 'arriving' : null;
  if (!next) return { moved: false };
  const at = d.SampleTime ?? new Date().toISOString();
  const timeline = parseJson<TimelineEvent[]>(res.Item.timeline) ?? [];
  timeline.push({ status: next, at, actorRole: 'system', note: next === 'at_pickup' ? 'Volunteer arrived at the pickup spot (geofence).' : 'Volunteer is close to the home (geofence).' });
  try {
    await doc.send(
      new UpdateCommand({
        TableName: process.env.REQUEST_TABLE,
        Key: { id: requestId },
        UpdateExpression: 'SET trip = :t, timeline = :tl',
        // Only if nobody moved the trip in the meantime.
        ConditionExpression: 'trip = :old',
        ExpressionAttributeValues: { ':t': JSON.stringify({ ...trip, phase: next }), ':tl': JSON.stringify(timeline), ':old': res.Item.trip },
      }),
    );
    return { moved: true, phase: next };
  } catch {
    return { moved: false };
  }
};
