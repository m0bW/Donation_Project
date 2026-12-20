import {
  AdminAddUserToGroupCommand,
  AdminRemoveUserFromGroupCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { GetObjectTaggingCommand, S3Client } from '@aws-sdk/client-s3';
import { z } from 'zod';
import { computeImpactSummary } from '../../../shared/impact';
import { HYDERABAD_LOCALITIES, SELF_ASSIGNABLE_ROLES } from '../../../shared/constants';
import {
  areaSchema,
  createListingSchema,
  createNeedSchema,
  createOrganisationSchema,
  reviewOrganisationSchema,
  sendMessageSchema,
  updateNeedItemSchema,
  updateNeedPrioritySchema,
  updateSelfRolesSchema,
  verifyCodeSchema,
} from '../../../shared/schemas';
import {
  DELIVERY_HOURS_CREDIT,
  MAX_CUSTODY_ATTEMPTS,
  deriveCustodyCode,
  getCustodySecret,
  initCustodyHashes,
  verifyCustodyCodeHash,
} from '../../../shared/server/custody';
import {
  type Caller,
  type DataClient,
  LISTING_PHOTO_KEY,
  MODERATION_TAG_KEY,
  MODERATION_TAG_PASSED,
  type ResolverEvent,
  firstIssue,
  getCaller,
  operationName,
  refuseSuspended,
  getDataClient,
  jsonArg,
  requireGroup,
  unwrap,
} from '../shared/lambdaUtils';
import { listAll } from '../shared/lambdaUtils';
import { parseTimeline } from '../shared/trips';
import { alertNearbyVolunteers } from './alerts';
import {
  attachHandoffPhotoLambda,
  geocodeAddressLambda,
  getTripLambda,
  getTripTrailLambda,
  listLiveTripsLambda,
  recordHandoffLambda,
  requireHandoffPhoto,
  resolveTripFlagLambda,
  setMyPinLambda,
  setOrganisationPinLambda,
  updateTripLocationLambda,
  withoutTrip,
} from './tracking';
import { getMeLambda, getRequestDetailViewLambda, listListingsViewLambda, listMyRequestDetailsLambda, listOrganisationsViewLambda } from './views';
import {
  acceptDeliveryRequestLambda,
  listDeliveryFeedLambda,
  reserveListingLambda,
  updateVolunteerProfileLambda,
} from './phase45';
import {
  bookSessionLambda,
  cancelBookingLambda,
  confirmBookingLambda,
  createSessionLambda,
  getPooledRouteLambda,
  issueCertificateLambda,
  listSessionBookingsLambda,
  listSessionsLambda,
  listVolunteerApprovalsLambda,
  requestVolunteerApprovalLambda,
  reviewVolunteerApprovalLambda,
} from './phase9';
import {
  cancelDeliveryLambda,
  createReportLambda,
  getHomeTasksLambda,
  notifyUsers,
  listNotificationsLambda,
  listOffersLambda,
  listReportsLambda,
  listStuckDeliveriesLambda,
  listUsersAdminLambda,
  markNotificationsReadLambda,
  releasePickupLambda,
  resolveReportLambda,
  respondToOfferLambda,
  setNeedStatusLambda,
  suspendUserLambda,
  unlockDeliveryLambda,
  updateListingLambda,
  updateMyProfileLambda,
  withdrawListingLambda,
} from './usability';

const cognito = new CognitoIdentityProviderClient({});
const s3 = new S3Client({});

const assignRolesSchema = updateSelfRolesSchema.extend({
  name: z.string().trim().min(2).max(80).optional(),
  area: areaSchema.optional(),
  adultConfirmed: z.literal(true, { errorMap: () => ({ message: 'You must confirm you are 18+.' }) }),
});

async function requireApprovedOrgOwner(client: DataClient, caller: Caller, orgId: string) {
  requireGroup(caller, 'organisation');
  const org = unwrap(await client.models.Organisation.get({ id: orgId }), 'Load organisation');
  if (!org) throw new Error('Organisation not found.');
  if (org.ownerId !== caller.sub) throw new Error('Forbidden: you do not own this organisation.');
  if (org.status !== 'approved') {
    throw new Error(`Forbidden: organisation status is '${org.status}'. Unapproved organisations cannot post needs.`);
  }
  return org;
}

// --- Flow 1 -------------------------------------------------------------------------------

async function assignSelfRoles(event: ResolverEvent, caller: Caller) {
  const raw = event.arguments;
  if (Array.isArray(raw.roles) && raw.roles.includes('admin')) {
    throw new Error('Forbidden: nobody can self-assign the admin role.');
  }
  const parsed = assignRolesSchema.safeParse(raw);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid role update'));
  const data = parsed.data;
  if (data.roles.includes('volunteer') && !data.volunteerHelpTypes?.length) {
    throw new Error('Volunteers must choose delivery, time, or both.');
  }

  const userPoolId = process.env.USER_POOL_ID;
  if (!userPoolId) throw new Error('USER_POOL_ID is not configured.');

  // Sync the three self-assignable Cognito groups. `admin` is never touched here.
  for (const role of SELF_ASSIGNABLE_ROLES) {
    const want = data.roles.includes(role);
    const has = caller.groups.includes(role);
    if (want && !has) {
      await cognito.send(new AdminAddUserToGroupCommand({ UserPoolId: userPoolId, Username: caller.username, GroupName: role }));
    } else if (!want && has) {
      await cognito.send(
        new AdminRemoveUserFromGroupCommand({ UserPoolId: userPoolId, Username: caller.username, GroupName: role }),
      );
    }
  }

  const client = await getDataClient();
  const roles = caller.groups.includes('admin') ? [...data.roles, 'admin'] : [...data.roles];
  const existing = unwrap(await client.models.User.get({ id: caller.sub }), 'Load user');
  let user;
  if (existing) {
    user = unwrap(
      await client.models.User.update({
        id: caller.sub,
        roles,
        ...(data.name ? { name: data.name } : {}),
        ...(data.area ? { area: data.area, ...HYDERABAD_LOCALITIES[data.area] } : {}),
      }),
      'Update user',
    );
  } else {
    if (!data.name || !data.area) throw new Error('Name and Hyderabad area are required the first time.');
    user = unwrap(
      await client.models.User.create({
        id: caller.sub,
        owner: caller.ownerValue,
        email: String((event.identity as { claims?: Record<string, unknown> })?.claims?.email ?? ''),
        roles,
        name: data.name,
        area: data.area,
        ...HYDERABAD_LOCALITIES[data.area],
        adultConfirmed: true,
      }),
      'Create user',
    );
  }

  let volunteerProfile = null;
  if (data.roles.includes('volunteer')) {
    const vp = unwrap(await client.models.VolunteerProfile.get({ id: caller.sub }), 'Load volunteer profile');
    const fields = {
      helpTypes: data.volunteerHelpTypes ?? vp?.helpTypes ?? ['delivery'],
      freeSlots: data.volunteerFreeSlots ?? vp?.freeSlots ?? ['sat_am'],
      skills: data.volunteerSkills ?? vp?.skills ?? [],
    };
    volunteerProfile = vp
      ? unwrap(await client.models.VolunteerProfile.update({ id: caller.sub, ...fields }), 'Update volunteer profile')
      : unwrap(
          await client.models.VolunteerProfile.create({
            id: caller.sub,
            owner: caller.ownerValue,
            userId: caller.sub,
            ...fields,
            hours: 0,
            adultConfirmed18Plus: true,
          }),
          'Create volunteer profile',
        );
  }

  // New groups apply after the client refreshes its tokens (fetchAuthSession({ forceRefresh: true })).
  return { user, volunteerProfile, refreshTokens: true };
}

async function registerOrganisation(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'organisation');
  const parsed = createOrganisationSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid organisation details'));

  const client = await getDataClient();
  const mine = unwrap(
    await client.models.Organisation.list({ filter: { ownerId: { eq: caller.sub } } }),
    'List organisations',
  );
  const active = mine.find((o) => o.status !== 'rejected');
  if (active) throw new Error(`You already registered ${active.name}. One organisation per staff account.`);

  const coords = HYDERABAD_LOCALITIES[parsed.data.area];
  const created = unwrap(
    await client.models.Organisation.create({
      ownerId: caller.sub,
      name: parsed.data.name,
      description: parsed.data.description,
      area: parsed.data.area,
      address: parsed.data.address,
      lat: coords.lat,
      lng: coords.lng,
      status: 'pending', // always: any client-supplied status is ignored
      adultStaffConfirmed: true,
      registrationType: parsed.data.registrationType,
      registrationNumber: parsed.data.registrationNumber,
      darpanId: parsed.data.darpanId || null,
    }),
    'Create organisation',
  );
  if (!created) throw new Error('Could not create organisation.');
  unwrap(
    await client.models.OrganisationPrivate.create({
      id: created.id,
      orgId: created.id,
      contactPhone: parsed.data.contactPhone,
      certificateKey: parsed.data.certificateKey,
    }),
    'Save private contact details',
  );
  const users = await listAll((t) => client.models.User.list({ limit: 500, nextToken: t }), 'users');
  await notifyUsers(
    client,
    users.filter((u) => u.roles.includes('admin')).map((u) => u.id),
    { kind: 'org_submitted', title: `${parsed.data.name} asked to join`, body: `${parsed.data.area}. Check the details and approve or reject.`, link: '/admin' },
  );
  return created;
}

