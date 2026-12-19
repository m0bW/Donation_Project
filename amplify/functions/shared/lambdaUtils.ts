import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import type { AppSyncIdentityCognito, AppSyncResolverEvent } from 'aws-lambda';
import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../../data/resource';

export type ResolverEvent = AppSyncResolverEvent<Record<string, unknown>>;
export type DataClient = ReturnType<typeof generateClient<Schema>>;

let clientPromise: Promise<DataClient> | undefined;

/** IAM-authorised Amplify Data client for use inside a Lambda resolver. */
export function getDataClient(): Promise<DataClient> {
  clientPromise ??= (async () => {
    const env = process.env as unknown as Parameters<typeof getAmplifyDataClientConfig>[0];
    const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
    Amplify.configure(resourceConfig, libraryOptions);
    return generateClient<Schema>();
  })();
  return clientPromise;
}

/**
 * Name of the operation being called. Amplify's generated resolvers send `{ typeName, fieldName, arguments,
 * identity, ... }` with no `info`; a direct AppSync Lambda resolver sends `info.fieldName` instead.
 */
export function operationName(event: ResolverEvent): string {
  const e = event as unknown as { fieldName?: string; info?: { fieldName?: string } };
  return e.fieldName ?? e.info?.fieldName ?? '';
}

export interface Caller {
  sub: string;
  username: string;
  groups: string[];
  /** Value Amplify Gen 2 stores in a model's `owner` field for this user. */
  ownerValue: string;
}

export function getCaller(event: ResolverEvent): Caller {
  const identity = event.identity as AppSyncIdentityCognito | null;
  if (!identity?.sub) {
    throw new Error('Unauthorized: sign in first.');
  }
  const claimGroups = (identity.claims as Record<string, unknown> | undefined)?.['cognito:groups'];
  const groups = identity.groups ?? (Array.isArray(claimGroups) ? (claimGroups as string[]) : []);
  return { sub: identity.sub, username: identity.username, groups, ownerValue: `${identity.sub}::${identity.username}` };
}

/**
 * Suspending someone stops new sign-ins, but a sign-in they already have stays valid for up to an hour.
 * Checking here makes the suspension count straight away. Signed-out callers have nothing to check.
 */
export async function refuseSuspended(event: ResolverEvent, client?: DataClient): Promise<void> {
  const sub = (event.identity as { sub?: string } | null)?.sub;
  if (!sub) return;
  const user = unwrap(await (client ?? (await getDataClient())).models.User.get({ id: sub }), 'Load user');
  if (user?.suspended) throw new Error('This account is suspended. Contact the Cape of Care team.');
}

export function requireGroup(caller: Caller, group: string): void {
  if (!caller.groups.includes(group)) {
    throw new Error(`Forbidden: requires the ${group} role.`);
  }
}

/** AWSJSON arguments may arrive as a string or as parsed JSON. */
export function jsonArg<T = unknown>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}

export function firstIssue(error: { issues: { message: string }[] }, fallback: string): string {
  return error.issues[0]?.message ?? fallback;
}

/** Throw on GraphQL errors from the data client, return data otherwise. */
export function unwrap<T>(res: { data: T; errors?: { message: string }[] }, what: string): T {
  if (res.errors?.length) {
    throw new Error(`${what} failed: ${res.errors[0].message}`);
  }
  return res.data;
}

export const MODERATION_TAG_KEY = 'capeofcare-moderation';
export const MODERATION_TAG_PASSED = 'passed';
export const LISTING_PHOTO_KEY = /^listings\/[^/]+\/[^/]+\.(jpe?g|png|webp)$/i;

/** Read every page of a data-client list query. */
export async function listAll<T>(
  fetchPage: (nextToken?: string | null) => Promise<{ data: T[]; nextToken?: string | null; errors?: { message: string }[] }>,
  what: string,
): Promise<T[]> {
  const all: T[] = [];
  let nextToken: string | null | undefined;
  do {
    const res = await fetchPage(nextToken);
    if (res.errors?.length) throw new Error(`${what} failed: ${res.errors[0].message}`);
    all.push(...res.data);
    nextToken = res.nextToken;
  } while (nextToken);
  return all;
}
