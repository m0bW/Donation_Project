import { z } from 'zod';
import { HYDERABAD_LOCALITIES, type ItemCondition } from './constants';
import type {
  Listing,
  Need,
  NeedItem,
  NeedUrgency,
  Organisation,
  PublicListing,
} from './types';

export const MAX_MATCH_CANDIDATES = 20;
export const DEFAULT_MATCH_RADIUS_KM = 15;
export const MIN_MATCH_RADIUS_KM = 1;
export const MAX_MATCH_RADIUS_KM = 50;

const CONDITION_SCORE: Record<ItemCondition, number> = {
  new: 4,
  like_new: 3,
  good: 2,
  fair: 1,
};

const URGENCY_SCORE: Record<NeedUrgency, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

export type MatchSource = 'bedrock' | 'local-ai' | 'distance-fallback';

export interface ListingMatchCandidate {
  id: string;
  listing: PublicListing;
  distanceKm: number;
  deterministicReason: string;
}

export interface RankedListingMatch extends ListingMatchCandidate {
  rank: number;
  reason: string;
}

export interface MatchOrganisationSummary {
  id: string;
  name: string;
  area: string;
  status: Organisation['status'];
}

export interface NeedMatchCandidate {
  id: string;
  needItem: NeedItem;
  need: Need;
  organisation: MatchOrganisationSummary;
  remainingQuantity: number;
  distanceKm: number;
  deterministicReason: string;
}

export interface RankedNeedMatch extends NeedMatchCandidate {
  rank: number;
  reason: string;
}

export const matchRankingResponseSchema = z.object({
  rankings: z
    .array(
      z.object({
        id: z.string().min(1),
        reason: z.string().trim().min(4).max(160),
      }),
    )
    .min(1),
});

export type MatchRankingResponse = z.infer<typeof matchRankingResponseSchema>;

export function clampRadiusKm(raw?: number): number {
  if (typeof raw !== 'number' || Number.isNaN(raw)) {
    return DEFAULT_MATCH_RADIUS_KM;
  }
  return Math.min(MAX_MATCH_RADIUS_KM, Math.max(MIN_MATCH_RADIUS_KM, raw));
}

export function resolveLocalityCoords(
  area: string,
  lat?: number,
  lng?: number,
): { lat: number; lng: number } {
  if (typeof lat === 'number' && Number.isFinite(lat) && typeof lng === 'number' && Number.isFinite(lng)) {
    return { lat, lng };
  }
  return HYDERABAD_LOCALITIES[area] ?? HYDERABAD_LOCALITIES.Madhapur;
}

/**
 * Great-circle distance in kilometers between two coordinates, rounded to 0.1 km.
 */
export function haversineDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const km = 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.round(km * 10) / 10;
}

export function getRemainingNeedQuantity(
  item: Pick<NeedItem, 'quantityWanted' | 'quantityPledged' | 'quantityReceived'>,
): number {
  // quantityPledged is cumulative (it already includes received items), so never subtract both.
  return Math.max(0, item.quantityWanted - Math.max(item.quantityPledged, item.quantityReceived));
}

export function sanitizeListingForPublic(listing: Listing): PublicListing {
  const { addressPrivate: _addr, lat: _lat, lng: _lng, ...safe } = listing;
  return safe;
}

function formatListingDeterministicReason(
  listing: PublicListing,
  distanceKm: number,
  remainingNeeded: number,
): string {
  const conditionLabel = listing.condition.replace('_', ' ');
  const qtyText =
    listing.quantity >= remainingNeeded
      ? `covers all ${remainingNeeded} needed`
      : `provides ${listing.quantity} of ${remainingNeeded} needed`;
  return `${distanceKm.toFixed(1)} km away in ${listing.area} • ${conditionLabel} ${listing.category} (${qtyText})`;
}

function formatNeedDeterministicReason(
  org: MatchOrganisationSummary,
  need: Need,
  remainingNeeded: number,
  distanceKm: number,
): string {
  return `${distanceKm.toFixed(1)} km to ${org.name} (${org.area}) • ${need.urgency} urgency, needs ${remainingNeeded}`;
}