async function reviewOrganisation(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'admin');
  const orgId = String(event.arguments.orgId ?? '');
  const parsed = reviewOrganisationSchema.safeParse(event.arguments);
  if (!orgId || !parsed.success) throw new Error('Invalid review payload.');
  const approving = parsed.data.status === 'approved';
  // Same rule as Cedar policy "home-checks-incomplete" (shared/policies/capeofcare.cedar).
  if (approving && !(parsed.data.certificateChecked && parsed.data.registrationChecked && parsed.data.phoneChecked)) {
    throw new Error('Forbidden: check the certificate, the registration number and the phone number before approving.');
  }
  const client = await getDataClient();
  const org = unwrap(await client.models.Organisation.get({ id: orgId }), 'Load organisation');
  // Same rule as Cedar policy "no-self-approval".
  if (org?.ownerId === caller.sub) throw new Error('Forbidden: you cannot approve your own home.');
  return unwrap(
    await client.models.Organisation.update({
      id: orgId,
      status: parsed.data.status,
      verification: approving
        ? JSON.stringify({
            certificateChecked: true,
            registrationChecked: true,
            phoneChecked: true,
            note: parsed.data.note,
            checkedBy: caller.sub,
            checkedAt: new Date().toISOString(),
          })
        : null,
      reviewedBy: caller.sub,
      reviewedAt: new Date().toISOString(),
      rejectionReason: parsed.data.status === 'rejected' ? parsed.data.rejectionReason || 'Verification incomplete' : null,
    }),
    'Review organisation',
  );
}

