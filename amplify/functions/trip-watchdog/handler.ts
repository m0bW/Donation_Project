import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'node:crypto';
import { FLAG_LABELS, isTripActive, watchdog } from '../../../shared/geo';
import type { GeoPin, Trip, TripFlag } from '../../../shared/types';
import { parseJson, targetsFor } from '../shared/trips';

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const T = (name: string) => process.env[name]!;

async function scanAll(TableName: string, FilterExpression?: string, values?: Record<string, unknown>) {
  const items: Record<string, unknown>[] = [];
  let ExclusiveStartKey: Record<string, unknown> | undefined;
  do {
    const res = await doc.send(
      new ScanCommand({ TableName, FilterExpression, ExpressionAttributeValues: values, ExpressionAttributeNames: FilterExpression?.includes('#s') ? { '#s': 'status' } : undefined, ExclusiveStartKey }),
    );
    items.push(...(res.Items ?? []));
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

async function notify(userIds: (string | undefined)[], title: string, body: string, link: string) {
  const now = new Date().toISOString();
  await Promise.all(
    [...new Set(userIds.filter((u): u is string => Boolean(u)))].map((userId) =>
      doc.send(
        new PutCommand({
          TableName: T('NOTIFICATION_TABLE'),
          Item: { id: randomUUID(), __typename: 'Notification', userId, kind: 'trip_alert', title, body, link, createdAt: now, updatedAt: now },
        }),
      ),
    ),
  );
}

export const handler = async () => {
  const now = new Date();
  const active = await scanAll(T('REQUEST_TABLE'), '(#s = :a OR #s = :p) AND attribute_exists(trip)', { ':a': 'accepted', ':p': 'picked_up' });
  if (!active.length) return { checked: 0, raised: 0 };
  const admins = (await scanAll(T('USER_TABLE'))).filter((u) => Array.isArray(u.roles) && (u.roles as string[]).includes('admin')).map((u) => String(u.id));
  let raised = 0;
  for (const r of active) {
    const trip = parseJson<Trip>(r.trip);
    if (!trip || !isTripActive(trip)) continue;
    const [org, pin] = await Promise.all([
      doc.send(new GetCommand({ TableName: T('ORGANISATION_TABLE'), Key: { id: r.orgId } })).then((x) => x.Item),
      doc.send(new GetCommand({ TableName: T('PLACE_PIN_TABLE'), Key: { id: `org:${String(r.orgId)}` } })).then((x) => x.Item),
    ]);
    const { drop } = targetsFor({ orgPin: pin as GeoPin | undefined, orgLat: org?.lat as number, orgLng: org?.lng as number });
    const { added, escalated } = watchdog(trip, drop, now);
    if (!added.length && !escalated.length) continue;
    trip.flags.push(...added);
    raised += added.length + escalated.length;
    await doc.send(
      new UpdateCommand({ TableName: T('REQUEST_TABLE'), Key: { id: r.id }, UpdateExpression: 'SET trip = :t', ExpressionAttributeValues: { ':t': JSON.stringify(trip) } }),
    );
    const link = `/requests/${String(r.id)}`;
    for (const flag of [...added, ...escalated] as TripFlag[]) {
      if (flag.kind === 'signal_lost' && !flag.escalated) {
        await notify([trip.volunteerId], 'Your live location has stopped', 'Open Cape of Care and keep it on screen until you deliver the item.', link);
      } else {
        const home = flag.kind === 'signal_lost' || flag.kind === 'stopped' ? [org?.ownerId as string | undefined] : [];
        await notify([...home, ...admins], FLAG_LABELS[flag.kind], flag.detail, link);
      }
    }
  }
  return { checked: active.length, raised };
};