export function filterListingCandidatesForNeedItem(params: {
  needItem: NeedItem;
  need: Need;
  organisation: Organisation;
  listings: Listing[];
  radiusKm?: number;
  maxCandidates?: number;
}): ListingMatchCandidate[] {
  const { needItem, need, organisation, listings } = params;
  if (organisation.status !== 'approved' || need.status !== 'open') {
    return [];
  }

  const remainingNeeded = getRemainingNeedQuantity(needItem);
  if (remainingNeeded <= 0) {
    return [];
  }

  const radiusKm = clampRadiusKm(params.radiusKm);
  const maxCandidates = Math.min(
    MAX_MATCH_CANDIDATES,
    Math.max(1, params.maxCandidates ?? MAX_MATCH_CANDIDATES),
  );
  const orgCoords = resolveLocalityCoords(organisation.area, organisation.lat, organisation.lng);

  const candidates: ListingMatchCandidate[] = [];
  for (const listing of listings) {
    if (listing.status !== 'available' || listing.category !== needItem.category) {
      continue;
    }
    const listingCoords = resolveLocalityCoords(listing.area, listing.lat, listing.lng);
    const distanceKm = haversineDistanceKm(orgCoords, listingCoords);
    if (distanceKm > radiusKm) {
      continue;
    }

    const publicListing = sanitizeListingForPublic(listing);
    candidates.push({
      id: publicListing.id,
      listing: publicListing,
      distanceKm,
      deterministicReason: formatListingDeterministicReason(publicListing, distanceKm, remainingNeeded),
    });
  }

  candidates.sort((a, b) => {
    if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
    const condDiff = CONDITION_SCORE[b.listing.condition] - CONDITION_SCORE[a.listing.condition];
    if (condDiff !== 0) return condDiff;
    return b.listing.quantity - a.listing.quantity;
  });

  return candidates.slice(0, maxCandidates);
}

export function filterNeedCandidatesForListing(params: {
  listing: Listing;
  needs: Need[];
  needItems: NeedItem[];
  organisations: Organisation[];
  radiusKm?: number;
  maxCandidates?: number;
}): NeedMatchCandidate[] {
  const { listing, needs, needItems, organisations } = params;
  if (listing.status !== 'available') {
    return [];
  }

  const radiusKm = clampRadiusKm(params.radiusKm);
  const maxCandidates = Math.min(
    MAX_MATCH_CANDIDATES,
    Math.max(1, params.maxCandidates ?? MAX_MATCH_CANDIDATES),
  );

  const orgById = new Map(organisations.map((o) => [o.id, o]));
  const needById = new Map(needs.map((n) => [n.id, n]));
  const listingCoords = resolveLocalityCoords(listing.area, listing.lat, listing.lng);

  const candidates: NeedMatchCandidate[] = [];
  for (const needItem of needItems) {
    if (needItem.category !== listing.category) {
      continue;
    }
    const need = needById.get(needItem.needId);
    const org = orgById.get(needItem.orgId);
    if (!need || !org || org.status !== 'approved' || need.status !== 'open') {
      continue;
    }
    const remainingQuantity = getRemainingNeedQuantity(needItem);
    if (remainingQuantity <= 0) {
      continue;
    }

    const orgCoords = resolveLocalityCoords(org.area, org.lat, org.lng);
    const distanceKm = haversineDistanceKm(listingCoords, orgCoords);
    if (distanceKm > radiusKm) {
      continue;
    }

    const orgSummary: MatchOrganisationSummary = {
      id: org.id,
      name: org.name,
      area: org.area,
      status: org.status,
    };
    candidates.push({
      id: needItem.id,
      needItem,
      need,
      organisation: orgSummary,
      remainingQuantity,
      distanceKm,
      deterministicReason: formatNeedDeterministicReason(orgSummary, need, remainingQuantity, distanceKm),
    });
  }

  candidates.sort((a, b) => {
    if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
    const urgDiff = URGENCY_SCORE[b.need.urgency] - URGENCY_SCORE[a.need.urgency];
    if (urgDiff !== 0) return urgDiff;
    return b.remainingQuantity - a.remainingQuantity;
  });

  return candidates.slice(0, maxCandidates);
}

/**
 * Builds a privacy-safe prompt payload for Amazon Bedrock Converse (`apac.amazon.nova-lite-v1:0`).
 * Never includes private donor addresses, exact coordinates, or personal identifiers.
 */
