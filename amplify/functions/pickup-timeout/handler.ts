import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { TimelineEvent } from '../../../shared/types';
import { releaseTimedOutRequest } from '../shared/atomic';
import type { Trip } from '../../../shared/types';
import { closeTrip, deleteStopGeofences, parseJson } from '../shared/trips';
import { isOldTimer } from './timer';

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const handler = async (event: { requestId?: string; volunteerId?: string }) => {
  if (!event.requestId || !event.volunteerId) return { released: false, reason: 'bad input' };
  const res = await doc.send(new GetCommand({ TableName: process.env.REQUEST_TABLE, Key: { id: event.requestId } }));
  const item = res.Item;
  if (!item || item.status !== 'accepted' || item.volunteerId !== event.volunteerId) {
    return { released: false, reason: 'already picked up, delivered or reassigned' };
  }
  if (isOldTimer(item.pickupDeadline, Date.now())) return { released: false, reason: 'claimed again; a newer timer covers it' };
  const timeline: TimelineEvent[] = typeof item.timeline === 'string' ? JSON.parse(item.timeline) : (item.timeline ?? []);
  timeline.push({
    status: 'pending',
    at: new Date().toISOString(),
    actorRole: 'system',
    note: 'Pickup was not confirmed in time; back in the volunteer feed.',
  });
  // Conditional: still accepted AND still held by this volunteer (a pickup in the meantime wins).
  const released = await releaseTimedOutRequest(event.requestId, event.volunteerId, timeline);
  // Live tracking stops for that volunteer; the trip stays on record for accountability.
  const trip = parseJson<Trip>(item.trip);
  if (released && trip) {
    await doc.send(
      new UpdateCommand({
        TableName: process.env.REQUEST_TABLE,
        Key: { id: event.requestId },
        UpdateExpression: 'SET trip = :t',
        ExpressionAttributeValues: { ':t': JSON.stringify(closeTrip(trip, 'ended')) },
      }),
    );
    await deleteStopGeofences(event.requestId);
  }
  return { released };
};
