import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileText, RotateCcw, ShieldCheck } from 'lucide-react';
import { LiveTripsTab, PeopleTab, ReportsTab, StuckTab } from '../components/AdminTools';
import type { PublicListing } from '../../shared/types';
import { ListingCard } from '../components/cards';
import { Badge, Button, CheckRow, EmptyState, Notice, PageHeader, Panel, cx, inputClass } from '../components/ui';

const TABS = [
  ['orgs', 'Organisations'],
  ['reports', 'Reports'],
  ['live', 'Live deliveries'],
  ['handoffs', 'Stuck deliveries'],
  ['people', 'People'],
  ['items', 'Items'],
] as const;
type Tab = (typeof TABS)[number][0];
import { api, type AdminOrganisation } from '../lib/api';
import { useAuth } from '../lib/auth';

const ORDER = { pending: 0, rejected: 1, approved: 2 } as const;

const REG_LABEL: Record<string, string> = {
  cci: 'Child Care Institution (JJ Act)',
  trust: 'Public charitable trust',
  society: 'Registered society',
  section8: 'Section 8 company',
};
const CHECKS = [
  ['certificateChecked', 'Certificate matches the name and address above'],
  ['registrationChecked', 'Registration number checked (for example on the state CCI list or NGO Darpan)'],
  ['phoneChecked', 'Called the phone number and spoke to staff at the home'],
] as const;
type CheckKey = (typeof CHECKS)[number][0];
export type OrgReview = { status: 'approved' | 'rejected'; reason?: string; checks?: Record<CheckKey, boolean>; note?: string };