export function buildBedrockListingMatchPrompt(params: {
  needItem: NeedItem;
  need: Need;
  organisation: MatchOrganisationSummary;
  candidates: ListingMatchCandidate[];
}): string {
  const remainingNeeded = getRemainingNeedQuantity(params.needItem);
  const compactCandidates = params.candidates.slice(0, MAX_MATCH_CANDIDATES).map((c) => ({
    id: c.id,
    title: c.listing.title,
    description: c.listing.description,
    condition: c.listing.condition,
    quantity: c.listing.quantity,
    area: c.listing.area,
    distanceKm: c.distanceKm,
  }));

  return [
    'You are matching household donation listings to an approved charity need in Hyderabad.',
    'Rank the candidate listings from best fit to weakest fit based on item relevance, quantity fit, condition, and shorter distanceKm.',
    'Return ONLY valid JSON matching: {"rankings":[{"id":"<candidate_id>","reason":"<one concise sentence under 140 chars>"}]}',
    '',
    `Target Need (${params.need.urgency} urgency) for ${params.organisation.name} in ${params.organisation.area}:`,
    JSON.stringify({
      needTitle: params.need.title,
      itemTitle: params.needItem.title,
      category: params.needItem.category,
      remainingNeeded,
    }),
    '',
    'Candidates (max 20, privacy-redacted):',
    JSON.stringify(compactCandidates),
  ].join('\n');
}

export function buildBedrockNeedMatchPrompt(params: {
  listing: PublicListing;
  candidates: NeedMatchCandidate[];
}): string {
  const compactCandidates = params.candidates.slice(0, MAX_MATCH_CANDIDATES).map((c) => ({
    id: c.id,
    orgName: c.organisation.name,
    orgArea: c.organisation.area,
    needTitle: c.need.title,
    itemTitle: c.needItem.title,
    urgency: c.need.urgency,
    remainingNeeded: c.remainingQuantity,
    distanceKm: c.distanceKm,
  }));

  return [
    'You are matching a donor item listing to open charity needs in Hyderabad.',
    'Rank the candidate needs from best fit to weakest fit based on item relevance, urgency, quantity match, and shorter distanceKm.',
    'Return ONLY valid JSON matching: {"rankings":[{"id":"<candidate_id>","reason":"<one concise sentence under 140 chars>"}]}',
    '',
    'Donor Listing (privacy-redacted):',
    JSON.stringify({
      title: params.listing.title,
      description: params.listing.description,
      category: params.listing.category,
      condition: params.listing.condition,
      quantity: params.listing.quantity,
      area: params.listing.area,
    }),
    '',
    'Candidate Needs (max 20):',
    JSON.stringify(compactCandidates),
  ].join('\n');
}

function extractJsonPayload(raw: unknown): unknown {
  if (typeof raw !== 'string') {
    return raw;
  }
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const jsonText = fencedMatch ? fencedMatch[1].trim() : trimmed;
  return JSON.parse(jsonText);
}

/**
 * Validates AI JSON rankings with Zod and applies them over deterministic candidates.
 * Returns null when the AI output is invalid or contains zero matching candidate IDs,
 * allowing callers to fall back seamlessly to deterministic distance order.
 */
export function parseAndApplyAiRankings<T extends { id: string; deterministicReason: string }>(
  rawResponse: unknown,
  candidates: T[],
): (T & { rank: number; reason: string })[] | null {
  if (candidates.length === 0) return [];

  let parsedJson: unknown;
  try {
    parsedJson = extractJsonPayload(rawResponse);
  } catch {
    return null;
  }

  const validated = matchRankingResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    return null;
  }

  const byId = new Map(candidates.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const ranked: (T & { rank: number; reason: string })[] = [];

  for (const entry of validated.data.rankings) {
    if (seen.has(entry.id)) continue;
    const candidate = byId.get(entry.id);
    if (!candidate) continue;
    seen.add(entry.id);
    ranked.push({
      ...candidate,
      rank: ranked.length + 1,
      reason: entry.reason.replace(/\s+/g, ' ').trim(),
    });
  }

  if (ranked.length === 0) {
    return null;
  }

  // Append any valid candidates the model omitted in deterministic distance order
  for (const candidate of candidates) {
    if (seen.has(candidate.id)) continue;
    ranked.push({
      ...candidate,
      rank: ranked.length + 1,
      reason: candidate.deterministicReason,
    });
  }

  return ranked;
}

export function applyDeterministicDistanceOrder<T extends { deterministicReason: string }>(
  candidates: T[],
): (T & { rank: number; reason: string })[] {
  return candidates.map((c, idx) => ({
    ...c,
    rank: idx + 1,
    reason: c.deterministicReason,
  }));
}