async function removeListing(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'admin');
  const client = await getDataClient();
  return unwrap(
    await client.models.Listing.update({ id: String(event.arguments.listingId), status: 'removed' }),
    'Remove listing',
  );
}

// --- Flow 3 -------------------------------------------------------------------------------

async function createNeedSecure(event: ResolverEvent, caller: Caller) {
  const parsed = createNeedSchema.safeParse({ ...event.arguments, items: jsonArg(event.arguments.items) });
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid need'));
  const client = await getDataClient();
  const org = await requireApprovedOrgOwner(client, caller, parsed.data.orgId);

  const need = unwrap(
    await client.models.Need.create({
      orgId: org.id,
      title: parsed.data.title,
      urgency: parsed.data.urgency,
      status: 'open',
      aiAssisted: parsed.data.aiAssisted ?? false,
    }),
    'Create need',
  );
  if (!need) throw new Error('Create need failed.');
  const items = [];
  for (const item of parsed.data.items) {
    items.push(
      unwrap(
        await client.models.NeedItem.create({
          needId: need.id,
          orgId: org.id,
          category: item.category,
          title: item.title,
          quantityWanted: item.quantityWanted,
          quantityPledged: 0,
          quantityReceived: 0,
        }),
        'Create need item',
      ),
    );
  }
  const alerted = await alertIfUrgent(client, org, need, parsed.data.items);
  return { need, items, alerted };
}

/** An urgent need alerts nearby volunteers once, so switching priority back and forth can't repeat it. */
async function alertIfUrgent(
  client: DataClient,
  org: Awaited<ReturnType<typeof requireApprovedOrgOwner>>,
  need: { id: string; title: string; urgency?: string | null; urgentAlertedAt?: string | null },
  items: { title: string; quantityWanted: number }[],
): Promise<number> {
  if (need.urgency !== 'high' || need.urgentAlertedAt) return 0;
  const alerted = await alertNearbyVolunteers(client, org, { homeName: org.name, homeArea: org.area, needTitle: need.title, items });
  if (alerted) {
    unwrap(await client.models.Need.update({ id: need.id, urgentAlertedAt: new Date().toISOString() }), 'Record alert');
  }
  return alerted;
}

/** Change the priority of a posted need. */
async function setNeedPriority(event: ResolverEvent, caller: Caller) {
  const parsed = updateNeedPrioritySchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid priority'));
  const client = await getDataClient();
  const existing = unwrap(await client.models.Need.get({ id: String(event.arguments.needId) }), 'Load need');
  if (!existing) throw new Error('Need not found.');
  const org = await requireApprovedOrgOwner(client, caller, existing.orgId);
  if (existing.status !== 'open') throw new Error('Only an open need can change priority.');

  const need = unwrap(await client.models.Need.update({ id: existing.id, urgency: parsed.data.urgency }), 'Update priority');
  if (!need) throw new Error('Update priority failed.');
  const items =
    need.urgency === 'high' && !need.urgentAlertedAt
      ? await listAll((t) => client.models.NeedItem.list({ filter: { needId: { eq: need.id } }, limit: 500, nextToken: t }), 'need items')
      : [];
  const alerted = await alertIfUrgent(client, org, need, items);
  return { need, alerted };
}

async function updateNeedItemSecure(event: ResolverEvent, caller: Caller) {
  const parsed = updateNeedItemSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid update'));
  const client = await getDataClient();
  const item = unwrap(await client.models.NeedItem.get({ id: String(event.arguments.id) }), 'Load need item');
  if (!item) throw new Error('Need item not found.');
  await requireApprovedOrgOwner(client, caller, item.orgId);
  if (parsed.data.quantityWanted !== undefined) {
    const floor = Math.max(item.quantityReceived, item.quantityPledged);
    if (parsed.data.quantityWanted < floor) throw new Error(`Wanted cannot go below ${floor}.`);
  }
  return unwrap(await client.models.NeedItem.update({ id: item.id, ...parsed.data }), 'Update need item');
}

