import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Clock, HeartHandshake, MapPin, PackageCheck, Users } from 'lucide-react';
import type { ImpactSummary, LocalityImpact } from '../../shared/impact';
import {
  Badge,
  ButtonLink,
  CategoryGlyph,
  EmptyState,
  Notice,
  PageHeader,
  Panel,
  Section,
  SetuBar,
  Spinner,
  TextLink,
  ToggleChip,
  UrgencyBadge,
} from '../components/ui';
import { api } from '../lib/api';

function LocalityBar({ loc }: { loc: LocalityImpact }) {
  const denom = Math.max(loc.itemsWanted, loc.itemsDelivered, 1);
  const received = Math.min(loc.itemsDelivered, denom);
  const pledgedOnly = Math.min(Math.max(loc.itemsPledged - loc.itemsDelivered, 0), denom - received);
  const filledPct = Math.min(100, ((received + pledgedOnly) / denom) * 100);
  const receivedInFilledPct = received + pledgedOnly > 0 ? (received / (received + pledgedOnly)) * 100 : 0;

  return (
    <div
      role="img"
      aria-label={`${loc.area}: ${loc.itemsDelivered} delivered, ${pledgedOnly} pledged, ${loc.itemsWanted} wanted`}
      className="mt-2.5 h-2 w-full overflow-hidden rounded-[3px] bg-wash-200"
    >
      <div className="animate-setu-draw flex h-full origin-left" style={{ width: `${filledPct}%` }}>
        <span className="h-full bg-neem-600" style={{ width: `${receivedInFilledPct}%` }} />
        <span className="h-full flex-1 bg-haldi-500" />
      </div>
    </div>
  );
}

