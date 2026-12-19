import {
  haversineDistanceKm,
  resolveLocalityCoords,
  sanitizeListingForPublic,
  type MatchOrganisationSummary,
} from './matching';
import type {
  Listing,
  Need,
  NeedItem,
  Organisation,
  PublicListing,
  Request as DonationRequest,
  User,
  VolunteerProfile,
} from './types';
import { NEED_PRIORITY_RANK } from './constants';

export const DEFAULT_DELIVERY_MATCH_RADIUS_KM = 6;

export interface SafeRequestView {
  id: string;
  listingId: string;
  needItemId: string;
  orgId: string;
  donorId: string;
  delivery: DonationRequest['delivery'];
  volunteerId?: string;
  status: DonationRequest['status'];
  meetingPlace?: string;
  meetingTime?: string;
  attempts: number;
  timeline: DonationRequest['timeline'];
  createdAt: string;
}

export interface DeliveryFeedItem {
  request: SafeRequestView;
  listing: PublicListing;
  needItem: NeedItem;
  need: Need;
  organisation: MatchOrganisationSummary & { address: string };
  distanceKm: number;
  areaMatch: boolean;
  slotMatch: boolean;
}

export interface MyRequestDetail {
  request: SafeRequestView;
  listing: PublicListing;
  needItem?: NeedItem;
  need?: Need;
  organisation?: MatchOrganisationSummary & { address: string };
  donorPickupAddress?: string;
  donorCoords?: { lat: number; lng: number };
}

export function stripSensitiveRequestFields(request: DonationRequest): SafeRequestView {
  const {
    pickupCodeHash: _p,
    deliveryCodeHash: _d,
    codeSalt: _s,
    timeoutScheduleName: _t,
    ...safe
  } = request;
  return safe;
}

export function canVolunteerAcceptDeliveries(profile?: VolunteerProfile | null): boolean {
  if (!profile || !profile.adultConfirmed18Plus) return false;
  return profile.helpTypes.includes('delivery') || profile.helpTypes.includes('both');
}

export function canViewDonorPrivateAddress(params: {
  request: Pick<DonationRequest, 'donorId' | 'volunteerId' | 'status'>;
  viewer?: Pick<User, 'id' | 'roles'> | null;
}): boolean {
  const { request, viewer } = params;
  if (!viewer) return false;
  if (viewer.id === request.donorId) return true;
  if (
    request.volunteerId &&
    viewer.id === request.volunteerId &&
    (request.status === 'accepted' || request.status === 'picked_up')
  ) {
    return true;
  }
  return false;
}

export function buildDeliveryFeed(params: {
  volunteerUser: Pick<User, 'id' | 'area' | 'lat' | 'lng'>;
  volunteerProfile: VolunteerProfile;
  requests: DonationRequest[];
  listings: Listing[];
  needs: Need[];
  needItems: NeedItem[];
  organisations: Organisation[];
  radiusKm?: number;
  includeUnmatched?: boolean;
}): DeliveryFeedItem[] {
  const {
    volunteerUser,
    volunteerProfile,
    requests,
    listings,
    needs,
    needItems,
    organisations,
  } = params;
  const radiusKm =
    typeof params.radiusKm === 'number' && Number.isFinite(params.radiusKm) && params.radiusKm >= 0
      ? params.radiusKm
      : DEFAULT_DELIVERY_MATCH_RADIUS_KM;

  const listingById = new Map(listings.map((l) => [l.id, l]));
  const needById = new Map(needs.map((n) => [n.id, n]));
  const needItemById = new Map(needItems.map((ni) => [ni.id, ni]));
  const orgById = new Map(organisations.map((o) => [o.id, o]));
  const volunteerCoords = resolveLocalityCoords(volunteerUser.area, volunteerUser.lat, volunteerUser.lng);

  const items: DeliveryFeedItem[] = [];

  for (const req of requests) {
    if (req.status !== 'pending' || req.delivery !== 'volunteer' || req.volunteerId) {
      continue;
    }
    const listing = listingById.get(req.listingId);
    const needItem = needItemById.get(req.needItemId);
    const org = orgById.get(req.orgId);
    const need = needItem ? needById.get(needItem.needId) : undefined;
    if (!listing || !needItem || !need || !org || org.status !== 'approved') {
      continue;
    }

    const listingCoords = resolveLocalityCoords(listing.area, listing.lat, listing.lng);
    const distanceKm = haversineDistanceKm(volunteerCoords, listingCoords);

    const exactAreaMatch =
      listing.area.toLowerCase() === volunteerUser.area.toLowerCase() ||
      org.area.toLowerCase() === volunteerUser.area.toLowerCase();
    const areaMatch = exactAreaMatch || distanceKm <= radiusKm;
    const slotMatch =
      !listing.pickupSlot || volunteerProfile.freeSlots.includes(listing.pickupSlot);

    if (!params.includeUnmatched && (!areaMatch || !slotMatch)) {
      continue;
    }

    items.push({
      request: stripSensitiveRequestFields(req),
      listing: sanitizeListingForPublic(listing),
      needItem,
      need,
      organisation: {
        id: org.id,
        name: org.name,
        area: org.area,
        status: org.status,
        address: org.address,
      },
      distanceKm,
      areaMatch,
      slotMatch,
    });
  }

  items.sort((a, b) => {
    const aBoth = a.areaMatch && a.slotMatch ? 1 : 0;
    const bBoth = b.areaMatch && b.slotMatch ? 1 : 0;
    if (aBoth !== bBoth) return bBoth - aBoth;
    // Among pickups that suit the volunteer equally, the home's urgent needs come first, then the nearest.
    const byPriority = (NEED_PRIORITY_RANK[a.need.urgency] ?? 1) - (NEED_PRIORITY_RANK[b.need.urgency] ?? 1);
    if (byPriority !== 0) return byPriority;
    return a.distanceKm - b.distanceKm;
  });

  return items;
}