// --- Flow 2 -------------------------------------------------------------------------------

async function photoPassedModeration(key: string): Promise<boolean> {
  const bucket = process.env.MEDIA_BUCKET_NAME;
  if (!bucket || !LISTING_PHOTO_KEY.test(key)) return false;
  try {
    const tags = await s3.send(new GetObjectTaggingCommand({ Bucket: bucket, Key: key }));
    return (tags.TagSet ?? []).some((t) => t.Key === MODERATION_TAG_KEY && t.Value === MODERATION_TAG_PASSED);
  } catch {
    return false;
  }
}

async function createListingSecure(event: ResolverEvent, caller: Caller) {
  requireGroup(caller, 'donor');
  const parsed = createListingSchema.safeParse(event.arguments);
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid listing'));

  for (const key of parsed.data.photoKeys) {
    if (!(await photoPassedModeration(key))) {
      throw new Error('Every photo must pass the safety check (analyzeListingPhoto) before it can be listed.');
    }
  }

  const client = await getDataClient();
  const user = unwrap(await client.models.User.get({ id: caller.sub }), 'Load user');
  if (!user) throw new Error('Finish your profile first (assignSelfRoles).');

  const listing = unwrap(
    await client.models.Listing.create({
      donorId: caller.sub,
      owner: caller.ownerValue,
      photoKeys: parsed.data.photoKeys,
      category: parsed.data.category,
      condition: parsed.data.condition,
      quantity: parsed.data.quantity,
      title: parsed.data.title,
      description: parsed.data.description,
      area: user.area,
      pickupSlot: parsed.data.pickupSlot,
      deliveryPreference: parsed.data.deliveryPreference,
      status: 'available',
      aiAssisted: parsed.data.aiAssisted ?? false,
    }),
    'Create listing',
  );
  if (!listing) throw new Error('Create listing failed.');

  // Item 2: "I can give this" — offer the item to one home's need; that home accepts or declines.
  const offerId = parsed.data.offerToNeedItemId;
  if (offerId) {
    const item = unwrap(await client.models.NeedItem.get({ id: offerId }), 'Load need item');
    const need = item ? unwrap(await client.models.Need.get({ id: item.needId }), 'Load need') : null;
    const org = item ? unwrap(await client.models.Organisation.get({ id: item.orgId }), 'Load organisation') : null;
    if (item && need?.status === 'open' && org?.status === 'approved' && item.category === listing.category) {
      await client.models.Listing.update({ id: listing.id, offeredToNeedItemId: item.id });
      await notifyUsers(client, [org.ownerId], {
        kind: 'offer_received',
        title: `${user.name} offered ${listing.quantity} × ${listing.title}`,
        body: `For "${item.title}". Accept or decline on your organisation page.`,
        link: '/org',
      });
    }
  }

  // Exact location lives in a separate owner-only record (revealed to the assigned volunteer in Flow 7).
  unwrap(
    await client.models.ListingPrivate.create({
      id: listing.id,
      listingId: listing.id,
      owner: caller.ownerValue,
      addressPrivate: parsed.data.addressPrivate || user.addressPrivate,
      lat: user.lat,
      lng: user.lng,
    }),
    'Create listing private details',
  );
  return listing;
}

// --- Flows 6 & 7: Chain of custody, participant-only chat & address reveal ---

type ParticipantRole = 'donor' | 'volunteer' | 'organisation';

async function loadParticipantContext(client: DataClient, requestId: string, callerSub: string) {
  const reqRecord = unwrap(await client.models.Request.get({ id: requestId }), 'Load request');
  if (!reqRecord) throw new Error('Request not found.');
  const org = unwrap(await client.models.Organisation.get({ id: reqRecord.orgId }), 'Load organisation');

  let role: ParticipantRole | null = null;
  if (callerSub === reqRecord.donorId) role = 'donor';
  else if (org && callerSub === org.ownerId) role = 'organisation';
  else if (reqRecord.volunteerId && callerSub === reqRecord.volunteerId) role = 'volunteer';

  if (!role) throw new Error('Forbidden: only participants on this request can access it.');
  return { reqRecord, org, role };
}

interface LambdaRequestRow {
  id: string;
  listingId: string;
  needItemId: string;
  orgId: string;
  donorId: string;
  delivery?: string | null;
  volunteerId?: string | null;
  status?: string | null;
  codeSalt?: string | null;
  pickupCodeHash?: string | null;
  deliveryCodeHash?: string | null;
  attempts: number;
  timeline?: unknown;
}

