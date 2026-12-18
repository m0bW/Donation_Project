import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { verifyCodeSchema } from '../../shared/schemas';
import {
  DELIVERY_HOURS_CREDIT,
  MAX_CUSTODY_ATTEMPTS,
  deriveCustodyCode,
  getCustodySecret,
  initCustodyHashes,
  verifyCustodyCodeHash,
} from '../../shared/server/custody';
import type {
  CustodyCodesResponse,
  Organisation,
  Request as DonationRequest,
  RequestDetailView,
  RequestParticipantRole,
  User,
} from '../../shared/types';
import { type AuthenticatedRequest, requireAuth } from '../auth';
import { emitRequestEvent } from '../requestEvents';
import type { DatabaseState, LocalStore } from '../store';
import { signMediaUrl } from './listings';

function fail(res: Response, status: number, error: string, extra: Record<string, unknown> = {}) {
  res.status(status).json({ error, ...extra });
}

export function getParticipantRole(
  reqRecord: DonationRequest,
  org: Organisation | undefined,
  userId: string,
): RequestParticipantRole | null {
  if (userId === reqRecord.donorId) return 'donor';
  if (org && userId === org.ownerId) return 'organisation';
  if (reqRecord.volunteerId && userId === reqRecord.volunteerId) return 'volunteer';
  return null;
}

export function ensureCustodyInitialized(reqRecord: DonationRequest, store: LocalStore): void {
  const needsInit =
    !reqRecord.codeSalt ||
    !reqRecord.deliveryCodeHash ||
    (reqRecord.delivery === 'volunteer' && !reqRecord.pickupCodeHash);
  if (!needsInit) return;

  const initialized = initCustodyHashes(reqRecord.id, reqRecord.delivery, getCustodySecret());
  reqRecord.codeSalt = initialized.codeSalt;
  reqRecord.deliveryCodeHash = initialized.deliveryCodeHash;
  reqRecord.pickupCodeHash = initialized.pickupCodeHash;
  reqRecord.attempts = reqRecord.attempts ?? 0;
  store.save();
}

export function presentRequestDetail(
  state: DatabaseState,
  reqRecord: DonationRequest,
  caller: User,
  viewerRole: RequestParticipantRole,
): RequestDetailView {
  const listing = state.listings.find((l) => l.id === reqRecord.listingId);
  const needItem = state.needItems.find((ni) => ni.id === reqRecord.needItemId);
  const need = needItem ? state.needs.find((n) => n.id === needItem.needId) : undefined;
  const org = state.organisations.find((o) => o.id === reqRecord.orgId);
  const donor = state.users.find((u) => u.id === reqRecord.donorId);
  const volunteer = reqRecord.volunteerId ? state.users.find((u) => u.id === reqRecord.volunteerId) : undefined;

  const canSeeExactDonorAddress =
    caller.id === reqRecord.donorId ||
    (Boolean(reqRecord.volunteerId) &&
      caller.id === reqRecord.volunteerId &&
      reqRecord.delivery === 'volunteer' &&
      (reqRecord.status === 'accepted' || reqRecord.status === 'picked_up'));

  const donorAddressPrivate = canSeeExactDonorAddress
    ? listing?.addressPrivate ?? donor?.addressPrivate
    : undefined;
  const donorLat = canSeeExactDonorAddress ? listing?.lat ?? donor?.lat : undefined;
  const donorLng = canSeeExactDonorAddress ? listing?.lng ?? donor?.lng : undefined;

  return {
    id: reqRecord.id,
    listingId: reqRecord.listingId,
    needItemId: reqRecord.needItemId,
    orgId: reqRecord.orgId,
    donorId: reqRecord.donorId,
    volunteerId: reqRecord.volunteerId,
    delivery: reqRecord.delivery,
    status: reqRecord.status,
    meetingPlace: reqRecord.meetingPlace,
    meetingTime: reqRecord.meetingTime,
    attempts: reqRecord.attempts,
    attemptsRemaining: Math.max(0, MAX_CUSTODY_ATTEMPTS - reqRecord.attempts),
    locked: reqRecord.attempts >= MAX_CUSTODY_ATTEMPTS,
    timeline: reqRecord.timeline,
    createdAt: reqRecord.createdAt,
    viewerRole,
    listingTitle: listing?.title ?? 'Donated item',
    listingCategory: listing?.category ?? needItem?.category ?? 'clothes',
    listingQuantity: listing?.quantity ?? 1,
    listingArea: listing?.area ?? donor?.area ?? 'Hyderabad',
    listingPhotoUrls: listing ? listing.photoKeys.map((k) => signMediaUrl(k)) : [],
    orgName: org?.name ?? 'Verified Organisation',
    orgArea: org?.area ?? 'Hyderabad',
    orgAddress: org?.address ?? '',
    needTitle: need?.title ?? 'Organisation need',
    needItemTitle: needItem?.title ?? 'Items',
    needItem: needItem ?? {
      id: reqRecord.needItemId,
      needId: need?.id ?? '',
      orgId: reqRecord.orgId,
      category: listing?.category ?? 'clothes',
      title: 'Items',
      quantityWanted: listing?.quantity ?? 1,
      quantityPledged: 0,
      quantityReceived: 0,
    },
    donorName: donor?.name ?? 'Donor',
    volunteerName: volunteer?.name,
    ...(donorAddressPrivate !== undefined ? { donorAddressPrivate } : {}),
    ...(donorLat !== undefined ? { donorLat } : {}),
    ...(donorLng !== undefined ? { donorLng } : {}),
  };
}

