import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  Building2,
  CheckCircle2,
  Compass,
  MapPin,
  PackageCheck,
  Sparkles,
  Truck,
} from 'lucide-react';
import type { Need, NeedItem, Organisation, PublicListing } from '../../shared/types';
import {
  api,
  type ListingMatchesResponse,
  type NeedItemMatchesResponse,
} from '../lib/api';
import { useAuth } from '../lib/auth';

const RADIUS_OPTIONS = [5, 10, 15, 25, 50] as const;

export function MatchesPage() {
  const { user, organisations } = useAuth();
  const [direction, setDirection] = useState<'need-to-listings' | 'listing-to-needs'>('need-to-listings');
  const [radiusKm, setRadiusKm] = useState<number>(15);
  const [useFallbackOnly, setUseFallbackOnly] = useState(false);
  const [deliveryMode, setDeliveryMode] = useState<'volunteer' | 'donor'>('volunteer');
  const [reservingId, setReservingId] = useState<string | null>(null);
  const [reserveSuccess, setReserveSuccess] = useState<string | null>(null);

  const [needs, setNeeds] = useState<Need[]>([]);
  const [needItems, setNeedItems] = useState<NeedItem[]>([]);
  const [orgs, setOrgs] = useState<Organisation[]>([]);
  const [listings, setListings] = useState<PublicListing[]>([]);

  const [selectedNeedItemId, setSelectedNeedItemId] = useState<string>('');
  const [selectedListingId, setSelectedListingId] = useState<string>('');

  const [needMatches, setNeedMatches] = useState<NeedItemMatchesResponse | null>(null);
  const [listingMatches, setListingMatches] = useState<ListingMatchesResponse | null>(null);

  const [loadingBase, setLoadingBase] = useState(true);
  const [loadingMatches, setLoadingMatches] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.listNeeds(), api.listOrganisations(), api.listListings()])
      .then(([nRes, oRes, lRes]) => {
        const approvedOrgIds = new Set(
          oRes.organisations.filter((o) => o.status === 'approved').map((o) => o.id),
        );
        const openNeedIds = new Set(
          nRes.needs
            .filter((n) => n.status === 'open' && approvedOrgIds.has(n.orgId))
            .map((n) => n.id),
        );
        const matchableItems = nRes.needItems.filter(
          (ni) => openNeedIds.has(ni.needId) && ni.quantityWanted - ni.quantityPledged - ni.quantityReceived > 0,
        );
        const availableListings = lRes.listings.filter((l) => l.status === 'available');

        setNeeds(nRes.needs);
        setNeedItems(matchableItems);
        setOrgs(oRes.organisations);
        setListings(availableListings);

        if (matchableItems[0]) {
          setSelectedNeedItemId(matchableItems[0].id);
        }
        if (availableListings[0]) {
          setSelectedListingId(availableListings[0].id);
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load Hyderabad data');
      })
      .finally(() => setLoadingBase(false));
  }, []);

  const orgById = useMemo(() => new Map(orgs.map((o) => [o.id, o])), [orgs]);
  const needById = useMemo(() => new Map(needs.map((n) => [n.id, n])), [needs]);
  const ownedApprovedOrgIds = useMemo(
    () => new Set(organisations.filter((o) => o.status === 'approved').map((o) => o.id)),
    [organisations],
  );

  const handleReserve = async (listingId: string, needItemId: string) => {
    setReservingId(listingId);
    setReserveSuccess(null);
    setError(null);
    try {
      const res = await api.reserveListing({
        listingId,
        needItemId,
        delivery: deliveryMode,
      });
      setListings((prev) => prev.filter((l) => l.id !== listingId));
      setReserveSuccess(
        deliveryMode === 'volunteer'
          ? `Reserved "${res.listing.title}"! Request is now in the 18+ Volunteer Delivery Feed.`
          : `Reserved "${res.listing.title}" for donor self-delivery.`,
      );
      await runMatch();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reserve listing');
    } finally {
      setReservingId(null);
    }
  };

  const runMatch = useCallback(async () => {
    if (loadingBase) return;
    const mode = useFallbackOnly ? 'fallback' : 'ai';

    if (direction === 'need-to-listings') {
      if (!selectedNeedItemId) {
        setNeedMatches(null);
        return;
      }
      setLoadingMatches(true);
      setError(null);
      try {
        const res = await api.matchListingsForNeedItem(selectedNeedItemId, { radiusKm, mode });
        setNeedMatches(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to match listings');
      } finally {
        setLoadingMatches(false);
      }
      return;
    }

    if (!selectedListingId) {
      setListingMatches(null);
      return;
    }
    setLoadingMatches(true);
    setError(null);
    try {
      const res = await api.matchNeedsForListing(selectedListingId, { radiusKm, mode });
      setListingMatches(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to match needs');
    } finally {
      setLoadingMatches(false);
    }
  }, [direction, loadingBase, radiusKm, selectedListingId, selectedNeedItemId, useFallbackOnly]);

  useEffect(() => {
    void runMatch();
  }, [runMatch]);

  const activeResult = direction === 'need-to-listings' ? needMatches : listingMatches;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-700 p-4 text-white shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold">Smart Matching (Hyderabad)</h1>
            <p className="mt-1 text-xs text-emerald-50">
              Exact category + Haversine distance filter (top 20), ranked with 1-line AI reasoning and automatic
              distance fallback.
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-white/15 px-2.5 py-1.5 text-[11px] font-semibold">
            <Sparkles className="h-3.5 w-3.5" />
            Flow 4
          </span>
        </div>
      </div>

      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setDirection('need-to-listings')}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
              direction === 'need-to-listings' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <Building2 className="h-3.5 w-3.5" />
            Items for a Need
          </button>
          <button
            type="button"
            onClick={() => setDirection('listing-to-needs')}
            className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
              direction === 'listing-to-needs' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <PackageCheck className="h-3.5 w-3.5" />
            Needs for an Item
          </button>
        </div>

        {loadingBase ? (
          <p className="text-xs text-slate-500">Loading Hyderabad needs and listings…</p>
        ) : direction === 'need-to-listings' ? (
          <div>
            <label htmlFor="need-item-select" className="mb-1 block text-xs font-semibold text-slate-700">
              Select an Open Need Item ({needItems.length})
            </label>
            <select
              id="need-item-select"
              value={selectedNeedItemId}
              onChange={(e) => setSelectedNeedItemId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
            >
              {needItems.map((ni) => {
                const org = orgById.get(ni.orgId);
                const need = needById.get(ni.needId);
                const remaining = ni.quantityWanted - ni.quantityPledged - ni.quantityReceived;
                return (
                  <option key={ni.id} value={ni.id}>
                    [{ni.category}] {ni.title} — {org?.name ?? 'Org'} ({org?.area ?? 'Hyderabad'}) • {remaining} left
                    {need ? ` (${need.urgency})` : ''}
                  </option>
                );
              })}
            </select>
          </div>
        ) : (
          <div>
            <label htmlFor="listing-select" className="mb-1 block text-xs font-semibold text-slate-700">
              Select an Available Donor Listing ({listings.length})
            </label>
            <select
              id="listing-select"
              value={selectedListingId}
              onChange={(e) => setSelectedListingId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
            >
              {listings.map((l) => (
                <option key={l.id} value={l.id}>
                  [{l.category}] {l.title} — {l.area} (Qty {l.quantity})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1.5">
            <Compass className="h-3.5 w-3.5 text-emerald-600" />
            <span className="text-[11px] font-semibold text-slate-700">Radius:</span>
            <div className="flex gap-1">
              {RADIUS_OPTIONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRadiusKm(r)}
                  className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                    radiusKm === r
                      ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-800'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {r} km
                </button>
              ))}
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600">
            <input
              type="checkbox"
              checked={useFallbackOnly}
              onChange={(e) => setUseFallbackOnly(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600"
            />
            <span>Preview distance fallback</span>
          </label>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl bg-red-50 p-3 text-xs text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {reserveSuccess && (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{reserveSuccess}</span>
        </div>
      )}

      {activeResult && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[11px] text-slate-600">
          <div className="flex items-center gap-1.5">
            <ArrowRightLeft className="h-3.5 w-3.5 text-emerald-600" />
            <span>
              <strong>{activeResult.candidateCount}</strong> matches within{' '}
              <strong>{activeResult.radiusKm} km</strong> (capped at {activeResult.maxCandidates})
            </span>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
              activeResult.source === 'distance-fallback'
                ? 'bg-amber-100 text-amber-800'
                : 'bg-emerald-100 text-emerald-800'
            }`}
          >
            {activeResult.source === 'bedrock'
              ? 'Bedrock Nova Lite'
              : activeResult.source === 'local-ai'
                ? 'Smart Rank (Local)'
                : 'Distance Fallback'}
          </span>
        </div>
      )}

      {loadingMatches ? (
        <p className="text-xs text-slate-500">Ranking Hyderabad matches…</p>
      ) : direction === 'need-to-listings' && needMatches ? (
        needMatches.matches.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
            No available <strong>{needMatches.needItem.category}</strong> listings found within {radiusKm} km of{' '}
            {needMatches.organisation.area}. Try expanding the radius above.
          </div>
        ) : (
          <div className="space-y-2.5">
            {needMatches.matches.map((m) => (
              <article key={m.id} className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-[11px] font-bold text-white">
                      #{m.rank}
                    </span>
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold capitalize text-emerald-700">
                      {m.listing.category}
                    </span>
                    <span className="text-[11px] font-medium text-slate-500 capitalize">
                      {m.listing.condition.replace('_', ' ')} • Qty {m.listing.quantity}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                    <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                    {m.distanceKm.toFixed(1)} km • {m.listing.area}
                  </span>
                </div>

                <h3 className="mt-2 text-sm font-semibold text-slate-900">{m.listing.title}</h3>
                <p className="mt-1 text-xs text-slate-600">{m.listing.description}</p>

                <div className="mt-2.5 rounded-xl bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
                  <span className="font-semibold">Why matched: </span>
                  {m.reason}
                </div>

                {user?.roles.includes('organisation') && ownedApprovedOrgIds.has(needMatches.organisation.id) && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
                      <Truck className="h-3.5 w-3.5 text-emerald-600" />
                      <select
                        aria-label="Delivery mode"
                        value={deliveryMode}
                        onChange={(e) => setDeliveryMode(e.target.value as 'volunteer' | 'donor')}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px]"
                      >
                        <option value="volunteer">Volunteer pickup</option>
                        <option value="donor">Donor self-delivery</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      disabled={reservingId === m.listing.id}
                      onClick={() => void handleReserve(m.listing.id, needMatches.needItem.id)}
                      className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {reservingId === m.listing.id ? 'Reserving…' : 'Reserve for Need'}
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )
      ) : direction === 'listing-to-needs' && listingMatches ? (
        listingMatches.matches.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
            No open <strong>{listingMatches.listing.category}</strong> needs found within {radiusKm} km of{' '}
            {listingMatches.listing.area}. Try expanding the radius above.
          </div>
        ) : (
          <div className="space-y-2.5">
            {listingMatches.matches.map((m) => (
              <article key={m.id} className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-[11px] font-bold text-white">
                      #{m.rank}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        m.need.urgency === 'high'
                          ? 'bg-red-100 text-red-700'
                          : m.need.urgency === 'medium'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {m.need.urgency}
                    </span>
                    <span className="text-[11px] font-medium text-slate-500">
                      Needs {m.remainingQuantity} more
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                    <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                    {m.distanceKm.toFixed(1)} km • {m.organisation.area}
                  </span>
                </div>

                <p className="mt-2 text-[11px] font-semibold text-emerald-700">{m.organisation.name}</p>
                <h3 className="text-sm font-semibold text-slate-900">{m.needItem.title}</h3>
                <p className="mt-0.5 text-xs text-slate-500">Need: {m.need.title}</p>

                <div className="mt-2.5 rounded-xl bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
                  <span className="font-semibold">Why matched: </span>
                  {m.reason}
                </div>
              </article>
            ))}
          </div>
        )
      ) : null}
    </div>
  );
}