async function ensureLambdaCustodyInit(client: DataClient, reqRecord: LambdaRequestRow) {
  const delivery = reqRecord.delivery === 'donor' ? 'donor' : 'volunteer';
  if (reqRecord.codeSalt && reqRecord.deliveryCodeHash && (delivery !== 'volunteer' || reqRecord.pickupCodeHash)) {
    return reqRecord;
  }
  const init = initCustodyHashes(reqRecord.id, delivery, getCustodySecret());
  return unwrap(
    await client.models.Request.update({
      id: reqRecord.id,
      codeSalt: init.codeSalt,
      deliveryCodeHash: init.deliveryCodeHash,
      ...(init.pickupCodeHash ? { pickupCodeHash: init.pickupCodeHash } : {}),
      attempts: reqRecord.attempts ?? 0,
    }),
    'Initialize custody codes',
  );
}

async function getRequestDetailLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const requestId = String(event.arguments.requestId ?? '');
  const { reqRecord, org, role } = await loadParticipantContext(client, requestId, caller.sub);
  const listing = unwrap(await client.models.Listing.get({ id: reqRecord.listingId }), 'Load listing');
  const needItem = unwrap(await client.models.NeedItem.get({ id: reqRecord.needItemId }), 'Load need item');

  const canSeeAddress =
    caller.sub === reqRecord.donorId ||
    (caller.sub === reqRecord.volunteerId &&
      reqRecord.delivery === 'volunteer' &&
      (reqRecord.status === 'accepted' || reqRecord.status === 'picked_up'));

  const priv = canSeeAddress
    ? unwrap(await client.models.ListingPrivate.get({ id: reqRecord.listingId }), 'Load private address')
    : null;

  return {
    id: reqRecord.id,
    listingId: reqRecord.listingId,
    needItemId: reqRecord.needItemId,
    orgId: reqRecord.orgId,
    donorId: reqRecord.donorId,
    volunteerId: reqRecord.volunteerId ?? undefined,
    delivery: reqRecord.delivery,
    status: reqRecord.status,
    attempts: reqRecord.attempts,
    attemptsRemaining: Math.max(0, MAX_CUSTODY_ATTEMPTS - reqRecord.attempts),
    locked: reqRecord.attempts >= MAX_CUSTODY_ATTEMPTS,
    timeline: parseTimeline(reqRecord.timeline),
    viewerRole: role,
    listingTitle: listing?.title ?? 'Donated item',
    listingArea: listing?.area ?? 'Hyderabad',
    orgName: org?.name ?? 'Organisation',
    orgArea: org?.area ?? 'Hyderabad',
    orgAddress: org?.address ?? '',
    needItem,
    ...(priv ? { donorAddressPrivate: priv.addressPrivate, donorLat: priv.lat, donorLng: priv.lng } : {}),
  };
}

async function getRequestCodesLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const requestId = String(event.arguments.requestId ?? '');
  const { reqRecord, role } = await loadParticipantContext(client, requestId, caller.sub);
  const ensured = (await ensureLambdaCustodyInit(client, reqRecord)) ?? reqRecord;

  const secret = getCustodySecret();
  const out: { pickupCode?: string; deliveryCode?: string; locked: boolean; attemptsRemaining: number } = {
    locked: ensured.attempts >= MAX_CUSTODY_ATTEMPTS,
    attemptsRemaining: Math.max(0, MAX_CUSTODY_ATTEMPTS - ensured.attempts),
  };

  if (ensured.codeSalt) {
    if (ensured.delivery === 'volunteer') {
      if (role === 'donor' && ensured.status === 'accepted') {
        out.pickupCode = deriveCustodyCode(secret, ensured.id, ensured.codeSalt, 'pickup');
      }
      if (role === 'organisation' && (ensured.status === 'accepted' || ensured.status === 'picked_up')) {
        out.deliveryCode = deriveCustodyCode(secret, ensured.id, ensured.codeSalt, 'delivery');
      }
    } else if (role === 'organisation' && (ensured.status === 'pending' || ensured.status === 'accepted')) {
      out.deliveryCode = deriveCustodyCode(secret, ensured.id, ensured.codeSalt, 'delivery');
    }
  }
  return out;
}

/** Where the phone was when the code was entered (optional arguments on both verify mutations). */
function positionArg(event: ResolverEvent): { lat: number; lng: number; accuracy?: number } | undefined {
  const { lat, lng, accuracy } = event.arguments as { lat?: number | null; lng?: number | null; accuracy?: number | null };
  return typeof lat === 'number' && typeof lng === 'number' ? { lat, lng, accuracy: accuracy ?? undefined } : undefined;
}

