import {
  MAX_MATCH_CANDIDATES,
  applyDeterministicDistanceOrder,
  getRemainingNeedQuantity,
  buildBedrockListingMatchPrompt,
  buildBedrockNeedMatchPrompt,
  parseAndApplyAiRankings,
  type ListingMatchCandidate,
  type MatchOrganisationSummary,
  type MatchSource,
  type NeedMatchCandidate,
  type RankedListingMatch,
  type RankedNeedMatch,
} from '../shared/matching';
import type { Need, NeedItem, PublicListing } from '../shared/types';

export interface ListingRankContext {
  kind: 'listings';
  needItem: NeedItem;
  need: Need;
  organisation: MatchOrganisationSummary;
  candidates: ListingMatchCandidate[];
}

export interface NeedRankContext {
  kind: 'needs';
  listing: PublicListing;
  candidates: NeedMatchCandidate[];
}

export type MatchRankContext = ListingRankContext | NeedRankContext;

export interface MatchRanker {
  sourceName: Exclude<MatchSource, 'distance-fallback'>;
  rank(prompt: string, context: MatchRankContext): Promise<unknown>;
}

const STOP_WORDS = new Set([
  'for',
  'and',
  'the',
  'with',
  'from',
  'pack',
  'packs',
  'set',
  'sets',
  'items',
  'item',
  'clean',
  'used',
]);

function tokenize(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return new Set(words);
}

function countSharedTokens(a: Set<string>, b: Set<string>): string[] {
  const shared: string[] = [];
  for (const token of a) {
    if (b.has(token)) shared.push(token);
  }
  return shared;
}

/** Real Bedrock ranking (LOCAL_USE_AWS_AI=true). Any error or invalid JSON falls back to distance order. */
export function createBedrockMatchRanker(): MatchRanker {
  return {
    sourceName: 'bedrock',
    async rank(prompt) {
      const aws = await import('../shared/server/awsAi');
      return aws.rankMatchesWithBedrock(prompt);
    },
  };
}

/**
 * Deterministic local AI simulator used when VITE_RUNTIME_MODE=local and no Bedrock credentials are active.
 * Produces strict JSON matching `matchRankingResponseSchema` so the full Zod validation and fallback path runs locally.
 */
export function createLocalSmartRanker(): MatchRanker {
  return {
    sourceName: 'local-ai',
    async rank(_prompt, context) {
      if (context.kind === 'listings') {
        const targetTokens = tokenize(`${context.need.title} ${context.needItem.title}`);
        const remaining = getRemainingNeedQuantity(context.needItem);

        const scored = context.candidates.map((c) => {
          const candTokens = tokenize(`${c.listing.title} ${c.listing.description}`);
          const shared = countSharedTokens(targetTokens, candTokens);
          const conditionBonus =
            c.listing.condition === 'new'
              ? 3
              : c.listing.condition === 'like_new'
                ? 2
                : c.listing.condition === 'good'
                  ? 1
                  : 0;
          const qtyCoverage = Math.min(1, c.listing.quantity / Math.max(1, remaining));
          const score = shared.length * 5 + conditionBonus + qtyCoverage * 2 - c.distanceKm * 0.4;

          const reason =
            shared.length > 0
              ? `${c.distanceKm.toFixed(1)} km in ${c.listing.area}; matches "${shared.slice(0, 2).join(', ')}" (Qty ${c.listing.quantity}).`
              : `${c.distanceKm.toFixed(1)} km in ${c.listing.area}; ${c.listing.condition.replace('_', ' ')} ${c.listing.category} (Qty ${c.listing.quantity}).`;

          return { id: c.id, score, reason };
        });

        scored.sort((a, b) => b.score - a.score);
        return {
          rankings: scored.map(({ id, reason }) => ({ id, reason })),
        };
      }

      const listingTokens = tokenize(`${context.listing.title} ${context.listing.description}`);
      const scored = context.candidates.map((c) => {
        const needTokens = tokenize(`${c.need.title} ${c.needItem.title}`);
        const shared = countSharedTokens(listingTokens, needTokens);
        const urgencyBonus = c.need.urgency === 'high' ? 4 : c.need.urgency === 'medium' ? 2 : 0;
        const score = shared.length * 5 + urgencyBonus - c.distanceKm * 0.4;

        const reason =
          shared.length > 0
            ? `${c.distanceKm.toFixed(1)} km to ${c.organisation.name}; ${c.need.urgency} urgency match on "${shared.slice(0, 2).join(', ')}".`
            : `${c.distanceKm.toFixed(1)} km to ${c.organisation.name} (${c.organisation.area}); ${c.need.urgency} urgency, needs ${c.remainingQuantity}.`;

        return { id: c.id, score, reason };
      });

      scored.sort((a, b) => b.score - a.score);
      return {
        rankings: scored.map(({ id, reason }) => ({ id, reason })),
      };
    },
  };
}

