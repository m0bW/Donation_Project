import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Need, NeedItem, Organisation } from '../../shared/types';
import { FilterBar } from '../components/FilterBar';
import { NeedCard } from '../components/cards';
import { EmptyState, Notice, PageHeader, Spinner } from '../components/ui';
import { useT } from '../i18n';
import { api, type SearchParams } from '../lib/api';

const URGENCY_ORDER = { high: 0, medium: 1, low: 2 } as const;

export function NeedsPage() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  // Filters live in the URL so a filtered list can be shared or bookmarked.
  const filters: SearchParams = {
    q: params.get('q') ?? undefined,
    category: params.get('category') ?? undefined,
    area: params.get('area') ?? undefined,
    urgency: params.get('urgency') ?? undefined,
  };
  const setFilters = (f: SearchParams) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v) next.set(k, v);
    setParams(next, { replace: true });
  };

  const [needs, setNeeds] = useState<Need[]>([]);
  const [items, setItems] = useState<NeedItem[]>([]);
  const [orgs, setOrgs] = useState<Organisation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const key = params.toString();

  useEffect(() => {
    setLoading(true);
    Promise.all([api.listNeeds(filters), api.listOrganisations()])
      .then(([n, o]) => {
        setNeeds(n.needs);
        setItems(n.needItems);
        setOrgs(o.organisations);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load needs'))
      .finally(() => setLoading(false));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const orgById = useMemo(() => new Map(orgs.map((o) => [o.id, o])), [orgs]);
  const visible = useMemo(
    () =>
      needs
        .filter((n) => n.status === 'open' && orgById.get(n.orgId)?.status === 'approved')
        .sort((a, b) => URGENCY_ORDER[a.urgency] - URGENCY_ORDER[b.urgency]),
    [needs, orgById],
  );

  const totals = useMemo(() => {
    const open = items.filter((i) => visible.some((n) => n.id === i.needId));
    return {
      wanted: open.reduce((s, i) => s + i.quantityWanted, 0),
      received: open.reduce((s, i) => s + i.quantityReceived, 0),
    };
  }, [items, visible]);

  return (
    <>
      <PageHeader
        title="What homes need"
        description="Verified children's homes in Hyderabad. The bar under each item shows what has arrived, what neighbours have promised, and what is still missing."
      />

      <div className="mb-6 space-y-3">
        <FilterBar value={filters} onChange={setFilters} placeholder="filter.searchNeeds" withUrgency />
        {!loading && (
          <p className="text-sm text-ink-500">
            <strong className="text-ink-900">{visible.length}</strong> open needs, <strong className="text-ink-900">{totals.received}</strong> of{' '}
            {totals.wanted} items received
          </p>
        )}
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {loading ? (
        <Spinner label="…" />
      ) : visible.length === 0 ? (
        <EmptyState title={t('filter.noResults')} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:gap-6">
          {visible.map((need) => (
            <NeedCard
              key={need.id}
              need={need}
              items={items.filter((i) => i.needId === need.id)}
              orgName={orgById.get(need.orgId)?.name}
              orgArea={orgById.get(need.orgId)?.area}
            />
          ))}
        </div>
      )}
    </>
  );
}
