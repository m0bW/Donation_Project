import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import type { TimelineEvent } from '../../../shared/types';
import { releaseTimedOutRequest } from '../shared/atomic';

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export const handler = async (event: { requestId?: string; volunteerId?: string }) => {
  if (!event.requestId || !event.volunteerId) return { released: false, reason: 'bad input' };
  const res = await doc.send(new GetCommand({ TableName: process.env.REQUEST_TABLE, Key: { id: event.requestId } }));
  const item = res.Item;
  if (!item || item.status !== 'accepted' || item.volunteerId !== event.volunteerId) {
    return { released: false, reason: 'already picked up, delivered or reassigned' };
  }
  const timeline: TimelineEvent[] = typeof item.timeline === 'string' ? JSON.parse(item.timeline) : (item.timeline ?? []);
  timeline.push({
    status: 'pending',
    at: new Date().toISOString(),
    actorRole: 'system',
    note: 'Pickup was not confirmed in time; back in the volunteer feed.',
  });
  // Conditional: still accepted AND still held by this volunteer (a pickup in the meantime wins).
  const released = await releaseTimedOutRequest(event.requestId, event.volunteerId, timeline);
  return { released };
};
