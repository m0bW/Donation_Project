/**
 * Read views that match the local server's responses field for field, so the website can use either
 * backend without knowing which one it talks to (src/lib/api.aws.ts).
 *
 * - getMe: the signed-in person, their volunteer profile, their homes and their trust summary.
 * - listListingsView: items with short-lived photo links (photos are private in S3).
 * - buildRequestDetail: one delivery as its donor, volunteer or home sees it.
 */
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { MAX_CUSTODY_ATTEMPTS } from '../../../shared/constants';
import type { TrustSummary } from '../../../shared/types';
import { type Caller, type DataClient, type ResolverEvent, getDataClient, listAll, unwrap } from '../shared/lambdaUtils';
import { openFlagCount, parseTimeline } from '../shared/trips';
import { getTripLambda } from './tracking';

const s3 = new S3Client({});
const PHOTO_LINK_SECONDS = 900;

export async function photoUrl(key: string): Promise<string | undefined> {
  const Bucket = process.env.MEDIA_BUCKET_NAME;
  if (!Bucket || !/^listings\/[^/]+\/[^/]+$/.test(key)) return undefined;
  try {
    return await getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: key }), { expiresIn: PHOTO_LINK_SECONDS });
  } catch {
    return undefined;
  }
}

interface ListingRow {
  id: string;
  owner?: string | null;
  photoKeys: (string | null)[];
  [key: string]: unknown;
}

/** A listing as anyone may see it: no owner field, plus photo links. */
export async function publicListing<T extends ListingRow>(row: T) {
  const { owner: _owner, ...rest } = row;
  const keys = (row.photoKeys ?? []).filter((k): k is string => typeof k === 'string');
  const photoUrls = (await Promise.all(keys.map(photoUrl))).filter((u): u is string => Boolean(u));
  return { ...rest, photoKeys: keys, photoUrls };
}

// --- Me ---------------------------------------------------------------------------------------

export async function getMeLambda(_event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const [user, volunteerProfile, organisations, approvals, requests] = await Promise.all([
    client.models.User.get({ id: caller.sub }).then((r) => unwrap(r, 'Load user')),
    client.models.VolunteerProfile.get({ id: caller.sub }).then((r) => unwrap(r, 'Load volunteer profile')),
    listAll((t) => client.models.Organisation.list({ filter: { ownerId: { eq: caller.sub } }, limit: 100, nextToken: t }), 'organisations'),
    listAll((t) => client.models.VolunteerApproval.list({ filter: { userId: { eq: caller.sub } }, limit: 200, nextToken: t }), 'approvals'),
    listAll((t) => client.models.Request.list({ filter: { volunteerId: { eq: caller.sub } }, limit: 500, nextToken: t }), 'requests'),
  ]);
  if (!user) return { user: null, needsProfile: true, groups: caller.groups };

  const homeNames = new Map<string, string>();
  for (const a of approvals.filter((x) => x.status === 'approved' && x.idChecked)) {
    const org = unwrap(await client.models.Organisation.get({ id: a.orgId }), 'Load organisation');
    homeNames.set(a.orgId, org?.name ?? 'A partner home');
  }
  // Cognito only lets confirmed emails sign in, so a signed-in person has always confirmed it.
  const trust: TrustSummary = {
    emailVerified: true,
    idCheckedBy: [...homeNames.values()],
    completedDeliveries: requests.filter((r) => r.status === 'delivered').length,
    confirmedHours: Math.floor(volunteerProfile?.hours ?? 0),
    activePickups: requests.filter((r) => r.status === 'accepted' || r.status === 'picked_up').length,
    openTripFlags: openFlagCount(requests, caller.sub),
  };
  // Groups in the token are the source of truth for roles (admin is never stored as self-assigned).
  const roles = [...new Set([...(user.roles ?? []).filter((r): r is string => Boolean(r)), ...caller.groups])];
  return {
    user: {
      ...user,
      roles,
      emailVerifiedAt: user.createdAt,
      lat: user.lat ?? undefined,
      lng: user.lng ?? undefined,
      addressPrivate: user.addressPrivate ?? undefined,
    },
    volunteerProfile: volunteerProfile ? { ...volunteerProfile, userId: caller.sub } : undefined,
    organisations,
    trust,
  };
}