async function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`AI ranking timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function rankListingCandidates(params: {
  needItem: NeedItem;
  need: Need;
  organisation: MatchOrganisationSummary;
  candidates: ListingMatchCandidate[];
  ranker?: MatchRanker;
  timeoutMs?: number;
  forceFallback?: boolean;
}): Promise<{
  matches: RankedListingMatch[];
  source: MatchSource;
  fallbackReason?: string;
}> {
  const candidates = params.candidates.slice(0, MAX_MATCH_CANDIDATES);
  if (candidates.length === 0) {
    return { matches: [], source: 'distance-fallback' };
  }

  if (params.forceFallback) {
    return {
      matches: applyDeterministicDistanceOrder(candidates),
      source: 'distance-fallback',
      fallbackReason: 'Distance fallback requested',
    };
  }

  const ranker = params.ranker ?? createLocalSmartRanker();
  const timeoutMs = params.timeoutMs ?? 4000;
  const prompt = buildBedrockListingMatchPrompt({
    needItem: params.needItem,
    need: params.need,
    organisation: params.organisation,
    candidates,
  });

  try {
    const raw = await runWithTimeout(
      ranker.rank(prompt, {
        kind: 'listings',
        needItem: params.needItem,
        need: params.need,
        organisation: params.organisation,
        candidates,
      }),
      timeoutMs,
    );
    const ranked = parseAndApplyAiRankings(raw, candidates);
    if (!ranked) {
      return {
        matches: applyDeterministicDistanceOrder(candidates),
        source: 'distance-fallback',
        fallbackReason: 'AI returned invalid ranking JSON; using distance order.',
      };
    }
    return { matches: ranked, source: ranker.sourceName };
  } catch (err) {
    return {
      matches: applyDeterministicDistanceOrder(candidates),
      source: 'distance-fallback',
      fallbackReason: err instanceof Error ? err.message : 'AI ranking failed; using distance order.',
    };
  }
}

export async function rankNeedCandidates(params: {
  listing: PublicListing;
  candidates: NeedMatchCandidate[];
  ranker?: MatchRanker;
  timeoutMs?: number;
  forceFallback?: boolean;
}): Promise<{
  matches: RankedNeedMatch[];
  source: MatchSource;
  fallbackReason?: string;
}> {
  const candidates = params.candidates.slice(0, MAX_MATCH_CANDIDATES);
  if (candidates.length === 0) {
    return { matches: [], source: 'distance-fallback' };
  }

  if (params.forceFallback) {
    return {
      matches: applyDeterministicDistanceOrder(candidates),
      source: 'distance-fallback',
      fallbackReason: 'Distance fallback requested',
    };
  }

  const ranker = params.ranker ?? createLocalSmartRanker();
  const timeoutMs = params.timeoutMs ?? 4000;
  const prompt = buildBedrockNeedMatchPrompt({
    listing: params.listing,
    candidates,
  });

  try {
    const raw = await runWithTimeout(
      ranker.rank(prompt, {
        kind: 'needs',
        listing: params.listing,
        candidates,
      }),
      timeoutMs,
    );
    const ranked = parseAndApplyAiRankings(raw, candidates);
    if (!ranked) {
      return {
        matches: applyDeterministicDistanceOrder(candidates),
        source: 'distance-fallback',
        fallbackReason: 'AI returned invalid ranking JSON; using distance order.',
      };
    }
    return { matches: ranked, source: ranker.sourceName };
  } catch (err) {
    return {
      matches: applyDeterministicDistanceOrder(candidates),
      source: 'distance-fallback',
      fallbackReason: err instanceof Error ? err.message : 'AI ranking failed; using distance order.',
    };
  }
}
