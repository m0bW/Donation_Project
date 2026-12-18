import type { Express } from 'express';
import {
  MAX_MATCH_CANDIDATES,
  clampRadiusKm,
  filterListingCandidatesForNeedItem,
  filterNeedCandidatesForListing,
  getRemainingNeedQuantity,
  sanitizeListingForPublic,
} from '../../shared/matching';
import type { AuthenticatedRequest } from '../auth';
import { type MatchRanker, rankListingCandidates, rankNeedCandidates } from '../matching';
import type { LocalStore } from '../store';
import { signMediaUrl } from './listings';

/** Match payloads carry public listings: add short-lived photo URLs like every other listing response. */
function withPhotos<T extends { photoKeys: string[] }>(listing: T): T & { photoUrls: string[] } {
  return { ...listing, photoUrls: listing.photoKeys.map((k) => signMediaUrl(k)) };
}

export interface MatchingOptions {
  matchRanker?: MatchRanker;
  matchTimeoutMs?: number;
}

/** Flow 4: category + Hyderabad distance filter (max 20 candidates), AI ranking with a 1-line reason, distance fallback. */
export function registerMatchingRoutes(app: Express, store: LocalStore, options: MatchingOptions = {}) {
  app.get('/api/matches/need-item/:needItemId', async (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const needItem = state.needItems.find((ni) => ni.id === req.params.needItemId);
    if (!needItem) {
      res.status(404).json({ error: 'Need item not found.' });
      return;
    }

    const need = state.needs.find((n) => n.id === needItem.needId);
    const org = state.organisations.find((o) => o.id === needItem.orgId);
    if (!need || !org) {
      res.status(404).json({ error: 'Parent need or organisation not found.' });
      return;
    }

    if (org.status !== 'approved') {
      res.status(403).json({ error: 'Only approved organisations can match listings to needs.' });
      return;
    }

    if (need.status !== 'open') {
      res.status(400).json({ error: 'Only open needs can be matched.' });
      return;
    }

    const rawRadius = req.query.radiusKm ? Number(req.query.radiusKm) : undefined;
    const radiusKm = clampRadiusKm(rawRadius);
    const forceFallback = req.query.mode === 'fallback';

    const orgSummary = {
      id: org.id,
      name: org.name,
      area: org.area,
      status: org.status,
    };

    const candidates = filterListingCandidatesForNeedItem({
      needItem,
      need,
      organisation: org,
      listings: state.listings,
      radiusKm,
      maxCandidates: MAX_MATCH_CANDIDATES,
    });

    const ranked = await rankListingCandidates({
      needItem,
      need,
      organisation: orgSummary,
      candidates,
      ranker: options.matchRanker,
      timeoutMs: options.matchTimeoutMs,
      forceFallback,
    });

    res.json({
      needItem,
      need,
      organisation: orgSummary,
      remainingNeeded: getRemainingNeedQuantity(needItem),
      radiusKm,
      candidateCount: candidates.length,
      maxCandidates: MAX_MATCH_CANDIDATES,
      source: ranked.source,
      fallbackReason: ranked.fallbackReason,
      matches: ranked.matches.map((m) => ({ ...m, listing: withPhotos(m.listing) })),
    });
  });

  app.get('/api/matches/listing/:listingId', async (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const listing = state.listings.find((l) => l.id === req.params.listingId);
    if (!listing || listing.status === 'removed') {
      res.status(404).json({ error: 'Listing not found.' });
      return;
    }

    const viewer = req.currentUser;
    const isOwnerOrAdmin = Boolean(
      viewer && (listing.donorId === viewer.id || viewer.roles.includes('admin')),
    );
    if (listing.status === 'draft' && !isOwnerOrAdmin) {
      res.status(403).json({ error: 'You cannot match someone else’s draft listing.' });
      return;
    }

    if (listing.status !== 'available') {
      res.status(400).json({ error: 'Only available listings can be matched to open needs.' });
      return;
    }

    const rawRadius = req.query.radiusKm ? Number(req.query.radiusKm) : undefined;
    const radiusKm = clampRadiusKm(rawRadius);
    const forceFallback = req.query.mode === 'fallback';

    const candidates = filterNeedCandidatesForListing({
      listing,
      needs: state.needs,
      needItems: state.needItems,
      organisations: state.organisations,
      radiusKm,
      maxCandidates: MAX_MATCH_CANDIDATES,
    });

    const publicListing = sanitizeListingForPublic(listing);
    const ranked = await rankNeedCandidates({
      listing: publicListing,
      candidates,
      ranker: options.matchRanker,
      timeoutMs: options.matchTimeoutMs,
      forceFallback,
    });

    res.json({
      listing: withPhotos(publicListing),
      radiusKm,
      candidateCount: candidates.length,
      maxCandidates: MAX_MATCH_CANDIDATES,
      source: ranked.source,
      fallbackReason: ranked.fallbackReason,
      matches: ranked.matches,
    });
  });

}
