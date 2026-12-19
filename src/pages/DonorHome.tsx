import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera } from 'lucide-react';
import { NEED_PRIORITY_RANK } from '../../shared/constants';
import type { Need, NeedItem, Organisation, PublicListing } from '../../shared/types';
import { ActiveRequestsSection } from '../components/ActiveRequestsSection';
import { ListingCard, NeedCard } from '../components/cards';
import { ButtonLink, EmptyState, Notice, Panel, Section, SetuBar, Spinner, TextLink, UrgencyBadge } from '../components/ui';
import { api, type SearchParams } from '../lib/api';
import { FilterBar } from '../components/FilterBar';
import { useT } from '../i18n';
import { WinterDrive } from '../components/WinterDrive';
import { useAuth } from '../lib/auth';


function stillNeeded(i: NeedItem) {
  return Math.max(i.quantityWanted - Math.max(i.quantityPledged, i.quantityReceived), 0);
}

function lowerFirst(s: string) {
  return /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

export function DonorHome() {
  const { user } = useAuth();
  const isDonor = Boolean(user?.roles.includes('donor'));
  const [listings, setListings] = useState<PublicListing[]>([]);
  const t = useT();
  // Item 8: search the items neighbours are giving.
  const [itemFilters, setItemFilters] = useState<SearchParams>({});
  useEffect(() => {
    api
      .listListings(itemFilters)
      .then((r) => setListings(r.listings))
      .catch(() => {});
  }, [itemFilters]);
  const [mine, setMine] = useState<PublicListing[]>([]);
  const [needs, setNeeds] = useState<Need[]>([]);
  const [needItems, setNeedItems] = useState<NeedItem[]>([]);
  const [orgs, setOrgs] = useState<Organisation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      api.listListings(),
      api.listNeeds(),
      api.listOrganisations(),
      isDonor ? api.myListings() : Promise.resolve({ listings: [] as PublicListing[] }),
    ])
      .then(([l, n, o, m]) => {
        setListings(l.listings);
        setNeeds(n.needs);
        setNeedItems(n.needItems);
        setOrgs(o.organisations);
        setMine(m.listings);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load the page.'))
      .finally(() => setLoading(false));
  }, [isDonor, user?.id]);

  const orgById = useMemo(() => new Map(orgs.map((o) => [o.id, o])), [orgs]);
  const openNeeds = useMemo(
    () =>
      needs
        .filter((n) => n.status === 'open' && orgById.get(n.orgId)?.status === 'approved')
        .sort((a, b) => NEED_PRIORITY_RANK[a.urgency] - NEED_PRIORITY_RANK[b.urgency]),
    [needs, orgById],
  );

  // The hero: the single most urgent item with the biggest shortfall.
  const hero = useMemo(() => {
    let best: { need: Need; item: NeedItem } | null = null;
    for (const need of openNeeds) {
      for (const item of needItems.filter((i) => i.needId === need.id)) {
        if (stillNeeded(item) === 0) continue;
        if (
          !best ||
          NEED_PRIORITY_RANK[need.urgency] < NEED_PRIORITY_RANK[best.need.urgency] ||
          (need.urgency === best.need.urgency && stillNeeded(item) > stillNeeded(best.item))
        ) {
          best = { need, item };
        }
      }
    }
    return best;
  }, [openNeeds, needItems]);

  const moreNeeds = openNeeds.filter((n) => n.id !== hero?.need.id).slice(0, 4);
  const mineIds = new Set(mine.map((l) => l.id));
  const others = listings.filter((l) => !mineIds.has(l.id) && l.status === 'available');
  const heroOrg = hero ? orgById.get(hero.need.orgId) : undefined;

  const cta = isDonor ? (
    <ButtonLink to="/donor/new" size="lg">
      <Camera className="h-5 w-5" aria-hidden />
      List an item
    </ButtonLink>
  ) : (
    <ButtonLink to="/auth" size="lg">
      {user ? 'Turn on donating' : t('give.signInToGive')}
    </ButtonLink>
  );

  return (
    <div className="grid grid-cols-1 gap-x-12 gap-y-12 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-12">
        {/* Hero: the real, current shortfall */}
        <section aria-labelledby="hero-title">
          {loading ? (
            <Spinner label="Finding what's needed most…" />
          ) : hero && heroOrg ? (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                <UrgencyBadge urgency={hero.need.urgency} />
                <span className="text-[15px] text-ink-500">{heroOrg.area}, Hyderabad</span>
              </div>
              <h1 id="hero-title" className="type-display max-w-[16ch] text-[2.5rem] sm:text-[3.5rem] lg:text-[4rem]">
                {heroOrg.name} needs{' '}
                {stillNeeded(hero.item)} more{' '}
                {lowerFirst(hero.item.title)}.
              </h1>
              <p className="mt-4 max-w-xl text-[17px] text-ink-700">
                Part of "{hero.need.title}". Give clothes, books, toys, stationery, blankets or utensils you no longer use.
                Never money, cooked food or medicines.
              </p>
              <div className="mt-6 max-w-xl">
                <SetuBar item={hero.item} size="lg" />
              </div>
              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
                {cta}
                <TextLink to="/needs">{t('give.seeAllNeeds', { n: openNeeds.length })}</TextLink>
              </div>
            </>
          ) : (
            <>
              <h1 id="hero-title" className="type-display text-[2.5rem] sm:text-[3.5rem]">
                {t('give.heroFallback')}
              </h1>
              <p className="mt-4 max-w-xl text-[17px] text-ink-700">Verified children's homes across Hyderabad post what they need here.</p>
              <div className="mt-8">{cta}</div>
            </>
          )}
          {error && <Notice tone="error" className="mt-6">{error}</Notice>}
        </section>

        {!loading && <WinterDrive needs={needs} items={needItems} orgs={orgs} className="rounded-[var(--radius-card)]" />}

        {moreNeeds.length > 0 && (
          <Section title={t('give.alsoNeeded')} actions={<TextLink to="/needs">{t('give.allNeeds')}</TextLink>}>
            <div className="grid gap-4 xl:grid-cols-2">
              {moreNeeds.map((need) => (
                <NeedCard
                  key={need.id}
                  need={need}
                  items={needItems.filter((ni) => ni.needId === need.id)}
                  orgName={orgById.get(need.orgId)?.name}
                  orgArea={orgById.get(need.orgId)?.area}
                  verifiedAt={orgById.get(need.orgId)?.verification?.checkedAt}
                />
              ))}
            </div>
          </Section>
        )}

        <Section title={t('give.neighbours')} description={t('give.neighboursBody')}>
          <div className="mb-5">
            <FilterBar value={itemFilters} onChange={setItemFilters} placeholder="filter.searchItems" />
          </div>
          {loading ? (
            <Spinner label="…" />
          ) : others.length === 0 ? (
            <EmptyState title={Object.values(itemFilters).some(Boolean) ? t('filter.noResults') : 'Nothing listed yet'}>
              {Object.values(itemFilters).some(Boolean) ? undefined : 'Be the first to list an item.'}
            </EmptyState>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
              {others.map((l) => (
                <ListingCard key={l.id} listing={l} />
              ))}
            </div>
          )}
        </Section>
      </div>

      <aside className="space-y-10 lg:sticky lg:top-28 lg:self-start">
        {user && <ActiveRequestsSection />}

        {isDonor && (
          <Panel tone="quiet" title={t('give.yourItems')} actions={mine.length > 0 ? <TextLink to="/donor/new">Add</TextLink> : undefined}>
            {mine.length === 0 ? (
              <p className="text-[15px] text-ink-500">
                Nothing yet. One photo is enough; the app fills in the details.
              </p>
            ) : (
              <div className="space-y-2">
                {mine.slice(0, 5).map((l) => (
                  <Link key={l.id} to={`/my-items/${l.id}`} className="block rounded-[var(--radius-card)] ring-neel-300 hover:ring-2">
                    <ListingCard listing={l} showStatus row />
                  </Link>
                ))}
                {mine.some((l) => l.status === 'available') && (
                  <TextLink to={`/matches?listing=${mine.find((l) => l.status === 'available')!.id}`} className="inline-block pt-2 text-[15px]">
                    Which homes need these?
                  </TextLink>
                )}
              </div>
            )}
          </Panel>
        )}

        <Panel tone="quiet" title={t('give.howTitle')}>
          <ol className="space-y-5">
            {[
              ['Photograph the item', 'Only the item: no people, children or ID cards in the frame.'],
              ['Check the details', 'The app suggests a title, category and quantity. Change anything.'],
              ['Hand it over', 'The home collects it, or an 18+ volunteer picks it up from your area.'],
            ].map(([title, body], i) => (
              <li key={title} className="grid grid-cols-[2rem_1fr] gap-3">
                <span className="type-display text-[1.75rem] leading-none text-haldi-500">{i + 1}</span>
                <span>
                  <span className="block font-semibold text-ink-900">{title}</span>
                  <span className="text-[15px] text-ink-500">{body}</span>
                </span>
              </li>
            ))}
          </ol>
        </Panel>
      </aside>
    </div>
  );
}