async function verifyPickupCodeLambda(event: ResolverEvent, caller: Caller) {
  const parsed = verifyCodeSchema.safeParse({ code: event.arguments.code });
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Enter a 6-digit code.'));

  const client = await getDataClient();
  const requestId = String(event.arguments.requestId ?? '');
  const reqRecord = unwrap(await client.models.Request.get({ id: requestId }), 'Load request');
  if (!reqRecord) throw new Error('Request not found.');
  if (reqRecord.delivery !== 'volunteer') throw new Error('Self-delivery does not use a pickup code.');
  if (reqRecord.volunteerId !== caller.sub) throw new Error('Forbidden: only the assigned volunteer can verify pickup.');
  if (reqRecord.status !== 'accepted') throw new Error(`Cannot verify pickup in status '${reqRecord.status}'.`);
  if (reqRecord.attempts >= MAX_CUSTODY_ATTEMPTS) throw new Error('Maximum 5 verification attempts reached.');
  await requireHandoffPhoto(client, requestId, 'pickup');

  const ensured = (await ensureLambdaCustodyInit(client, reqRecord)) ?? reqRecord;
  const ok =
    Boolean(ensured.codeSalt && ensured.pickupCodeHash) &&
    verifyCustodyCodeHash(ensured.codeSalt!, 'pickup', parsed.data.code, ensured.pickupCodeHash!);

  if (!ok) {
    await client.models.Request.update({ id: ensured.id, attempts: ensured.attempts + 1 });
    throw new Error('Incorrect pickup code.');
  }

  const pickupNote = await recordHandoffLambda(client, ensured.id, 'pickup', positionArg(event));
  const fresh = unwrap(await client.models.Request.get({ id: ensured.id }), 'Reload request');
  const timeline = parseTimeline(fresh?.timeline ?? ensured.timeline);
  timeline.push({ status: 'picked_up', at: new Date().toISOString(), actorRole: 'volunteer', note: `Pickup code confirmed.${pickupNote}` });

  const picked = unwrap(
    await client.models.Request.update({
      id: ensured.id,
      status: 'picked_up',
      attempts: 0,
      timeline: JSON.stringify(timeline),
    }),
    'Confirm pickup',
  );
  const pickOrg = unwrap(await client.models.Organisation.get({ id: ensured.orgId }), 'Load organisation');
  await notifyUsers(client, [ensured.donorId, pickOrg?.ownerId], { kind: 'picked_up', title: 'Your item is on its way', link: `/requests/${ensured.id}` }, caller.sub);
  return picked;
}

async function verifyDeliveryCodeLambda(event: ResolverEvent, caller: Caller) {
  const parsed = verifyCodeSchema.safeParse({ code: event.arguments.code });
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Enter a 6-digit code.'));

  const client = await getDataClient();
  const requestId = String(event.arguments.requestId ?? '');
  const reqRecord = unwrap(await client.models.Request.get({ id: requestId }), 'Load request');
  if (!reqRecord) throw new Error('Request not found.');

  if (reqRecord.delivery === 'volunteer') {
    if (reqRecord.volunteerId !== caller.sub) throw new Error('Forbidden: only the assigned volunteer can confirm delivery.');
    if (reqRecord.status !== 'picked_up') throw new Error('Verify pickup code first.');
    await requireHandoffPhoto(client, requestId, 'delivery');
  } else {
    if (reqRecord.donorId !== caller.sub) throw new Error('Forbidden: only the donor can confirm self-delivery.');
    if (reqRecord.status !== 'pending' && reqRecord.status !== 'accepted') throw new Error('Invalid status for delivery.');
  }
  if (reqRecord.attempts >= MAX_CUSTODY_ATTEMPTS) throw new Error('Maximum 5 verification attempts reached.');

  const ensured = (await ensureLambdaCustodyInit(client, reqRecord)) ?? reqRecord;
  const ok =
    Boolean(ensured.codeSalt && ensured.deliveryCodeHash) &&
    verifyCustodyCodeHash(ensured.codeSalt!, 'delivery', parsed.data.code, ensured.deliveryCodeHash!);

  if (!ok) {
    await client.models.Request.update({ id: ensured.id, attempts: ensured.attempts + 1 });
    throw new Error('Incorrect delivery code.');
  }

  const dropNote = ensured.delivery === 'volunteer' ? await recordHandoffLambda(client, ensured.id, 'delivery', positionArg(event)) : '';
  const freshDrop = unwrap(await client.models.Request.get({ id: ensured.id }), 'Reload request');
  const timeline = parseTimeline(freshDrop?.timeline ?? ensured.timeline);
  timeline.push({
    status: 'delivered',
    at: new Date().toISOString(),
    actorRole: ensured.delivery === 'volunteer' ? 'volunteer' : 'donor',
    ...(dropNote ? { note: `Delivery code confirmed.${dropNote}` } : {}),
  });

  const updated = unwrap(
    await client.models.Request.update({
      id: ensured.id,
      status: 'delivered',
      attempts: 0,
      timeline: JSON.stringify(timeline),
    }),
    'Confirm delivery',
  );

  const listing = unwrap(await client.models.Listing.get({ id: ensured.listingId }), 'Load listing');
  if (listing) {
    await client.models.Listing.update({ id: listing.id, status: 'donated' });
  }
  const qty = listing?.quantity ?? 1;
  const needItem = unwrap(await client.models.NeedItem.get({ id: ensured.needItemId }), 'Load need item');
  if (needItem) {
    const nextReceived = needItem.quantityReceived + qty;
    await client.models.NeedItem.update({
      id: needItem.id,
      quantityReceived: nextReceived,
      quantityPledged: Math.max(needItem.quantityPledged, nextReceived),
    });
  }
  if (ensured.delivery === 'volunteer' && ensured.volunteerId) {
    const vp = unwrap(await client.models.VolunteerProfile.get({ id: ensured.volunteerId }), 'Load volunteer');
    if (vp) {
      await client.models.VolunteerProfile.update({ id: vp.id, hours: vp.hours + DELIVERY_HOURS_CREDIT });
    }
  }
  const dOrg = unwrap(await client.models.Organisation.get({ id: ensured.orgId }), 'Load organisation');
  await notifyUsers(
    client,
    [ensured.donorId, ensured.volunteerId, dOrg?.ownerId],
    { kind: 'delivered', title: `Delivered to ${dOrg?.name ?? 'the home'}`, body: 'Thank you for giving.', link: `/requests/${ensured.id}` },
    caller.sub,
  );

  return updated;
}