function OrgRow({ org, onReview }: { org: AdminOrganisation; onReview: (id: string, review: OrgReview) => Promise<void> }) {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState<Record<CheckKey, boolean>>({ certificateChecked: false, registrationChecked: false, phoneChecked: false });
  const allChecked = CHECKS.every(([k]) => checks[k]);

  const act = async (status: 'approved' | 'rejected') => {
    setBusy(true);
    try {
      await onReview(org.id, status === 'approved' ? { status, checks, note: note || undefined } : { status, reason: reason || undefined });
      setRejecting(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="py-5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="type-heading text-lg">{org.name}</h3>
        <Badge tone={org.status === 'approved' ? 'neem' : org.status === 'pending' ? 'haldi' : 'manjistha'}>
          {org.status === 'approved' ? 'Approved' : org.status === 'pending' ? 'Waiting for review' : 'Rejected'}
        </Badge>
        {org.isDemo && <Badge>Demo</Badge>}
      </div>
      <p className="mt-1 text-sm text-ink-500">
        {org.area}: {org.address}
      </p>
      {org.description && <p className="mt-1 text-sm text-ink-700">{org.description}</p>}
      <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-ink-500">Registered as</dt>
        <dd>{org.registrationType ? REG_LABEL[org.registrationType] : <span className="text-manjistha-700">Not given</span>}</dd>
        <dt className="text-ink-500">Registration number</dt>
        <dd className="font-semibold tabular-nums">{org.registrationNumber ?? '—'}</dd>
        {org.darpanId && (
          <>
            <dt className="text-ink-500">NGO Darpan ID</dt>
            <dd className="tabular-nums">{org.darpanId}</dd>
          </>
        )}
        <dt className="text-ink-500">Phone</dt>
        <dd>{org.contactPhone ? <a className="font-semibold text-neel-700 underline underline-offset-4" href={`tel:${org.contactPhone.replace(/\s/g, '')}`}>{org.contactPhone}</a> : '—'}</dd>
        <dt className="text-ink-500">Certificate</dt>
        <dd>
          {org.certificateUrl ? (
            <a className="inline-flex items-center gap-1.5 font-semibold text-neel-700 underline underline-offset-4" href={org.certificateUrl} target="_blank" rel="noreferrer">
              <FileText className="h-4 w-4" aria-hidden /> Open certificate
            </a>
          ) : org.isDemo ? (
            <span className="text-ink-500">Sample home, no file</span>
          ) : (
            <span className="text-manjistha-700">Not uploaded</span>
          )}
        </dd>
      </dl>
      {org.verification && (
        <p className="mt-3 inline-flex items-center gap-1.5 text-sm text-neem-700">
          <ShieldCheck className="h-4 w-4" aria-hidden /> Certificate, registration and phone checked on {new Date(org.verification.checkedAt).toLocaleDateString('en-IN')}
          {org.verification.note ? `. ${org.verification.note}` : ''}
        </p>
      )}
      {org.rejectionReason && <p className="mt-2 text-sm text-manjistha-700">Reason: {org.rejectionReason}</p>}

      {org.status !== 'approved' && !rejecting && (
        <div className="mt-4 rounded-[var(--radius-control)] bg-wash-100 p-4">
          <p className="text-sm font-semibold text-ink-800">Before approving, check all three</p>
          <div className="mt-2 space-y-1">
            {CHECKS.map(([k, label]) => (
              <CheckRow key={k} checked={checks[k]} onChange={(v) => setChecks((c) => ({ ...c, [k]: v }))}>
                {label}
              </CheckRow>
            ))}
          </div>
          <input
            aria-label={`Note about checking ${org.name} (optional)`}
            className={cx(inputClass, 'mt-3')}
            placeholder="Note for the record (optional), e.g. spoke to the warden"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="approve" size="sm" onClick={() => act('approved')} loading={busy} disabled={!allChecked}>
              Approve
            </Button>
            {org.status === 'pending' && (
              <Button variant="danger" size="sm" onClick={() => setRejecting(true)}>
                Reject
              </Button>
            )}
          </div>
        </div>
      )}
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
  const [params, setParams] = useSearchParams();
  const [orgs, setOrgs] = useState<AdminOrganisation[]>([]);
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
  const tab: Tab = (TABS.find(([id]) => id === params.get('tab'))?.[0] ?? 'orgs') as Tab;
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

      {/* Item 10: one tab per job */}
      <div role="tablist" aria-label="Admin sections" className="-mx-4 mb-6 flex gap-5 overflow-x-auto overflow-y-hidden border-b border-wash-300 px-4 pt-1 sm:mx-0 sm:px-0">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setParams(id === 'orgs' ? {} : { tab: id }, { replace: true })}
            className={cx(
              '-mb-px shrink-0 border-b-[3px] pb-2.5 text-base font-semibold whitespace-nowrap',
              tab === id ? 'border-haldi-500 text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-900',
            )}
          >
            {label}
            {id === 'orgs' && pendingCount > 0 && <span className="ml-1.5 text-manjistha-700">({pendingCount})</span>}
          </button>
        ))}
      </div>

      {tab === 'reports' && <ReportsTab onChanged={load} />}
      {tab === 'live' && <LiveTripsTab />}
      {tab === 'handoffs' && <StuckTab />}
      {tab === 'people' && <PeopleTab />}

      <div className="grid gap-6">
        {tab === 'orgs' && <Panel title="Organisations" description={pendingCount ? `${pendingCount} waiting for review` : 'Nothing waiting'}>
          {sorted.length === 0 ? (
            <EmptyState title="No organisations yet" />
          ) : (
            <ul className="divide-y divide-wash-200">
              {sorted.map((o) => (
                <OrgRow
                  key={o.id}
                  org={o}
                  onReview={(id, r) =>
                    run(
                      () => api.reviewOrganisation(id, { status: r.status, rejectionReason: r.reason, note: r.note, ...r.checks }),
                      `${o.name} ${r.status}.`,
                    )
                  }
                />
              ))}
            </ul>
          )}
        </Panel>}

        {tab === 'items' && <Panel title="Items" description={`${live.length} live`}>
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
        </Panel>}
      </div>
    </>
  );
}