// --- Homes ------------------------------------------------------------------------------------

/** What each person may see of the homes: admins everything, owners their own, everyone else approved ones. */
export function visibleHomes<T extends { ownerId: string; status?: string | null; verification?: unknown }>(rows: T[], caller: Caller | null) {
  if (caller?.groups.includes('admin')) return rows;
  return rows
    .filter((o) => o.status === 'approved' || (caller && o.ownerId === caller.sub))
    .map((o) => {
      if (caller && o.ownerId === caller.sub) return o;
      const checks = (typeof o.verification === 'string' ? JSON.parse(o.verification) : o.verification) as Record<string, unknown> | null | undefined;
      return { ...o, reviewedBy: undefined, rejectionReason: undefined, verification: checks ? { ...checks, checkedBy: '', note: undefined } : undefined };
    });
}

export async function listOrganisationsViewLambda(caller: Caller | null) {
  const client = await getDataClient();
  const rows = await listAll((t) => client.models.Organisation.list({ limit: 500, nextToken: t }), 'List homes');
  return visibleHomes(rows, caller);
}

// --- Listings ---------------------------------------------------------------------------------

/** scope "mine": the caller's own items in any state. Otherwise: items that are available or reserved. */
export async function listListingsViewLambda(event: ResolverEvent, caller: Caller | null) {
  const client = await getDataClient();
  const mine = event.arguments.scope === 'mine';
  if (mine && !caller) throw new Error('Unauthorized: sign in first.');
  const isAdmin = Boolean(caller?.groups.includes('admin'));
  const rows = await listAll(
    (t) =>
      mine
        ? client.models.Listing.list({ filter: { donorId: { eq: caller!.sub } }, limit: 500, nextToken: t })
        : client.models.Listing.list({ limit: 500, nextToken: t }),
    'List listings',
  );
  // Same rule as the local server: everyone sees items that are not removed or drafts; admins see all.
  const visible = mine ? rows : rows.filter((l) => isAdmin || (l.status !== 'removed' && (l.status !== 'draft' || l.donorId === caller?.sub)));
  const sorted = [...visible].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return Promise.all(sorted.map((row) => publicListing(row as unknown as ListingRow)));
}

// --- Requests ---------------------------------------------------------------------------------

type ParticipantRole = 'donor' | 'volunteer' | 'organisation';

interface RequestRecord {
  id: string;
  listingId: string;
  needItemId: string;
  orgId: string;
  donorId: string;
  volunteerId?: string | null;
  delivery?: string | null;
  status?: string | null;
  meetingPlace?: string | null;
  meetingTime?: string | null;
  attempts: number;
  timeline?: unknown;
  pickupDeadline?: string | null;
  createdAt: string;
}