async function listRequestMessagesLambda(event: ResolverEvent, caller: Caller) {
  const client = await getDataClient();
  const requestId = String(event.arguments.requestId ?? '');
  await loadParticipantContext(client, requestId, caller.sub);
  const messages = unwrap(
    await client.models.Message.list({ filter: { requestId: { eq: requestId } } }),
    'List messages',
  );
  return [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function sendRequestMessageLambda(event: ResolverEvent, caller: Caller) {
  const parsed = sendMessageSchema.safeParse({ text: event.arguments.text });
  if (!parsed.success) throw new Error(firstIssue(parsed.error, 'Invalid message.'));
  const client = await getDataClient();
  const requestId = String(event.arguments.requestId ?? '');
  const { reqRecord, role } = await loadParticipantContext(client, requestId, caller.sub);
  if (reqRecord.status === 'cancelled') throw new Error('Request is cancelled.');

  const sent = unwrap(
    await client.models.Message.create({
      requestId,
      senderId: caller.sub,
      senderRole: role,
      text: parsed.data.text,
      createdAt: new Date().toISOString(),
    }),
    'Send message',
  );
  const chatOrg = unwrap(await client.models.Organisation.get({ id: reqRecord.orgId }), 'Load organisation');
  await notifyUsers(
    client,
    [reqRecord.donorId, reqRecord.volunteerId, chatOrg?.ownerId],
    { kind: 'message', title: 'New chat message', body: parsed.data.text.slice(0, 80), link: `/requests/${requestId}` },
    caller.sub,
  );
  return sent;
}

// --- Public ------------------------------------------------------------------------------

async function verifyCertificate(event: ResolverEvent) {
  const client = await getDataClient();
  const cert = unwrap(await client.models.Certificate.get({ id: String(event.arguments.id ?? '') }), 'Load certificate');
  // Only the three public fields ever leave this function.
  return cert ? { volunteerName: cert.volunteerName, hours: cert.hours, issuedAt: cert.issuedAt } : null;
}


async function getImpactSummary(event: ResolverEvent) {
  const client = await getDataClient();
  const includeDemo = event.arguments.includeDemo !== false;
  const [organisations, needs, needItems, listings, volunteerProfiles, users, requests] = await Promise.all([
    listAll((nextToken) => client.models.Organisation.list({ limit: 500, nextToken }), 'List organisations'),
    listAll((nextToken) => client.models.Need.list({ limit: 500, nextToken }), 'List needs'),
    listAll((nextToken) => client.models.NeedItem.list({ limit: 500, nextToken }), 'List need items'),
    listAll((nextToken) => client.models.Listing.list({ limit: 500, nextToken }), 'List listings'),
    listAll((nextToken) => client.models.VolunteerProfile.list({ limit: 500, nextToken }), 'List volunteer profiles'),
    listAll((nextToken) => client.models.User.list({ limit: 500, nextToken }), 'List users'),
    listAll((nextToken) => client.models.Request.list({ limit: 500, nextToken }), 'List requests'),
  ]);

  return computeImpactSummary(
    { organisations, needs, needItems, listings, volunteerProfiles, users, requests },
    { includeDemo },
  );
}

export const handler = async (event: ResolverEvent) => {
  await refuseSuspended(event);
  switch (operationName(event)) {
    case 'verifyCertificate':
      return verifyCertificate(event);
    case 'getImpactSummary':
      return getImpactSummary(event);
    case 'assignSelfRoles':
      return assignSelfRoles(event, getCaller(event));
    case 'registerOrganisation':
      return registerOrganisation(event, getCaller(event));
    case 'reviewOrganisation':
      return reviewOrganisation(event, getCaller(event));
    case 'removeListing':
      return removeListing(event, getCaller(event));
    case 'createNeedSecure':
      return createNeedSecure(event, getCaller(event));
    case 'updateNeedItemSecure':
      return updateNeedItemSecure(event, getCaller(event));
    case 'createListingSecure':
      return createListingSecure(event, getCaller(event));
    case 'listMyRequests':
      // Donor, assigned volunteer and the owning home all see the request. The trip inside each one has
      // already been filtered by the per-role rules (getTrip).
      return listMyRequestDetailsLambda(getCaller(event));
    case 'getMe':
      return getMeLambda(event, getCaller(event));
    case 'listOrganisationsView':
      return listOrganisationsViewLambda(event.identity && (event.identity as { sub?: string }).sub ? getCaller(event) : null);
    case 'listListingsView':
      return listListingsViewLambda(event, event.identity && (event.identity as { sub?: string }).sub ? getCaller(event) : null);
    case 'saveVolunteerProfile':
      return updateVolunteerProfileLambda(event, getCaller(event));
    case 'reserveListing':
      return reserveListingLambda(event, getCaller(event));
    case 'acceptDeliveryRequest':
      return acceptDeliveryRequestLambda(event, getCaller(event));
    case 'listDeliveryFeed':
      return listDeliveryFeedLambda(event, getCaller(event));
    case 'createSessionSecure':
      return createSessionLambda(event, getCaller(event));
    case 'listSessionsView':
      return listSessionsLambda(event, event.identity ? getCaller(event) : null);
    case 'requestVolunteerApproval':
      return requestVolunteerApprovalLambda(event, getCaller(event));
    case 'reviewVolunteerApproval':
      return reviewVolunteerApprovalLambda(event, getCaller(event));
    case 'bookSession':
      return bookSessionLambda(event, getCaller(event));
    case 'cancelBooking':
      return cancelBookingLambda(event, getCaller(event));
    case 'confirmBooking':
      return confirmBookingLambda(event, getCaller(event));
    case 'issueCertificate':
      return issueCertificateLambda(getCaller(event));
    case 'getHomeTasks':
      return getHomeTasksLambda(getCaller(event));
    case 'listMyNotifications':
      return listNotificationsLambda(getCaller(event));
    case 'markNotificationsRead':
      return markNotificationsReadLambda(event, getCaller(event));
    case 'updateMyProfile':
      return updateMyProfileLambda(event, getCaller(event));
    case 'updateListingSecure':
      return updateListingLambda(event, getCaller(event));
    case 'withdrawListing':
      return withdrawListingLambda(event, getCaller(event));
    case 'cancelDelivery':
      return cancelDeliveryLambda(event, getCaller(event));
    case 'releasePickup':
      return releasePickupLambda(event, getCaller(event));
    case 'unlockDelivery':
      return unlockDeliveryLambda(event, getCaller(event));
    case 'setNeedPriority':
      return setNeedPriority(event, getCaller(event));
    case 'setNeedStatus':
      return setNeedStatusLambda(event, getCaller(event));
    case 'listOffers':
      return listOffersLambda(getCaller(event));
    case 'respondToOffer':
      return respondToOfferLambda(event, getCaller(event));
    case 'createReportSecure':
      return createReportLambda(event, getCaller(event));
    case 'listReportsView':
      return listReportsLambda();
    case 'resolveReport':
      return resolveReportLambda(event, getCaller(event));
    case 'listUsersAdmin':
      return listUsersAdminLambda(event);
    case 'suspendUser':
      return suspendUserLambda(event, getCaller(event));
    case 'listStuckDeliveries':
      return listStuckDeliveriesLambda();
    case 'getPooledRoute':
      return getPooledRouteLambda(getCaller(event));
    case 'listVolunteerApprovalsView':
      return listVolunteerApprovalsLambda(getCaller(event));
    case 'listSessionBookings':
      return listSessionBookingsLambda(event, getCaller(event));
    case 'getRequestDetail':
      return getRequestDetailViewLambda(event, getCaller(event));
    case 'getRequestCodes':
      return getRequestCodesLambda(event, getCaller(event));
    case 'verifyPickupCode':
      return verifyPickupCodeLambda(event, getCaller(event));
    case 'verifyDeliveryCode':
      return verifyDeliveryCodeLambda(event, getCaller(event));
    case 'listRequestMessages':
      return listRequestMessagesLambda(event, getCaller(event));
    case 'sendRequestMessage':
      return sendRequestMessageLambda(event, getCaller(event));
    case 'updateTripLocation':
      return updateTripLocationLambda(event, getCaller(event));
    case 'getTrip':
      return getTripLambda(event, getCaller(event));
    case 'getTripTrail':
      return getTripTrailLambda(event, getCaller(event));
    case 'attachHandoffPhoto':
      return attachHandoffPhotoLambda(event, getCaller(event));
    case 'listLiveTrips':
      requireGroup(getCaller(event), 'admin');
      return listLiveTripsLambda();
    case 'resolveTripFlag':
      requireGroup(getCaller(event), 'admin');
      return resolveTripFlagLambda(event, getCaller(event));
    case 'setMyPin':
      return setMyPinLambda(event, getCaller(event));
    case 'setOrganisationPin':
      return setOrganisationPinLambda(event, getCaller(event));
    case 'geocodeAddress':
      getCaller(event);
      return geocodeAddressLambda(event);
    default:
      throw new Error(`Unknown operation ${operationName(event)}`);
  }
};
