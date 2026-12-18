import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MapPin } from 'lucide-react';
import { CATEGORY_LABELS, CONDITION_LABELS } from '../../shared/constants';
import type { Need, NeedItem, Organisation, PublicListing } from '../../shared/types';
import {
  Badge,
  Button,
  CategoryGlyph,
  EmptyState,
  Field,
  Notice,
  PageHeader,
  SetuBar,
  Spinner,
  TextLink,
  ToggleChip,
  cx,
  inputClass,
} from '../components/ui';
import { slotLabel } from '../components/cards';
import { api, type ListingMatchesResponse, type NeedItemMatchesResponse } from '../lib/api';
import { useAuth } from '../lib/auth';

const RADIUS_OPTIONS = [5, 10, 15, 25, 50] as const;

type Direction = 'need' | 'listing';

function remaining(i: NeedItem) {
  return Math.max(0, i.quantityWanted - Math.max(i.quantityPledged, i.quantityReceived));
}

function SourceNote({ source, reason, aiRequested, count }: { source: string; reason?: string; aiRequested: boolean; count: number }) {
  if (count === 0) return null;
  if (source === 'distance-fallback') {
    if (!aiRequested) return <Badge>Nearest first</Badge>;
    return <Notice tone="warning">Showing nearest first. The AI ranking was not used{reason ? ` (${reason})` : ''}.</Notice>;
  }
  return <Badge tone="haldi">{source === 'bedrock' ? 'Ranked by Bedrock AI' : 'Ranked by the local AI simulator'}</Badge>;
}

function DeliveryNote({ listing }: { listing: PublicListing }) {
  if (listing.deliveryPreference === 'donor') return <Badge tone="neel">Donor will drop it off</Badge>;
  if (listing.deliveryPreference === 'volunteer') return <Badge tone="neel">Needs a volunteer to collect</Badge>;
  return <Badge>Delivery not chosen by donor</Badge>;
}

