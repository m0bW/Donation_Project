/**
 * Flow 4 on AWS: same candidate filter (category + Hyderabad radius, max 20) and the same
 * rank-or-fall-back logic as the local server, with Bedrock as the ranker.
 */
import {
  MAX_MATCH_CANDIDATES,
  clampRadiusKm,
  filterListingCandidatesForNeedItem,
  filterNeedCandidatesForListing,
  getRemainingNeedQuantity,
  sanitizeListingForPublic,
} from '../../../shared/matching';
import type { Listing, Need, NeedItem, Organisation } from '../../../shared/types';
import { createBedrockMatchRanker, rankListingCandidates, rankNeedCandidates } from '../../../local-server/matching';
import { type ResolverEvent, getDataClient, listAll, unwrap } from '../shared/lambdaUtils';

async function loadAll() {
  const client = await getDataClient();
  const [needs, needItems, organisations, listings] = await Promise.all([
    listAll((t) => client.models.Need.list({ limit: 500, nextToken: t }), 'List needs'),
    listAll((t) => client.models.NeedItem.list({ limit: 500, nextToken: t }), 'List need items'),
    listAll((t) => client.models.Organisation.list({ limit: 500, nextToken: t }), 'List organisations'),
    listAll((t) => client.models.Listing.list({ filter: { status: { eq: 'available' } }, limit: 500, nextToken: t }), 'List listings'),
  ]);
  return {
    needs: needs as unknown as Need[],
    needItems: needItems as unknown as NeedItem[],
    organisations: organisations as unknown as Organisation[],
    listings: listings as unknown as Listing[],
  };
}

export async function matchListingsForNeedItem(event: ResolverEvent) {
  const data = await loadAll();
  const needItem = data.needItems.find((i) => i.id === event.arguments.needItemId);
  const need = needItem && data.needs.find((n) => n.id === needItem.needId);
  const org = needItem && data.organisations.find((o) => o.id === needItem.orgId);
  if (!needItem || !need || !org) throw new Error('Need item not found.');
  if (org.status !== 'approved') throw new Error('Forbidden: only approved organisations can be matched.');
  if (need.status !== 'open') throw new Error('Only open needs can be matched.');

  const radiusKm = clampRadiusKm(typeof event.arguments.radiusKm === 'number' ? event.arguments.radiusKm : undefined);
  const organisation = { id: org.id, name: org.name, area: org.area, status: org.status };
  const candidates = filterListingCandidatesForNeedItem({ needItem, need, organisation: org, listings: data.listings, radiusKm, maxCandidates: MAX_MATCH_CANDIDATES });
  const ranked = await rankListingCandidates({
    needItem,
    need,
    organisation,
    candidates,
    ranker: createBedrockMatchRanker(),
    timeoutMs: 8000,
    forceFallback: event.arguments.mode === 'fallback',
  });
  return {
    needItem,
    need,
    organisation,
    remainingNeeded: getRemainingNeedQuantity(needItem),
    radiusKm,
    candidateCount: candidates.length,
    maxCandidates: MAX_MATCH_CANDIDATES,
    ...ranked,
  };
}

export async function matchNeedsForListing(event: ResolverEvent) {
  const client = await getDataClient();
  const listing = unwrap(await client.models.Listing.get({ id: String(event.arguments.listingId) }), 'Load listing') as unknown as Listing | null;
  if (!listing || listing.status !== 'available') throw new Error('Only available listings can be matched.');
  const data = await loadAll();
  const radiusKm = clampRadiusKm(typeof event.arguments.radiusKm === 'number' ? event.arguments.radiusKm : undefined);
  const candidates = filterNeedCandidatesForListing({ listing, needs: data.needs, needItems: data.needItems, organisations: data.organisations, radiusKm, maxCandidates: MAX_MATCH_CANDIDATES });
  const publicListing = sanitizeListingForPublic(listing);
  const ranked = await rankNeedCandidates({
    listing: publicListing,
    candidates,
    ranker: createBedrockMatchRanker(),
    timeoutMs: 8000,
    forceFallback: event.arguments.mode === 'fallback',
  });
  return { listing: publicListing, radiusKm, candidateCount: candidates.length, maxCandidates: MAX_MATCH_CANDIDATES, ...ranked };
}
