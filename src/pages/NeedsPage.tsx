import { useEffect, useMemo, useState } from 'react';
import { ALLOWED_CATEGORIES, CATEGORY_LABELS, type AllowedCategory } from '../../shared/constants';
import type { Need, NeedItem, Organisation } from '../../shared/types';
import { NeedCard } from '../components/cards';
import { EmptyState, Notice, PageHeader, Spinner, ToggleChip } from '../components/ui';
import { api } from '../lib/api';

const URGENCY_ORDER = { high: 0, medium: 1, low: 2 } as const;

export function NeedsPage() {
  const [needs, setNeeds] = useState<Need[]>([]);
  const [items, setItems] = useState<NeedItem[]>([]);
  const [orgs, setOrgs] = useState<Organisation[]>([]);
  const [category, setCategory] = useState<AllowedCategory | 'all'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.listNeeds(), api.listOrganisations()])
      .then(([n, o]) => {
        setNeeds(n.needs);
        setItems(n.needItems);
        setOrgs(o.organisations);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load needs'))
      .finally(() => setLoading(false));
  }, []);

  const orgById = useMemo(() => new Map(orgs.map((o) => [o.id, o])), [orgs]);
  const visible = useMemo(
    () =>
      needs
        .filter((n) => n.status === 'open' && orgById.get(n.orgId)?.status === 'approved')
        .filter((n) => category === 'all' || items.some((i) => i.needId === n.id && i.category === category))
        .sort((a, b) => URGENCY_ORDER[a.urgency] - URGENCY_ORDER[b.urgency]),
    [needs, items, orgById, category],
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
        title="Needs in Hyderabad"
        description="Posted by children's homes that an admin has verified. The bar under each item shows what has arrived, what neighbours have promised, and what is still missing."
      />

      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Filter by category">
          <ToggleChip active={category === 'all'} onClick={() => setCategory('all')}>
            All
          </ToggleChip>
          {ALLOWED_CATEGORIES.map((c) => (
            <ToggleChip key={c} active={category === c} onClick={() => setCategory(c)}>
              {CATEGORY_LABELS[c]}
            </ToggleChip>
          ))}
        </div>
        {!loading && (
          <p className="text-sm text-ink-500">
            <strong className="text-ink-900">{visible.length}</strong> open needs,{' '}
            <strong className="text-ink-900">{totals.received}</strong> of {totals.wanted} items received
          </p>
        )}
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {loading ? (
        <Spinner label="Loading needs…" />
      ) : visible.length === 0 ? (
        <EmptyState title="No open needs in this category">Try another category, or check back soon.</EmptyState>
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
