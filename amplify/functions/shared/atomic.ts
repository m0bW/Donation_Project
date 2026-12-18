/**
 * DynamoDB conditional writes for the operations that must be atomic on AWS.
 * The Amplify data client has no ConditionExpression support, so these go straight to the
 * model tables (names injected by amplify/backend.ts). Each mirrors a local-server guard:
 *  - reserve:  Listing.status = available            (local: reserveListingAtomically)
 *  - claim:    Request.status = pending AND no volunteer (local: acceptDeliveryRequestAtomically)
 *  - timeout:  Request.status = accepted AND volunteerId = :v (local: pickup timeout sweep, Flow 9)
 */
import crypto from 'node:crypto';
import { ConditionalCheckFailedException, DynamoDBClient, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { TimelineEvent } from '../../../shared/types';

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });

function table(name: 'LISTING_TABLE' | 'REQUEST_TABLE' | 'NEED_ITEM_TABLE'): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

export class ConflictError extends Error {
  readonly status = 409;
}

export interface ReserveInput {
  listingId: string;
  needItemId: string;
  orgId: string;
  donorId: string;
  quantity: number;
  delivery: 'donor' | 'volunteer';
  meetingPlace?: string;
  meetingTime?: string;
  timeline: TimelineEvent[];
}

/** One transaction: listing available -> reserved, pledge += qty, new pending Request. */
export async function reserveListingTx(input: ReserveInput): Promise<string> {
  const now = new Date().toISOString();
  const requestId = crypto.randomUUID();
  try {
    await doc.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: table('LISTING_TABLE'),
              Key: { id: input.listingId },
              UpdateExpression: 'SET #s = :reserved, updatedAt = :now',
              ConditionExpression: '#s = :available',
              ExpressionAttributeNames: { '#s': 'status' },
              ExpressionAttributeValues: { ':reserved': 'reserved', ':available': 'available', ':now': now },
            },
          },
          {
            Update: {
              TableName: table('NEED_ITEM_TABLE'),
              Key: { id: input.needItemId },
              UpdateExpression: 'ADD quantityPledged :q SET updatedAt = :now',
              ConditionExpression: 'attribute_exists(id)',
              ExpressionAttributeValues: { ':q': input.quantity, ':now': now },
            },
          },
          {
            Put: {
              TableName: table('REQUEST_TABLE'),
              Item: {
                id: requestId,
                __typename: 'Request',
                listingId: input.listingId,
                needItemId: input.needItemId,
                orgId: input.orgId,
                donorId: input.donorId,
                delivery: input.delivery,
                status: 'pending',
                meetingPlace: input.meetingPlace,
                meetingTime: input.meetingTime,
                attempts: 0,
                timeline: JSON.stringify(input.timeline),
                createdAt: now,
                updatedAt: now,
              },
              ConditionExpression: 'attribute_not_exists(id)',
            },
          },
        ],
      }),
    );
  } catch (err) {
    if (err instanceof TransactionCanceledException) {
      throw new ConflictError('Listing is no longer available (already reserved or donated).');
    }
    throw err;
  }
  return requestId;
}

/** Exactly one volunteer can win: pending, volunteer delivery, nobody assigned yet. */
export async function claimRequestCond(requestId: string, volunteerId: string, timeline: TimelineEvent[], pickupDeadline?: string) {
  const now = new Date().toISOString();
  try {
    await doc.send(
      new UpdateCommand({
        TableName: table('REQUEST_TABLE'),
        Key: { id: requestId },
        UpdateExpression: 'SET #s = :accepted, volunteerId = :v, timeline = :t, pickupDeadline = :d, updatedAt = :now',
        ConditionExpression: '#s = :pending AND delivery = :vol AND attribute_not_exists(volunteerId)',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: {
          ':accepted': 'accepted',
          ':pending': 'pending',
          ':vol': 'volunteer',
          ':v': volunteerId,
          ':t': JSON.stringify(timeline),
          ':d': pickupDeadline ?? null,
          ':now': now,
        },
      }),
    );
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) {
      throw new ConflictError('Delivery request has already been claimed or is no longer pending.');
    }
    throw err;
  }
}

/**
 * Flow 9 pickup timeout: put the request back in the feed ONLY if the same volunteer still holds
 * it and has not picked up. Returns false when the condition no longer holds (already picked up).
 */
export async function releaseTimedOutRequest(requestId: string, volunteerId: string, timeline: TimelineEvent[]): Promise<boolean> {
  try {
    await doc.send(
      new UpdateCommand({
        TableName: table('REQUEST_TABLE'),
        Key: { id: requestId },
        UpdateExpression: 'SET #s = :pending, timeline = :t, updatedAt = :now REMOVE volunteerId, pickupDeadline',
        ConditionExpression: '#s = :accepted AND volunteerId = :v',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: {
          ':pending': 'pending',
          ':accepted': 'accepted',
          ':v': volunteerId,
          ':t': JSON.stringify(timeline),
          ':now': new Date().toISOString(),
        },
      }),
    );
    return true;
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) return false;
    throw err;
  }
}