export function MatchesPage() {
  const { user, organisations } = useAuth();
  const [params, setParams] = useSearchParams();
  const [needs, setNeeds] = useState<Need[]>([]);
  const [items, setItems] = useState<NeedItem[]>([]);
  const [orgs, setOrgs] = useState<Organisation[]>([]);
  const [listings, setListings] = useState<PublicListing[]>([]);
  const [radiusKm, setRadiusKm] = useState(15);
  const [aiRanking, setAiRanking] = useState(true);
  const [fallbackDelivery, setFallbackDelivery] = useState<'volunteer' | 'donor'>('volunteer');
  const [needResult, setNeedResult] = useState<NeedItemMatchesResponse | null>(null);
  const [listingResult, setListingResult] = useState<ListingMatchesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [matching, setMatching] = useState(false);
  const [reservingId, setReservingId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const myApprovedOrgIds = useMemo(
    () => new Set(organisations.filter((o) => o.status === 'approved').map((o) => o.id)),
    [organisations],
  );
  const isOrg = myApprovedOrgIds.size > 0;

  const direction: Direction = params.get('listing') ? 'listing' : params.get('needItem') ? 'need' : isOrg ? 'need' : 'listing';

  useEffect(() => {
    setLoading(true);
    Promise.all([api.listNeeds(), api.listOrganisations(), api.listListings()])
      .then(([n, o, l]) => {
        setNeeds(n.needs);
        setItems(n.needItems);
        setOrgs(o.organisations);
        setListings(l.listings.filter((x) => x.status === 'available'));
      })
      .catch((err) => setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Could not load data.' }))
      .finally(() => setLoading(false));
  }, [user?.id]);

  const orgById = useMemo(() => new Map(orgs.map((o) => [o.id, o])), [orgs]);
  const needById = useMemo(() => new Map(needs.map((n) => [n.id, n])), [needs]);

  // Organisations see their own open items; everyone else can browse every open item.
  const itemChoices = useMemo(
    () =>
      items.filter((i) => {
        const need = needById.get(i.needId);
        const org = orgById.get(i.orgId);
        if (!need || need.status !== 'open' || org?.status !== 'approved' || remaining(i) === 0) return false;
        return !isOrg || myApprovedOrgIds.has(i.orgId);
      }),
    [items, needById, orgById, isOrg, myApprovedOrgIds],
  );
  // Donors see their own listings first.
  const listingChoices = useMemo(() => {
    const mine = listings.filter((l) => l.donorId === user?.id);
    return mine.length ? mine : listings;
  }, [listings, user?.id]);

  const selectedNeedItemId = params.get('needItem') ?? itemChoices[0]?.id ?? '';
  const selectedListingId = params.get('listing') ?? listingChoices[0]?.id ?? '';

  const run = useCallback(async () => {
    const mode = aiRanking ? 'ai' : 'fallback';
    setMatching(true);
    try {
      if (direction === 'need') {
        setNeedResult(selectedNeedItemId ? await api.matchListingsForNeedItem(selectedNeedItemId, { radiusKm, mode }) : null);
      } else {
        setListingResult(selectedListingId ? await api.matchNeedsForListing(selectedListingId, { radiusKm, mode }) : null);
      }
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Matching failed.' });
    } finally {
      setMatching(false);
    }
  }, [aiRanking, direction, radiusKm, selectedListingId, selectedNeedItemId]);

  useEffect(() => {
    if (!loading) void run();
  }, [loading, run]);

  const reserve = async (listing: PublicListing, needItemId: string) => {
    setReservingId(listing.id);
    setMessage(null);
    try {
      const res = await api.reserveListing({ listingId: listing.id, needItemId, delivery: fallbackDelivery });
      setListings((ls) => ls.filter((l) => l.id !== listing.id));
      setItems((is) => is.map((i) => (i.id === res.needItem.id ? res.needItem : i)));
      setMessage({
        tone: 'success',
        text:
          res.request.delivery === 'volunteer'
            ? `Reserved "${listing.title}". It is now in the volunteer delivery feed.`
            : `Reserved "${listing.title}". The donor will drop it off; share your delivery code when they arrive.`,
      });
      await run();
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Could not reserve.' });
    } finally {
      setReservingId(null);
    }
  };

  const setDirection = (d: Direction) => {
    const next = new URLSearchParams();
    if (d === 'need' && selectedNeedItemId) next.set('needItem', selectedNeedItemId);
    if (d === 'listing' && selectedListingId) next.set('listing', selectedListingId);
    setParams(next, { replace: true });
  };

  const selectedItem = items.find((i) => i.id === selectedNeedItemId);

  return (
    <>
      <PageHeader
        title="Matches"
        description="Items within reach of a home's need, in the same category, ranked with a one-line reason. If the AI is slow or unavailable, the nearest items come first."
      />

      <div className="grid gap-8 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-12">
        {/* Controls */}
        <aside className="space-y-6 lg:sticky lg:top-28 lg:self-start">
          <div role="tablist" aria-label="Match direction" className="flex gap-6 border-b border-wash-300">
            {(
              [
                ['need', 'Items for a need'],
                ['listing', 'Homes for an item'],
              ] as const
            ).map(([d, label]) => (
              <button
                key={d}
                type="button"
                role="tab"
                aria-selected={direction === d}
                onClick={() => setDirection(d)}
                className={cx(
                  '-mb-px border-b-[3px] pb-2.5 text-base font-semibold',
                  direction === d ? 'border-haldi-500 text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-900',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {loading ? (
            <Spinner label="Loading…" />
          ) : direction === 'need' ? (
            <Field label={isOrg ? 'Your need item' : 'Need item'} htmlFor="need-item">
              <select
                id="need-item"
                className={inputClass}
                value={selectedNeedItemId}
                onChange={(e) => setParams({ needItem: e.target.value }, { replace: true })}
              >
                {itemChoices.length === 0 && <option value="">No open items</option>}
                {itemChoices.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.title} ({remaining(i)} still needed)
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <Field label="Item" htmlFor="listing">
              <select
                id="listing"
                className={inputClass}
                value={selectedListingId}
                onChange={(e) => setParams({ listing: e.target.value }, { replace: true })}
              >
                {listingChoices.length === 0 && <option value="">No available items</option>}
                {listingChoices.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.title} ({l.area})
                  </option>
                ))}
              </select>
            </Field>
          )}

          <fieldset>
            <legend className="type-compact mb-2 text-[15px] text-ink-800">Distance from the home</legend>
            <div className="flex flex-wrap gap-2">
              {RADIUS_OPTIONS.map((r) => (
                <ToggleChip key={r} active={radiusKm === r} onClick={() => setRadiusKm(r)}>
                  {r} km
                </ToggleChip>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="type-compact mb-2 text-[15px] text-ink-800">Order</legend>
            <div className="flex flex-wrap gap-2">
              <ToggleChip active={aiRanking} onClick={() => setAiRanking(true)}>
                Best fit (AI)
              </ToggleChip>
              <ToggleChip active={!aiRanking} onClick={() => setAiRanking(false)}>
                Nearest first
              </ToggleChip>
            </div>
          </fieldset>

          {direction === 'need' && isOrg && (
            <Field
              label="If the donor hasn't chosen delivery"
              htmlFor="fallback-delivery"
              hint="The donor's own choice always wins."
            >
              <select
                id="fallback-delivery"
                className={inputClass}
                value={fallbackDelivery}
                onChange={(e) => setFallbackDelivery(e.target.value as 'volunteer' | 'donor')}
              >
                <option value="volunteer">Ask an 18+ volunteer to collect</option>
                <option value="donor">Ask the donor to drop it off</option>
              </select>
            </Field>
          )}
        </aside>

        {/* Results */}
        <section className="min-w-0 space-y-5" aria-live="polite">
          {message && <Notice tone={message.tone}>{message.text}</Notice>}

          {direction === 'need' && selectedItem && (
            <div className="rounded-[var(--radius-card)] bg-white p-5">
              <p className="text-[15px] text-ink-500">
                {orgById.get(selectedItem.orgId)?.name}, {needById.get(selectedItem.needId)?.title}
              </p>
              <h2 className="type-heading mt-1 mb-3 text-xl">{selectedItem.title}</h2>
              <SetuBar item={selectedItem} />
            </div>
          )}

          {matching ? (
            <Spinner label="Finding matches…" />
          ) : direction === 'need' ? (
            !needResult ? (
              <EmptyState title="Nothing to match yet">Post a need first, or pick another item.</EmptyState>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-[15px] text-ink-500">
                    <strong className="text-ink-900">{needResult.matches.length}</strong> items within {needResult.radiusKm} km
                    {needResult.candidateCount >= needResult.maxCandidates && ` (top ${needResult.maxCandidates})`}
                  </p>
                  <SourceNote source={needResult.source} reason={needResult.fallbackReason} aiRequested={aiRanking} count={needResult.matches.length} />
                </div>
                {needResult.matches.length === 0 ? (
                  <EmptyState title="No matching items nearby">Try a wider distance.</EmptyState>
                ) : (
                  <ol className="space-y-3">
                    {needResult.matches.map((m) => {
                      const photo = m.listing.photoUrls?.[0];
                      const canReserve = myApprovedOrgIds.has(needResult.organisation.id);
                      return (
                        <li key={m.id} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3 rounded-[var(--radius-card)] bg-white p-4 sm:grid-cols-[2.5rem_5rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4">
                          <span className="type-display text-2xl text-haldi-500">{m.rank}</span>
                          <div className="hidden h-20 w-20 items-center justify-center overflow-hidden rounded-[var(--radius-control)] bg-wash-100 sm:flex">
                            {photo ? (
                              <img src={photo} alt="" className="h-full w-full object-cover" />
                            ) : (
                              <CategoryGlyph category={m.listing.category} className="h-8 w-8 text-ink-500" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <h3 className="type-heading text-lg leading-snug">{m.listing.title}</h3>
                            <p className="type-compact mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-ink-500">
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="h-3.5 w-3.5" aria-hidden />
                                {m.listing.area}, {m.distanceKm.toFixed(1)} km
                              </span>
                              <span>{m.listing.quantity} items</span>
                              <span>{CONDITION_LABELS[m.listing.condition]}</span>
                              {m.listing.pickupSlot && <span>{slotLabel(m.listing.pickupSlot)}</span>}
                            </p>
                            <p className="mt-2 text-[15px] text-ink-700">{m.reason}</p>
                            <div className="mt-2">
                              <DeliveryNote listing={m.listing} />
                            </div>
                          </div>
                          {canReserve && (
                            <Button
                              className="col-span-2 sm:col-span-1"
                              onClick={() => reserve(m.listing, needResult.needItem.id)}
                              loading={reservingId === m.listing.id}
                            >
                              Reserve for this need
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </>
            )
          ) : !listingResult ? (
            <EmptyState title="No item selected">List an item first, then come back to see which homes need it.</EmptyState>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[15px] text-ink-500">
                  Homes within {listingResult.radiusKm} km that need{' '}
                  <strong className="text-ink-900">{CATEGORY_LABELS[listingResult.listing.category].toLowerCase()}</strong>
                </p>
                <SourceNote source={listingResult.source} reason={listingResult.fallbackReason} aiRequested={aiRanking} count={listingResult.matches.length} />
              </div>
              {listingResult.matches.length === 0 ? (
                <EmptyState title="No home needs this nearby yet">Try a wider distance, or check back later.</EmptyState>
              ) : (
                <ol className="space-y-3">
                  {listingResult.matches.map((m) => (
                    <li key={m.id} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3 rounded-[var(--radius-card)] bg-white p-4 sm:grid-cols-[2.5rem_minmax(0,1fr)]">
                      <span className="type-display text-2xl text-haldi-500">{m.rank}</span>
                      <div className="min-w-0">
                        <p className="text-[15px]">
                          <span className="font-semibold text-neel-600">{m.organisation.name}</span>
                          <span className="text-ink-500">
                            , {m.organisation.area}, {m.distanceKm.toFixed(1)} km
                          </span>
                        </p>
                        <h3 className="type-heading mt-1 text-lg leading-snug">
                          {m.needItem.title}: {m.remainingQuantity} still needed
                        </h3>
                        <p className="mt-1 text-[15px] text-ink-700">{m.reason}</p>
                        <div className="mt-3 max-w-md">
                          <SetuBar item={m.needItem} compact />
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
              <p className="text-sm text-ink-500">
                The home reserves your item from their side; you'll see it under your handoffs on the{' '}
                <TextLink to="/donor">Donate</TextLink> page.
              </p>
            </>
          )}
        </section>
      </div>
    </>
  );
}
