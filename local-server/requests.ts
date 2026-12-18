import crypto from 'node:crypto';
import {
  canViewDonorPrivateAddress,
  canVolunteerAcceptDeliveries,
  stripSensitiveRequestFields,
  type MyRequestDetail,
} from '../shared/requests';
import { sanitizeListingForPublic } from '../shared/matching';
import type { Request as DonationRequest, User } from '../shared/types';
import { notify } from './notifications';
import { emitRequestEvent } from './requestEvents';
import { pickupDeadlineFrom, pickupTimeoutMinutes } from './timeouts';
import type { DatabaseState, LocalStore } from './store';

export class AtomicHttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'AtomicHttpError';
    this.status = status;
  }
}

const storeLocks = new WeakMap<LocalStore, Promise<void>>();

/**
 * Serializes conditional read-check-write transactions per LocalStore instance,
 * mirroring DynamoDB ConditionExpression atomicity even across async steps.
 */
export async function withStoreLock<T>(store: LocalStore, fn: () => Promise<T> | T): Promise<T> {
  const prev = storeLocks.get(store) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  storeLocks.set(store, prev.then(() => current));

  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function buildRequestDetailForViewer(
  request: DonationRequest,
  state: DatabaseState,
  viewer?: User,
): MyRequestDetail {
  const listing = state.listings.find((l) => l.id === request.listingId);
  const needItem = state.needItems.find((ni) => ni.id === request.needItemId);
  const need = needItem ? state.needs.find((n) => n.id === needItem.needId) : undefined;
  const org = state.organisations.find((o) => o.id === request.orgId);
  const donor = state.users.find((u) => u.id === request.donorId);

  const safeListing = listing
    ? sanitizeListingForPublic(listing)
    : {
        id: request.listingId,
        donorId: request.donorId,
        photoKeys: [],
        category: needItem?.category ?? 'clothes',
        condition: 'good' as const,
        quantity: 0,
        title: 'Listing unavailable',
        description: '',
        area: org?.area ?? 'Hyderabad',
        status: 'removed' as const,
        createdAt: request.createdAt,
      };

  const detail: MyRequestDetail = {
    request: stripSensitiveRequestFields(request),
    listing: safeListing,
    needItem,
    need,
    organisation: org
      ? {
          id: org.id,
          name: org.name,
          area: org.area,
          status: org.status,
          address: org.address,
        }
      : undefined,
  };

  if (canViewDonorPrivateAddress({ request, viewer })) {
    const addr = listing?.addressPrivate ?? donor?.addressPrivate;
    if (addr) {
      detail.donorPickupAddress = addr;
    }
    if (
      listing &&
      typeof listing.lat === 'number' &&
      typeof listing.lng === 'number'
    ) {
      detail.donorCoords = { lat: listing.lat, lng: listing.lng };
    }
  }

  return detail;
}

export async function reserveListingAtomically(params: {
  store: LocalStore;
  actor: User;
  listingId: string;
  needItemId: string;
  delivery?: 'donor' | 'volunteer';
  meetingPlace?: string;
  meetingTime?: string;
  artificialDelayMs?: number;
}) {
  return withStoreLock(params.store, async () => {
    const { actor } = params;
    if (!actor.roles.includes('organisation')) {
      throw new AtomicHttpError(403, 'Only organisation accounts can reserve donor listings.');
    }

    const state = params.store.getState();
    const needItem = state.needItems.find((ni) => ni.id === params.needItemId);
    if (!needItem) {
      throw new AtomicHttpError(404, 'Need item not found.');
    }
    const need = state.needs.find((n) => n.id === needItem.needId);
    const org = state.organisations.find((o) => o.id === needItem.orgId);
    if (!need || !org) {
      throw new AtomicHttpError(404, 'Parent need or organisation not found.');
    }
    if (org.ownerId !== actor.id) {
      throw new AtomicHttpError(403, 'You do not own this organisation.');
    }
    if (org.status !== 'approved') {
      throw new AtomicHttpError(403, 'Unapproved organisations cannot reserve listings or create requests.');
    }
    if (need.status !== 'open') {
      throw new AtomicHttpError(400, 'Only open needs can reserve listings.');
    }

    const listing = state.listings.find((l) => l.id === params.listingId);
    if (!listing || listing.status === 'removed') {
      throw new AtomicHttpError(404, 'Listing not found.');
    }
    if (listing.category !== needItem.category) {
      throw new AtomicHttpError(400, `Category mismatch: listing is ${listing.category}, need is ${needItem.category}.`);
    }

    if (params.artificialDelayMs && params.artificialDelayMs > 0) {
      await new Promise((r) => setTimeout(r, params.artificialDelayMs));
    }

    // Conditional write guard (mirrors DynamoDB ConditionExpression: status = 'available')
    if (listing.status !== 'available') {
      throw new AtomicHttpError(409, 'Listing is no longer available (already reserved or donated).');
    }

    // The donor decides how the item travels; the organisation's choice only fills a gap.
    const delivery = listing.deliveryPreference ?? params.delivery ?? 'volunteer';
    const now = new Date().toISOString();
    listing.status = 'reserved';
    needItem.quantityPledged += listing.quantity;

    const newRequest: DonationRequest = {
      id: `req-${crypto.randomUUID()}`,
      listingId: listing.id,
      needItemId: needItem.id,
      orgId: org.id,
      donorId: listing.donorId,
      delivery,
      status: 'pending',
      meetingPlace: params.meetingPlace?.trim() || (delivery === 'donor' ? org.address : undefined),
      meetingTime: params.meetingTime?.trim() || listing.pickupSlot,
      attempts: 0,
      timeline: [
        {
          status: 'pending',
          at: now,
          actorRole: 'organisation',
          note:
            delivery === 'volunteer'
              ? `Reserved by ${org.name}; waiting for 18+ volunteer pickup`
              : `Reserved by ${org.name} for donor self-delivery`,
        },
      ],
      createdAt: now,
    };

    state.requests.unshift(newRequest);
    params.store.save();
    notify(params.store, [listing.donorId], {
      kind: 'reserved',
      title: `${org.name} reserved your ${listing.title}`,
      body: delivery === 'volunteer' ? 'An 18+ volunteer will collect it. You will get a pickup code.' : `Please take it to ${org.address}.`,
      link: `/requests/${newRequest.id}`,
    });

    return {
      request: stripSensitiveRequestFields(newRequest),
      listing: sanitizeListingForPublic(listing),
      needItem,
    };
  });
}

export async function acceptDeliveryRequestAtomically(params: {
  store: LocalStore;
  actor: User;
  requestId: string;
  artificialDelayMs?: number;
  pickupTimeoutMinutes?: number;
}) {
  return withStoreLock(params.store, async () => {
    const { actor } = params;
    if (!actor.roles.includes('volunteer')) {
      throw new AtomicHttpError(403, 'Only accounts with the volunteer role can claim deliveries.');
    }

    const state = params.store.getState();
    const volunteerProfile = state.volunteerProfiles.find((vp) => vp.userId === actor.id);
    if (!volunteerProfile || !actor.adultConfirmed || !volunteerProfile.adultConfirmed18Plus) {
      throw new AtomicHttpError(403, 'Volunteer 18+ profile confirmation is required before claiming deliveries.');
    }
    if (!canVolunteerAcceptDeliveries(volunteerProfile)) {
      throw new AtomicHttpError(
        403,
        'Your volunteer help mode must include "delivery" or "both" to accept delivery tasks.',
      );
    }

    const request = state.requests.find((r) => r.id === params.requestId);
    if (!request) {
      throw new AtomicHttpError(404, 'Delivery request not found.');
    }
    if (request.delivery !== 'volunteer') {
      throw new AtomicHttpError(400, 'This request is set for donor self-delivery, not volunteer pickup.');
    }

    if (params.artificialDelayMs && params.artificialDelayMs > 0) {
      await new Promise((r) => setTimeout(r, params.artificialDelayMs));
    }

    // Conditional write guard (mirrors DynamoDB ConditionExpression: status = 'pending' AND attribute_not_exists(volunteerId))
    if (request.status !== 'pending' || request.volunteerId) {
      throw new AtomicHttpError(409, 'Delivery request has already been claimed or is no longer pending.');
    }

    const now = new Date().toISOString();
    request.status = 'accepted';
    request.volunteerId = actor.id;
    request.pickupDeadline = pickupDeadlineFrom(new Date(now), pickupTimeoutMinutes(params.pickupTimeoutMinutes));
    request.timeline.push({
      status: 'accepted',
      at: now,
      actorRole: 'volunteer',
      note: `Accepted by ${actor.name} (18+ verified volunteer)`,
    });

    params.store.save();
    emitRequestEvent(request.id, 'request', { status: request.status, timeline: request.timeline });
    notify(params.store, [request.donorId, state.organisations.find((o) => o.id === request.orgId)?.ownerId], {
      kind: 'claimed',
      title: `${actor.name} will collect the item`,
      body: 'Open the handoff for the pickup code and chat.',
      link: `/requests/${request.id}`,
    });
    return buildRequestDetailForViewer(request, state, actor);
  });
}