export function ImpactPage() {
  const [includeDemo, setIncludeDemo] = useState(true);
  const [summary, setSummary] = useState<ImpactSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getImpact(includeDemo)
      .then((res) => {
        if (active) setSummary(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Could not load impact data.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [includeDemo]);

  const totals = summary?.totals;
  const pledgedOnlyTotal = totals ? Math.max(totals.itemsPledged - totals.itemsDelivered, 0) : 0;

  return (
    <>
      <PageHeader
        title="Hyderabad impact"
        description="Live totals calculated from verified homes, item deliveries, and confirmed volunteer hours. Exact addresses and personal details never appear here."
        actions={
          summary?.hasDemoData ? (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Data scope">
              <ToggleChip active={includeDemo} onClick={() => setIncludeDemo(true)}>
                All Hyderabad data
              </ToggleChip>
              <ToggleChip active={!includeDemo} onClick={() => setIncludeDemo(false)}>
                Live activity only
              </ToggleChip>
            </div>
          ) : undefined
        }
      />

      {error && <Notice tone="error" className="mb-6">{error}</Notice>}

      {loading && !summary ? (
        <Spinner label="Calculating impact across Hyderabad…" />
      ) : summary && totals ? (
        <div className="grid gap-x-10 gap-y-10 lg:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="min-w-0 space-y-10">
            {summary.includesDemoData && (
              <Notice tone="info" title="DEMO DATA — HYDERABAD">
                These figures include the Hyderabad seed records alongside any donations or deliveries you record locally.
                {summary.hasLiveData ? ' Switch to "Live activity only" above to inspect real records alone.' : ''}
              </Notice>
            )}

            {/* Grounded hero statement + 3 core metrics */}
            <section aria-labelledby="impact-summary-heading" className="rounded-[var(--radius-card)] bg-white p-6 sm:p-8">
              <h2 id="impact-summary-heading" className="type-display max-w-[24ch] text-[2rem] sm:text-[2.625rem]">
                <span className="text-neem-700">{totals.itemsDelivered} items</span> delivered across{' '}
                {totals.approvedOrganisations} verified {totals.approvedOrganisations === 1 ? 'home' : 'homes'} in Hyderabad.
              </h2>
              <p className="mt-3 max-w-2xl text-[16px] text-ink-700">
                Neighbours have pledged {pledgedOnlyTotal} more items towards {totals.openNeeds} open{' '}
                {totals.openNeeds === 1 ? 'need' : 'needs'}, and {totals.activeVolunteers} verified 18+{' '}
                {totals.activeVolunteers === 1 ? 'volunteer has' : 'volunteers have'} contributed{' '}
                {totals.confirmedVolunteerHours} confirmed hours.
              </p>

              <dl className="mt-7 grid gap-6 border-t border-wash-200 pt-6 sm:grid-cols-3">
                <div>
                  <dt className="type-compact flex items-center gap-1.5 text-[14px] text-ink-500">
                    <PackageCheck className="h-4 w-4 text-neem-600" aria-hidden />
                    Items delivered
                  </dt>
                  <dd className="type-display mt-1.5 text-[2.75rem] tabular-nums text-neem-700">
                    {totals.itemsDelivered}
                  </dd>
                  <p className="mt-1 text-sm text-ink-500">
                    {totals.deliveriesCompleted > 0
                      ? `${totals.deliveriesCompleted} handoffs confirmed`
                      : `of ${totals.itemsWanted} items requested`}
                  </p>
                </div>

                <div className="sm:border-l sm:border-wash-200 sm:pl-6">
                  <dt className="type-compact flex items-center gap-1.5 text-[14px] text-ink-500">
                    <CheckCircle2 className="h-4 w-4 text-neel-600" aria-hidden />
                    Needs completed
                  </dt>
                  <dd className="type-display mt-1.5 text-[2.75rem] tabular-nums text-neel-600">
                    {totals.needsCompleted}
                  </dd>
                  <p className="mt-1 text-sm text-ink-500">
                    {totals.openNeeds} open {totals.openNeeds === 1 ? 'need' : 'needs'} active
                  </p>
                </div>

                <div className="sm:border-l sm:border-wash-200 sm:pl-6">
                  <dt className="type-compact flex items-center gap-1.5 text-[14px] text-ink-500">
                    <Clock className="h-4 w-4 text-ink-700" aria-hidden />
                    Volunteer hours
                  </dt>
                  <dd className="type-display mt-1.5 text-[2.75rem] tabular-nums text-ink-900">
                    {totals.confirmedVolunteerHours}
                  </dd>
                  <p className="mt-1 text-sm text-ink-500">
                    across {totals.activeVolunteers} verified 18+ volunteers
                  </p>
                </div>
              </dl>
            </section>

            {/* Category breakdown */}
            <Section
              title="By item category"
              description="Only the six allowed household categories. Green shows delivered items, turmeric shows pledged, and wash shows remaining shortfall."
            >
              <div className="grid gap-4 md:grid-cols-2">
                {summary.byCategory.map((cat) => {
                  const hasNeedData = cat.itemsWanted > 0 || cat.itemsDelivered > 0 || cat.itemsPledged > 0;
                  return (
                    <article key={cat.category} className="rounded-[var(--radius-card)] bg-white p-5">
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] bg-wash-100 text-neel-600">
                            <CategoryGlyph category={cat.category} className="h-5 w-5" />
                          </span>
                          <h3 className="type-heading text-lg">{cat.label}</h3>
                        </div>
                        <span className="type-compact text-sm text-ink-500">
                          {cat.availableListings} {cat.availableListings === 1 ? 'listing' : 'listings'} ready
                        </span>
                      </div>

                      {hasNeedData ? (
                        <SetuBar
                          item={{
                            quantityWanted: Math.max(cat.itemsWanted, cat.itemsDelivered),
                            quantityPledged: cat.itemsPledged,
                            quantityReceived: cat.itemsDelivered,
                          }}
                        />
                      ) : (
                        <p className="text-sm text-ink-500">
                          No open or past requests in this category yet
                          {cat.availableListingItems > 0 ? ` — ${cat.availableListingItems} items offered by donors.` : '.'}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
            </Section>

            {/* Hyderabad locality breakdown */}
            <Section
              title="Across Hyderabad localities"
              description="Coarse neighbourhood activity combining receiving homes, donor offers, and verified volunteers."
            >
              {summary.byLocality.length === 0 ? (
                <EmptyState title="No locality activity recorded yet">
                  Once an organisation is approved or a neighbour lists an item, locality totals appear here.
                </EmptyState>
              ) : (
                <div className="rounded-[var(--radius-card)] bg-white px-5 py-2 sm:px-6">
                  <ul className="divide-y divide-wash-200">
                    {summary.byLocality.map((loc) => (
                      <li key={loc.area} className="py-4">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <h3 className="type-heading inline-flex items-center gap-1.5 text-lg">
                              <MapPin className="h-4 w-4 text-neel-600" aria-hidden />
                              {loc.area}
                            </h3>
                            {loc.approvedOrganisations > 0 && (
                              <Badge tone="neem">
                                {loc.approvedOrganisations} verified {loc.approvedOrganisations === 1 ? 'home' : 'homes'}
                              </Badge>
                            )}
                            {loc.needsCompleted > 0 && (
                              <Badge tone="neel">
                                {loc.needsCompleted} {loc.needsCompleted === 1 ? 'need' : 'needs'} completed
                              </Badge>
                            )}
                          </div>

                          <div className="type-compact flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-700 tabular-nums">
                            <span>
                              <strong className="text-neem-700">{loc.itemsDelivered}</strong> delivered
                            </span>
                            <span>
                              <strong>{loc.openNeeds}</strong> open {loc.openNeeds === 1 ? 'need' : 'needs'}
                            </span>
                            <span>
                              <strong>{loc.availableListings}</strong> {loc.availableListings === 1 ? 'listing' : 'listings'}
                            </span>
                            <span>
                              <strong>{loc.volunteerHours}</strong> vol. hrs ({loc.volunteerCount})
                            </span>
                          </div>
                        </div>

                        {(loc.itemsWanted > 0 || loc.itemsDelivered > 0) && <LocalityBar loc={loc} />}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Section>
          </div>

          {/* Right rail */}
          <aside className="space-y-8 lg:sticky lg:top-24 lg:self-start">
            <section className="rounded-[var(--radius-card)] bg-neel-600 p-6 text-white">
              <div className="flex items-center justify-between">
                <p className="text-sm text-neel-100">Ready to match</p>
                <HeartHandshake className="h-5 w-5 text-haldi-500" aria-hidden />
              </div>
              <p className="type-display mt-3 text-[3.25rem] tabular-nums text-haldi-500">
                {totals.availableListingItems}
              </p>
              <p className="text-sm text-neel-100">
                items across {totals.availableListings} available donor {totals.availableListings === 1 ? 'listing' : 'listings'}
              </p>

              <dl className="mt-5 space-y-2.5 border-t border-white/20 pt-4 text-sm">
                <div className="flex items-center justify-between">
                  <dt className="text-neel-100">Verified homes</dt>
                  <dd className="font-semibold tabular-nums">{totals.approvedOrganisations}</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-neel-100">Deliveries in progress</dt>
                  <dd className="font-semibold tabular-nums">{totals.deliveriesInProgress}</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-neel-100">Active volunteers</dt>
                  <dd className="inline-flex items-center gap-1 font-semibold tabular-nums">
                    <Users className="h-3.5 w-3.5 text-haldi-400" aria-hidden />
                    {totals.activeVolunteers}
                  </dd>
                </div>
              </dl>

              <div className="mt-6 flex flex-col gap-2.5">
                <ButtonLink to="/donor/new" variant="onDark">
                  List an item
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </ButtonLink>
                <LinkToNeeds />
              </div>
            </section>

            {summary.fulfilledNeeds.length > 0 && (
              <Panel tone="quiet" title="Completed needs">
                <ul className="space-y-4">
                  {summary.fulfilledNeeds.map((n) => (
                    <li key={n.id} className="rounded-[var(--radius-card)] bg-white p-4">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <Badge tone="neem">Fulfilled</Badge>
                        <span className="text-xs text-ink-500">{n.orgArea}</span>
                      </div>
                      <p className="type-heading text-base leading-snug">{n.title}</p>
                      <p className="mt-1 text-sm text-ink-500">{n.orgName}</p>
                      <p className="type-compact mt-2 text-sm text-neem-700 tabular-nums">
                        {n.quantityReceived} of {n.quantityWanted} items received
                      </p>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}

            <Panel
              tone="quiet"
              title="Closest to completion"
              actions={summary.closestNeeds.length > 0 ? <TextLink to="/needs">All needs</TextLink> : undefined}
            >
              {summary.closestNeeds.length === 0 ? (
                <p className="text-[15px] text-ink-500">
                  No open needs in this view yet. Homes post needs after admin approval.
                </p>
              ) : (
                <ul className="space-y-4">
                  {summary.closestNeeds.map((n) => (
                    <li key={n.id} className="rounded-[var(--radius-card)] bg-white p-4">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <UrgencyBadge urgency={n.urgency} />
                        <span className="text-xs text-ink-500">{n.orgArea}</span>
                      </div>
                      <p className="type-heading text-base leading-snug">{n.title}</p>
                      <p className="mt-0.5 mb-3 text-sm text-ink-500">{n.orgName}</p>
                      <SetuBar
                        compact
                        item={{
                          quantityWanted: n.quantityWanted,
                          quantityPledged: n.quantityPledged,
                          quantityReceived: n.quantityReceived,
                        }}
                      />
                      <p className="type-compact mt-2 text-xs text-ink-500 tabular-nums">
                        {n.quantityReceived} received · {Math.max(n.quantityPledged - n.quantityReceived, 0)} pledged ·{' '}
                        {Math.max(n.quantityWanted - Math.max(n.quantityPledged, n.quantityReceived), 0)} still needed
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </aside>
        </div>
      ) : null}
    </>
  );
}

function LinkToNeeds() {
  return (
    <Link
      to="/needs"
      className="inline-flex h-11 items-center justify-center rounded-[var(--radius-control)] border border-white/25 bg-neel-700 px-4 text-[15px] font-semibold whitespace-nowrap text-white transition-colors hover:border-white/50 hover:bg-neel-800"
    >
      Browse open needs
    </Link>
  );
}
