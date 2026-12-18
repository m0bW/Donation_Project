import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import type { MatchRanker } from '../local-server/matching';
import { createMemoryStore } from '../local-server/store';
import { HYDERABAD_LOCALITIES } from '../shared/constants';
import { MAX_MATCH_CANDIDATES, haversineDistanceKm } from '../shared/matching';
import type { Listing, Need, NeedItem } from '../shared/types';

async function startTestApp(opts: {
  seedMutator?: (store: ReturnType<typeof createMemoryStore>) => void;
  matchRanker?: MatchRanker;
  matchTimeoutMs?: number;
}) {
  const store = createMemoryStore();
  opts.seedMutator?.(store);
  const app = createLocalApp(store, {
    enableDemoSwitch: true,
    matchRanker: opts.matchRanker,
    matchTimeoutMs: opts.matchTimeoutMs,
  });
  const server = app.listen(0);
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const close = () =>
    new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  return { baseUrl, close, store };
}

async function apiJson(baseUrl: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const body = await res.json();
  return { status: res.status, body };
}

describe('Phase 4 — Flow 4: Smart Matching (Category, Haversine, Top-20 AI & Fallback)', () => {
  let baseUrl = '';
  let closeServer: () => Promise<void>;

  beforeAll(async () => {
    const started = await startTestApp({});
    baseUrl = started.baseUrl;
    closeServer = started.close;
  });

  afterAll(async () => {
    await closeServer();
  });

  it('filters by exact category and Hyderabad radius while redacting private donor fields', async () => {
    // demo-ni-1 is stationery at demo-org-1 (Madhapur)
    const wide = await apiJson(baseUrl, '/api/matches/need-item/demo-ni-1?radiusKm=10');
    expect(wide.status).toBe(200);
    expect(wide.body.matches).toHaveLength(2);
    expect(wide.body.matches.every((m: { listing: { category: string } }) => m.listing.category === 'stationery')).toBe(
      true,
    );
    for (const match of wide.body.matches) {
      expect(match.listing.addressPrivate).toBeUndefined();
      expect(match.listing.lat).toBeUndefined();
      expect(match.listing.lng).toBeUndefined();
      expect(typeof match.reason).toBe('string');
      expect(match.reason.length).toBeGreaterThan(5);
    }

    // Madhapur -> Jubilee Hills is ~2.4 km, Madhapur -> Gachibowli is ~4.6 km
    const tight = await apiJson(baseUrl, '/api/matches/need-item/demo-ni-1?radiusKm=3');
    expect(tight.status).toBe(200);
    expect(tight.body.matches).toHaveLength(1);
    expect(tight.body.matches[0].listing.id).toBe('demo-listing-1');
  });

  it('blocks unapproved organisations from matching needs and supports reverse listing-to-need matching', async () => {
    const started = await startTestApp({
      seedMutator: (store) => {
        const state = store.getState();
        // Add a need under pending demo-org-3
        const pendingNeed: Need = {
          id: 'pending-need-1',
          orgId: 'demo-org-3',
          title: 'Pending org stationery need',
          urgency: 'high',
          status: 'open',
          createdAt: new Date().toISOString(),
        };
        const pendingItem: NeedItem = {
          id: 'pending-ni-1',
          needId: 'pending-need-1',
          orgId: 'demo-org-3',
          category: 'stationery',
          title: 'Notebooks',
          quantityWanted: 10,
          quantityPledged: 0,
          quantityReceived: 0,
        };
        state.needs.push(pendingNeed);
        state.needItems.push(pendingItem);
      },
    });

    try {
      const blocked = await apiJson(started.baseUrl, '/api/matches/need-item/pending-ni-1');
      expect(blocked.status).toBe(403);

      // Reverse match from demo-listing-1 (stationery in Jubilee Hills) should exclude pending-ni-1
      const reverse = await apiJson(started.baseUrl, '/api/matches/listing/demo-listing-1?radiusKm=20');
      expect(reverse.status).toBe(200);
      expect(reverse.body.matches.length).toBeGreaterThanOrEqual(1);
      expect(reverse.body.matches.every((m: { organisation: { status: string } }) => m.organisation.status === 'approved')).toBe(
        true,
      );
      expect(reverse.body.listing.addressPrivate).toBeUndefined();
      expect(reverse.body.listing.lat).toBeUndefined();
      expect(reverse.body.listing.lng).toBeUndefined();
    } finally {
      await started.close();
    }
  });

  it('caps candidates at 20 before calling AI ranker and never leaks private addresses in prompts', async () => {
    let seenCandidateCount = 0;
    let seenPrompt = '';

    const spyRanker: MatchRanker = {
      sourceName: 'bedrock',
      async rank(prompt, context) {
        seenPrompt = prompt;
        seenCandidateCount = context.candidates.length;
        const reversed = [...context.candidates].reverse();
        return JSON.stringify({
          rankings: reversed.map((c, idx) => ({
            id: c.id,
            reason: `AI rank #${idx + 1}: strong stationery match in ${context.kind === 'listings' ? c.id : ''}`,
          })),
        });
      },
    };

    const started = await startTestApp({
      matchRanker: spyRanker,
      seedMutator: (store) => {
        const state = store.getState();
        for (let i = 1; i <= 25; i++) {
          const listing: Listing = {
            id: `extra-stat-${i}`,
            donorId: 'demo-donor-1',
            photoKeys: [],
            category: 'stationery',
            condition: 'good',
            quantity: 5 + i,
            title: `Extra stationery bundle ${i}`,
            description: 'Notebooks and pens for school kids',
            area: 'Madhapur',
            addressPrivate: `SECRET STREET ${i}, MADHAPUR`,
            ...HYDERABAD_LOCALITIES.Madhapur,
            status: 'available',
            createdAt: new Date().toISOString(),
          };
          state.listings.push(listing);
        }
      },
    });

    try {
      const res = await apiJson(started.baseUrl, '/api/matches/need-item/demo-ni-1?radiusKm=25');
      expect(res.status).toBe(200);
      expect(seenCandidateCount).toBe(MAX_MATCH_CANDIDATES);
      expect(res.body.candidateCount).toBe(MAX_MATCH_CANDIDATES);
      expect(res.body.source).toBe('bedrock');
      expect(res.body.matches).toHaveLength(MAX_MATCH_CANDIDATES);
      expect(seenPrompt).not.toContain('SECRET STREET');
    } finally {
      await started.close();
    }
  });

  it('falls back seamlessly to distance order on AI error, timeout, or invalid JSON', async () => {
    const distanceJubilee = haversineDistanceKm(HYDERABAD_LOCALITIES.Madhapur, HYDERABAD_LOCALITIES['Jubilee Hills']);
    const distanceGachibowli = haversineDistanceKm(HYDERABAD_LOCALITIES.Madhapur, HYDERABAD_LOCALITIES.Gachibowli);
    expect(distanceJubilee).toBeLessThan(distanceGachibowli);

    // 1) Erroring AI ranker
    const errorApp = await startTestApp({
      matchRanker: {
        sourceName: 'bedrock',
        async rank() {
          throw new Error('Bedrock throttling');
        },
      },
    });
    try {
      const res = await apiJson(errorApp.baseUrl, '/api/matches/need-item/demo-ni-1?radiusKm=15');
      expect(res.status).toBe(200);
      expect(res.body.source).toBe('distance-fallback');
      expect(res.body.matches[0].listing.id).toBe('demo-listing-1');
      expect(res.body.matches[1].listing.id).toBe('demo-listing-8');
    } finally {
      await errorApp.close();
    }

    // 2) Timed-out AI ranker
    const timeoutApp = await startTestApp({
      matchTimeoutMs: 25,
      matchRanker: {
        sourceName: 'bedrock',
        async rank() {
          await new Promise((r) => setTimeout(r, 120));
          return { rankings: [] };
        },
      },
    });
    try {
      const res = await apiJson(timeoutApp.baseUrl, '/api/matches/need-item/demo-ni-1?radiusKm=15');
      expect(res.status).toBe(200);
      expect(res.body.source).toBe('distance-fallback');
      expect(res.body.matches[0].listing.id).toBe('demo-listing-1');
    } finally {
      await timeoutApp.close();
    }

    // 3) Invalid JSON / hallucinated IDs
    const invalidJsonApp = await startTestApp({
      matchRanker: {
        sourceName: 'bedrock',
        async rank() {
          return 'not-valid-json {{{';
        },
      },
    });
    try {
      const res = await apiJson(invalidJsonApp.baseUrl, '/api/matches/need-item/demo-ni-1?radiusKm=15');
      expect(res.status).toBe(200);
      expect(res.body.source).toBe('distance-fallback');
      expect(res.body.matches[0].listing.id).toBe('demo-listing-1');
    } finally {
      await invalidJsonApp.close();
    }
  });
});
