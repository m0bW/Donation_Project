import { useCallback, useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Organisation, PublicListing } from '../../shared/types';
import { ListingCard } from '../components/cards';
import { Badge, Button, EmptyState, Notice, PageHeader, Panel, inputClass } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

const ORDER = { pending: 0, rejected: 1, approved: 2 } as const;

function OrgRow({ org, onReview }: { org: Organisation; onReview: (id: string, status: 'approved' | 'rejected', reason?: string) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);

  const act = async (status: 'approved' | 'rejected') => {
    setBusy(true);
    try {
      await onReview(org.id, status, status === 'rejected' ? reason || undefined : undefined);
      setRejecting(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="type-heading text-lg">{org.name}</h3>
            <Badge tone={org.status === 'approved' ? 'neem' : org.status === 'pending' ? 'haldi' : 'manjistha'}>{org.status === 'approved' ? 'Approved' : org.status === 'pending' ? 'Waiting for review' : 'Rejected'}</Badge>
            {org.isDemo && <Badge>Demo</Badge>}
          </div>
          <p className="mt-1 text-sm text-ink-500">{org.area}: {org.address}</p>
          {org.description && <p className="mt-1 text-sm text-ink-700">{org.description}</p>}
          {org.rejectionReason && <p className="mt-1 text-sm text-manjistha-700">Reason: {org.rejectionReason}</p>}
        </div>
        {org.status !== 'approved' && !rejecting && (
          <div className="flex shrink-0 gap-2">
            <Button variant="approve" size="sm" onClick={() => act('approved')} loading={busy}>
              Approve
            </Button>
            {org.status === 'pending' && (
              <Button variant="danger" size="sm" onClick={() => setRejecting(true)}>
                Reject
              </Button>
            )}
          </div>
        )}
      </div>
      {rejecting && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            aria-label={`Reason for rejecting ${org.name}`}
            className={inputClass}
            placeholder="Reason the organisation will see"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button variant="danger" onClick={() => act('rejected')} loading={busy}>
            Reject
          </Button>
          <Button variant="ghost" onClick={() => setRejecting(false)}>
            Cancel
          </Button>
        </div>
      )}
    </li>
  );
}

export function AdminPage() {
  const { user } = useAuth();
  const [orgs, setOrgs] = useState<Organisation[]>([]);
  const [listings, setListings] = useState<PublicListing[]>([]);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const load = useCallback(async () => {
    const [o, l] = await Promise.all([api.listOrganisations(), api.listListings()]);
    setOrgs(o.organisations);
    setListings(l.listings);
  }, []);

  useEffect(() => {
    if (user?.roles.includes('admin')) void load();
  }, [load, user]);

  if (!user?.roles.includes('admin')) {
    return (
      <>
        <PageHeader title="Admin review" />
        <Notice tone="error" title="Admins only">Admin access is granted by the platform team. Nobody can give it to themselves.</Notice>
      </>
    );
  }

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setMessage(null);
    try {
      await fn();
      await load();
      setMessage({ tone: 'success', text: ok });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Something went wrong.' });
    }
  };

  const sorted = [...orgs].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const pendingCount = orgs.filter((o) => o.status === 'pending').length;
  const live = listings.filter((l) => l.status !== 'removed');

  return (
    <>
      <PageHeader
        title="Admin review"
        description="Approve organisations before they can post needs, and remove anything that breaks the rules."
        actions={
          <Button
            variant="secondary"
            onClick={() => run(api.resetDemoSeed, 'Demo data restored: 3 organisations, 6 needs, 8 listings, 4 volunteers.')}
          >
            <RotateCcw className="h-4 w-4" aria-hidden />
            Reset demo data
          </Button>
        }
      />
      {message && <Notice tone={message.tone} className="mb-6">{message.text}</Notice>}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:gap-8">
        <Panel title="Organisations" description={pendingCount ? `${pendingCount} waiting for review` : 'Nothing waiting'}>
          {sorted.length === 0 ? (
            <EmptyState title="No organisations yet" />
          ) : (
            <ul className="divide-y divide-wash-200">
              {sorted.map((o) => (
                <OrgRow
                  key={o.id}
                  org={o}
                  onReview={(id, status, reason) =>
                    run(() => api.reviewOrganisation(id, { status, rejectionReason: reason }), `${o.name} ${status}.`)
                  }
                />
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Listings" description={`${live.length} live`}>
          {live.length === 0 ? (
            <EmptyState title="No live listings" />
          ) : (
            <ul className="divide-y divide-wash-200">
              {live.map((l) => (
                <li key={l.id} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <ListingCard listing={l} row />
                  </div>
                  <Button variant="danger" size="sm" onClick={() => run(() => api.removeListing(l.id), `Removed "${l.title}".`)}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