function completeDelivery(state: DatabaseState, reqRecord: DonationRequest, actorRole: RequestParticipantRole) {
  const now = new Date().toISOString();
  reqRecord.status = 'delivered';
  reqRecord.attempts = 0;

  const listing = state.listings.find((l) => l.id === reqRecord.listingId);
  if (listing) {
    listing.status = 'donated';
  }

  const deliveredQty = listing?.quantity ?? 1;
  const needItem = state.needItems.find((ni) => ni.id === reqRecord.needItemId);
  if (needItem) {
    needItem.quantityReceived += deliveredQty;
    if (needItem.quantityPledged < needItem.quantityReceived) {
      needItem.quantityPledged = needItem.quantityReceived;
    }

    const need = state.needs.find((n) => n.id === needItem.needId);
    if (need) {
      const siblingItems = state.needItems.filter((ni) => ni.needId === need.id);
      if (siblingItems.length > 0 && siblingItems.every((ni) => ni.quantityReceived >= ni.quantityWanted)) {
        need.status = 'fulfilled';
      }
    }
  }

  if (reqRecord.delivery === 'volunteer' && reqRecord.volunteerId) {
    const vp = state.volunteerProfiles.find((v) => v.userId === reqRecord.volunteerId);
    if (vp) {
      vp.hours = Number((vp.hours + DELIVERY_HOURS_CREDIT).toFixed(2));
    }
  }

  reqRecord.timeline.push({
    status: 'delivered',
    at: now,
    actorRole,
    note: `Verified delivery of ${deliveredQty} item${deliveredQty === 1 ? '' : 's'} with delivery code.`,
  });
}