/** One delivery as RequestDetailView (shared/types.ts), or null when the caller is not on it. */
export async function buildRequestDetail(client: DataClient, record: RequestRecord, caller: Caller) {
  const org = unwrap(await client.models.Organisation.get({ id: record.orgId }), 'Load organisation');
  let role: ParticipantRole | null = null;
  if (caller.sub === record.donorId) role = 'donor';
  else if (org && caller.sub === org.ownerId) role = 'organisation';
  else if (record.volunteerId && caller.sub === record.volunteerId) role = 'volunteer';
  if (!role) return null;

  const [listing, needItem, donor, volunteer] = await Promise.all([
    client.models.Listing.get({ id: record.listingId }).then((r) => unwrap(r, 'Load listing')),
    client.models.NeedItem.get({ id: record.needItemId }).then((r) => unwrap(r, 'Load need item')),
    client.models.User.get({ id: record.donorId }).then((r) => unwrap(r, 'Load donor')),
    record.volunteerId ? client.models.User.get({ id: record.volunteerId }).then((r) => unwrap(r, 'Load volunteer')) : Promise.resolve(null),
  ]);
  const need = needItem ? unwrap(await client.models.Need.get({ id: needItem.needId }), 'Load need') : null;

  // Exact address: the donor, or the assigned volunteer while carrying it (same rule as the local server).
  const canSeeAddress =
    caller.sub === record.donorId ||
    (caller.sub === record.volunteerId &&
      record.delivery === 'volunteer' &&
      (record.status === 'accepted' || record.status === 'picked_up'));
  const priv = canSeeAddress ? unwrap(await client.models.ListingPrivate.get({ id: record.listingId }), 'Load private address') : null;

  let trip;
  try {
    trip = (await getTripLambda({ arguments: { requestId: record.id } } as unknown as ResolverEvent, caller)).trip;
  } catch {
    trip = undefined;
  }
  const keys = (listing?.photoKeys ?? []).filter((k): k is string => typeof k === 'string');

  return {
    id: record.id,
    listingId: record.listingId,
    needItemId: record.needItemId,
    orgId: record.orgId,
    donorId: record.donorId,
    volunteerId: record.volunteerId ?? undefined,
    delivery: record.delivery === 'donor' ? 'donor' : 'volunteer',
    status: record.status ?? 'pending',
    meetingPlace: record.meetingPlace ?? undefined,
    meetingTime: record.meetingTime ?? undefined,
    attempts: record.attempts,
    attemptsRemaining: Math.max(0, MAX_CUSTODY_ATTEMPTS - record.attempts),
    locked: record.attempts >= MAX_CUSTODY_ATTEMPTS,
    timeline: parseTimeline(record.timeline),
    createdAt: record.createdAt,
    viewerRole: role,
    listingTitle: listing?.title ?? 'Donated item',
    listingCategory: listing?.category ?? needItem?.category ?? 'other',
    listingQuantity: listing?.quantity ?? 1,
    listingArea: listing?.area ?? 'Hyderabad',
    listingPhotoUrls: (await Promise.all(keys.map(photoUrl))).filter((u): u is string => Boolean(u)),
    orgName: org?.name ?? 'Organisation',
    orgArea: org?.area ?? 'Hyderabad',
    orgAddress: org?.address ?? '',
    needTitle: need?.title ?? needItem?.title ?? '',
    needItemTitle: needItem?.title ?? '',
    needItem,
    donorName: donor?.name ?? 'Donor',
    volunteerName: volunteer?.name ?? undefined,
    pickupDeadline: record.pickupDeadline ?? undefined,
    ...(priv ? { donorAddressPrivate: priv.addressPrivate ?? undefined, donorLat: priv.lat ?? undefined, donorLng: priv.lng ?? undefined } : {}),
    trip,
  };
}

export async function getRequestDetailViewLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const record = unwrap(await client.models.Request.get({ id: String(event.arguments.requestId ?? '') }), 'Load request');
  if (!record) throw new Error('Request not found.');
  const detail = await buildRequestDetail(client, record as unknown as RequestRecord, caller);
  if (!detail) throw new Error('Forbidden: only participants on this request can access it.');
  return detail;
}

/** Every delivery the caller is on (as donor, volunteer or home), newest first. */
export async function listMyRequestDetailsLambda(caller: Caller) {
  const client = await getDataClient();
  const [all, orgs] = await Promise.all([
    listAll((t) => client.models.Request.list({ limit: 500, nextToken: t }), 'List requests'),
    listAll((t) => client.models.Organisation.list({ filter: { ownerId: { eq: caller.sub } }, limit: 100, nextToken: t }), 'List organisations'),
  ]);
  const myOrgIds = new Set(orgs.map((o) => o.id));
  const mine = all
    .filter((r) => r.donorId === caller.sub || r.volunteerId === caller.sub || myOrgIds.has(r.orgId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const details = await Promise.all(mine.map((r) => buildRequestDetail(client, r as unknown as RequestRecord, caller)));
  return details.filter((d) => d !== null);
}