export function registerCustodyRoutes(app: Express, store: LocalStore, options: { enableDemoSwitch?: boolean } = {}) {
  // Dev-only helper so reviewers can try Flow 6 & 7 in the browser before Phase 4-5 merges.
  app.post('/api/dev/seed-sample-handoffs', requireAuth, (_req: AuthenticatedRequest, res) => {
    if (!options.enableDemoSwitch) {
      return fail(res, 403, 'Sample handoff creation is only enabled in local dev mode.');
    }
    const state = store.getState();
    const existing = state.requests.find((r) => r.id === 'demo-req-volunteer' || r.id === 'demo-req-self');
    if (existing) {
      return res.json({ created: 0, message: 'Sample handoffs already exist.' });
    }

    const now = new Date().toISOString();
    const volReqId = 'demo-req-volunteer';
    const volCustody = initCustodyHashes(volReqId, 'volunteer', getCustodySecret());
    const l1 = state.listings.find((l) => l.id === 'demo-listing-1');
    if (l1 && l1.status === 'available') l1.status = 'reserved';

    const selfReqId = 'demo-req-self';
    const selfCustody = initCustodyHashes(selfReqId, 'donor', getCustodySecret());
    const l5 = state.listings.find((l) => l.id === 'demo-listing-5');
    if (l5 && l5.status === 'available') l5.status = 'reserved';

    state.requests.push(
      {
        id: volReqId,
        listingId: 'demo-listing-1',
        needItemId: 'demo-ni-1',
        orgId: 'demo-org-1',
        donorId: 'demo-donor-1',
        delivery: 'volunteer',
        volunteerId: 'demo-vol-2',
        status: 'accepted',
        meetingPlace: 'Sneha Balala Nilayam gate, Madhapur',
        meetingTime: 'Saturday 10:00 AM',
        ...volCustody,
        timeline: [
          { status: 'pending', at: now, actorRole: 'organisation', note: 'Reserved notebooks for Sneha Balala Nilayam.' },
          { status: 'accepted', at: now, actorRole: 'volunteer', note: 'Meera Nair accepted the pickup.' },
        ],
        createdAt: now,
      },
      {
        id: selfReqId,
        listingId: 'demo-listing-5',
        needItemId: 'demo-ni-5',
        orgId: 'demo-org-2',
        donorId: 'demo-donor-1',
        delivery: 'donor',
        status: 'pending',
        meetingPlace: 'Asha Vidya Foundation reception, Secunderabad',
        meetingTime: 'Sunday 11:00 AM',
        ...selfCustody,
        timeline: [
          { status: 'pending', at: now, actorRole: 'organisation', note: 'Donor selected self-delivery to Secunderabad.' },
        ],
        createdAt: now,
      },
    );

    state.messages.push({
      id: `msg-${crypto.randomUUID()}`,
      requestId: volReqId,
      senderId: 'demo-org-owner-1',
      senderRole: 'organisation',
      text: 'Thank you Ananya and Meera! Gate security is open from 9:30 AM on Saturday.',
      createdAt: now,
    });

    store.save();
    res.status(201).json({ created: 2, requestIds: [volReqId, selfReqId] });
  });

  // List all requests the authenticated user participates in.
  app.get('/api/requests', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const caller = req.currentUser!;
    const result: RequestDetailView[] = [];

    for (const r of state.requests) {
      const org = state.organisations.find((o) => o.id === r.orgId);
      const role = getParticipantRole(r, org, caller.id);
      if (!role) continue;
      result.push(presentRequestDetail(state, r, caller, role));
    }

    result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ requests: result });
  });

  // Get detailed request view (strictly participant-only; conditional donor address).
  app.get('/api/requests/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const caller = req.currentUser!;
    const reqRecord = state.requests.find((r) => r.id === req.params.id);
    if (!reqRecord) return fail(res, 404, 'Request not found.');

    const org = state.organisations.find((o) => o.id === reqRecord.orgId);
    const role = getParticipantRole(reqRecord, org, caller.id);
    if (!role) return fail(res, 403, 'Forbidden: only participants on this request can view it.');

    res.json({ request: presentRequestDetail(state, reqRecord, caller, role) });
  });

  // Show the 6-digit code ONLY to the party responsible for displaying it.
  app.get('/api/requests/:id/codes', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const caller = req.currentUser!;
    const reqRecord = state.requests.find((r) => r.id === req.params.id);
    if (!reqRecord) return fail(res, 404, 'Request not found.');

    const org = state.organisations.find((o) => o.id === reqRecord.orgId);
    const role = getParticipantRole(reqRecord, org, caller.id);
    if (!role) return fail(res, 403, 'Forbidden: only participants on this request can view custody codes.');

    ensureCustodyInitialized(reqRecord, store);

    const secret = getCustodySecret();
    const response: CustodyCodesResponse = {
      locked: reqRecord.attempts >= MAX_CUSTODY_ATTEMPTS,
      attemptsRemaining: Math.max(0, MAX_CUSTODY_ATTEMPTS - reqRecord.attempts),
    };

    if (reqRecord.delivery === 'volunteer') {
      if (role === 'donor' && reqRecord.status === 'accepted' && reqRecord.codeSalt) {
        response.pickupCode = deriveCustodyCode(secret, reqRecord.id, reqRecord.codeSalt, 'pickup');
      }
      if (
        role === 'organisation' &&
        (reqRecord.status === 'accepted' || reqRecord.status === 'picked_up') &&
        reqRecord.codeSalt
      ) {
        response.deliveryCode = deriveCustodyCode(secret, reqRecord.id, reqRecord.codeSalt, 'delivery');
      }
    } else {
      // Self-delivery: organisation displays the delivery code to give to the donor.
      if (
        role === 'organisation' &&
        (reqRecord.status === 'pending' || reqRecord.status === 'accepted') &&
        reqRecord.codeSalt
      ) {
        response.deliveryCode = deriveCustodyCode(secret, reqRecord.id, reqRecord.codeSalt, 'delivery');
      }
    }

    res.json(response);
  });

  // Step 1 of volunteer delivery: assigned volunteer enters donor's pickup code.
  app.post('/api/requests/:id/verify-pickup', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = verifyCodeSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Enter a 6-digit code.');

    const state = store.getState();
    const caller = req.currentUser!;
    const reqRecord = state.requests.find((r) => r.id === req.params.id);
    if (!reqRecord) return fail(res, 404, 'Request not found.');

    if (reqRecord.delivery !== 'volunteer') {
      return fail(res, 400, 'Self-delivery requests do not use a volunteer pickup code.');
    }
    if (!reqRecord.volunteerId || reqRecord.volunteerId !== caller.id) {
      return fail(res, 403, 'Only the assigned volunteer can verify the pickup code.');
    }
    if (reqRecord.status !== 'accepted') {
      return fail(res, 409, `Cannot verify pickup while status is '${reqRecord.status}'.`);
    }
    if (reqRecord.attempts >= MAX_CUSTODY_ATTEMPTS) {
      return fail(res, 423, 'Maximum 5 verification attempts reached. Contact the organisation to reset or reassign.', {
        locked: true,
        attemptsRemaining: 0,
      });
    }

    ensureCustodyInitialized(reqRecord, store);
    const valid =
      Boolean(reqRecord.codeSalt && reqRecord.pickupCodeHash) &&
      verifyCustodyCodeHash(reqRecord.codeSalt!, 'pickup', parsed.data.code, reqRecord.pickupCodeHash!);

    if (!valid) {
      reqRecord.attempts += 1;
      store.save();
      const remaining = Math.max(0, MAX_CUSTODY_ATTEMPTS - reqRecord.attempts);
      const locked = reqRecord.attempts >= MAX_CUSTODY_ATTEMPTS;
      emitRequestEvent(reqRecord.id, 'request', {
        status: reqRecord.status,
        attempts: reqRecord.attempts,
        attemptsRemaining: remaining,
        locked,
      });
      return fail(
        res,
        locked ? 423 : 400,
        locked
          ? 'Incorrect code. Maximum 5 attempts reached; verification is now locked.'
          : `Incorrect pickup code. ${remaining} attempt${remaining === 1 ? '' : 's'} left.`,
        { locked, attemptsRemaining: remaining },
      );
    }

    reqRecord.status = 'picked_up';
    reqRecord.attempts = 0;
    reqRecord.timeline.push({
      status: 'picked_up',
      at: new Date().toISOString(),
      actorRole: 'volunteer',
      note: 'Volunteer confirmed pickup from donor using pickup code.',
    });
    store.save();

    const detail = presentRequestDetail(state, reqRecord, caller, 'volunteer');
    emitRequestEvent(reqRecord.id, 'request', {
      status: reqRecord.status,
      attempts: reqRecord.attempts,
      attemptsRemaining: MAX_CUSTODY_ATTEMPTS,
      locked: false,
      timeline: reqRecord.timeline,
    });
    res.json({ request: detail });
  });

  // Final custody handoff: assigned volunteer (after picked_up) or self-delivering donor (pending/accepted).
  app.post('/api/requests/:id/verify-delivery', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = verifyCodeSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Enter a 6-digit code.');

    const state = store.getState();
    const caller = req.currentUser!;
    const reqRecord = state.requests.find((r) => r.id === req.params.id);
    if (!reqRecord) return fail(res, 404, 'Request not found.');

    let actorRole: RequestParticipantRole;
    if (reqRecord.delivery === 'volunteer') {
      if (!reqRecord.volunteerId || reqRecord.volunteerId !== caller.id) {
        return fail(res, 403, 'Only the assigned volunteer can confirm delivery.');
      }
      if (reqRecord.status !== 'picked_up') {
        return fail(res, 409, `Verify the pickup code first (current status: '${reqRecord.status}').`);
      }
      actorRole = 'volunteer';
    } else {
      if (reqRecord.donorId !== caller.id) {
        return fail(res, 403, 'Only the donor can enter the self-delivery confirmation code.');
      }
      if (reqRecord.status !== 'pending' && reqRecord.status !== 'accepted') {
        return fail(res, 409, `Cannot verify delivery while status is '${reqRecord.status}'.`);
      }
      actorRole = 'donor';
    }

    if (reqRecord.attempts >= MAX_CUSTODY_ATTEMPTS) {
      return fail(res, 423, 'Maximum 5 verification attempts reached. Contact the organisation to resolve.', {
        locked: true,
        attemptsRemaining: 0,
      });
    }

    ensureCustodyInitialized(reqRecord, store);
    const valid =
      Boolean(reqRecord.codeSalt && reqRecord.deliveryCodeHash) &&
      verifyCustodyCodeHash(reqRecord.codeSalt!, 'delivery', parsed.data.code, reqRecord.deliveryCodeHash!);

    if (!valid) {
      reqRecord.attempts += 1;
      store.save();
      const remaining = Math.max(0, MAX_CUSTODY_ATTEMPTS - reqRecord.attempts);
      const locked = reqRecord.attempts >= MAX_CUSTODY_ATTEMPTS;
      emitRequestEvent(reqRecord.id, 'request', {
        status: reqRecord.status,
        attempts: reqRecord.attempts,
        attemptsRemaining: remaining,
        locked,
      });
      return fail(
        res,
        locked ? 423 : 400,
        locked
          ? 'Incorrect code. Maximum 5 attempts reached; verification is now locked.'
          : `Incorrect delivery code. ${remaining} attempt${remaining === 1 ? '' : 's'} left.`,
        { locked, attemptsRemaining: remaining },
      );
    }

    completeDelivery(state, reqRecord, actorRole);
    store.save();

    const detail = presentRequestDetail(state, reqRecord, caller, actorRole);
    emitRequestEvent(reqRecord.id, 'request', {
      status: reqRecord.status,
      attempts: reqRecord.attempts,
      attemptsRemaining: MAX_CUSTODY_ATTEMPTS,
      locked: false,
      timeline: reqRecord.timeline,
      needItem: detail.needItem,
    });
    res.json({ request: detail });
  });
}
