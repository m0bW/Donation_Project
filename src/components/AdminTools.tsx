import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { FLAG_LABELS, formatKm } from '../../shared/geo';
import type { Report, TripPhase, TripPoint } from '../../shared/types';
import { api, type AdminLiveTrip, type AdminUserRow, type StuckHandoff } from '../lib/api';
import { LiveMap } from './LiveMap';
import { Badge, Button, EmptyState, Notice, cx, inputClass } from './ui';

type ReportRow = Report & { target: string; reporterName?: string };

export function ReportsTab({ onChanged }: { onChanged: () => void }) {
  const [reports, setReports] = useState<ReportRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => {
    api
      .adminReports()
      .then((r) => setReports(r.reports))
      .catch(() => setReports([]));
  }, []);
  useEffect(load, [load]);

  const resolve = async (id: string, action: 'remove' | 'dismiss') => {
    setBusy(id + action);
    try {
      await api.resolveReport(id, action);
      load();
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  if (!reports) return null;
  if (reports.length === 0) return <EmptyState title="No reports">When someone reports an item, need, message or person, it appears here.</EmptyState>;
  return (
    <ul className="space-y-3">
      {reports.map((r) => (
        <li key={r.id} className={cx('rounded-[var(--radius-card)] bg-white p-5', r.status === 'open' && 'border-l-4 border-manjistha-600')}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="mb-1 flex flex-wrap gap-x-3">
                <Badge tone={r.status === 'open' ? 'manjistha' : r.status === 'removed' ? 'neem' : 'neutral'}>
                  {r.status === 'open' ? 'Open' : r.status === 'removed' ? 'Removed' : 'Dismissed'}
                </Badge>
                <span className="text-sm text-ink-500">
                  {r.reporterName ?? 'Someone'}, {new Date(r.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                </span>
              </div>
              <p className="type-heading text-lg">{r.target}</p>
              <p className="mt-1 text-[15px] text-ink-700">"{r.reason}"</p>
            </div>
            {r.status === 'open' && (
              <div className="flex shrink-0 gap-2">
                <Button size="sm" variant="danger" loading={busy === r.id + 'remove'} onClick={() => resolve(r.id, 'remove')}>
                  {r.targetType === 'user' ? 'Suspend' : 'Remove'}
                </Button>
                <Button size="sm" variant="secondary" loading={busy === r.id + 'dismiss'} onClick={() => resolve(r.id, 'dismiss')}>
                  It's fine
                </Button>
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function PeopleTab() {
  const [q, setQ] = useState('');
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback((query: string) => {
    api
      .adminUsers(query)
      .then((r) => setUsers(r.users))
      .catch(() => setUsers([]));
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => load(q), 250);
    return () => clearTimeout(timer);
  }, [q, load]);

  const toggle = async (u: AdminUserRow) => {
    setBusy(u.id);
    setError(null);
    try {
      await api.suspendUser(u.id, !u.suspended);
      load(q);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <label className="relative block max-w-md">
        <span className="sr-only">Search people</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-500" aria-hidden />
        <input type="search" className={cx(inputClass, 'pl-9')} placeholder="Search by name, email or area" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="overflow-x-auto rounded-[var(--radius-card)] bg-white">
        <table className="w-full min-w-[640px] text-left text-[15px]">
          <thead className="border-b border-wash-200 text-sm text-ink-500">
            <tr>
              <th className="px-4 py-3 font-semibold">Person</th>
              <th className="px-4 py-3 font-semibold">Roles</th>
              <th className="px-4 py-3 font-semibold">Activity</th>
              <th className="px-4 py-3 font-semibold">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-b border-wash-100 last:border-0">
                <td className="px-4 py-3">
                  <p className="font-semibold">
                    {u.name} {u.isDemo && <span className="text-xs font-normal text-ink-500">(demo)</span>}
                  </p>
                  <p className="text-sm text-ink-500">
                    {u.email}, {u.area}
                  </p>
                </td>
                <td className="px-4 py-3 text-sm capitalize">{u.roles.join(', ')}</td>
                <td className="px-4 py-3 text-sm text-ink-700">
                  {u.listings} items, {u.deliveries} deliveries, {u.hours} h
                  {u.openReports > 0 && (
                    <span className="ml-2">
                      <Badge tone="manjistha">{u.openReports} reports</Badge>
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  {u.roles.includes('admin') ? (
                    <span className="text-sm text-ink-500">Admin</span>
                  ) : (
                    <Button size="sm" variant={u.suspended ? 'approve' : 'danger'} loading={busy === u.id} onClick={() => toggle(u)}>
                      {u.suspended ? 'Restore' : 'Suspend'}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function StuckTab() {
  const [rows, setRows] = useState<StuckHandoff[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => {
    api
      .stuckHandoffs()
      .then((r) => setRows(r.handoffs))
      .catch(() => setRows([]));
  }, []);
  useEffect(load, [load]);

  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    try {
      await fn();
      load();
    } finally {
      setBusy(null);
    }
  };

  if (!rows) return null;
  if (rows.length === 0) return <EmptyState title="Nothing is stuck">Deliveries that are locked, overdue or waiting too long appear here.</EmptyState>;
  return (
    <ul className="space-y-3">
      {rows.map((h) => (
        <li key={h.id} className="flex flex-col gap-3 rounded-[var(--radius-card)] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <Badge tone="manjistha">{h.reason}</Badge>
            <p className="type-heading mt-1 text-lg">{h.listingTitle}</p>
            <p className="text-sm text-ink-500">
              {h.donorName} to {h.orgName}
              {h.volunteerName ? `, carried by ${h.volunteerName}` : ''}. Last change {new Date(h.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Link to={`/requests/${h.id}`} className="inline-flex h-9 items-center px-3 text-sm font-semibold text-neel-600">
              Open
            </Link>
            {h.attempts >= 5 && (
              <Button size="sm" loading={busy === h.id} onClick={() => act(h.id, () => api.unlockRequest(h.id))}>
                Reset attempts
              </Button>
            )}
            {h.status !== 'picked_up' && (
              <Button size="sm" variant="danger" disabled={busy === h.id} onClick={() => act(h.id, () => api.cancelRequest(h.id, 'Cancelled by the Cape of Care team.'))}>
                Cancel delivery
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Live deliveries: every trip on the road, plus finished ones whose warnings still need a look. */
export function LiveTripsTab() {
  const [rows, setRows] = useState<AdminLiveTrip[] | null>(null);
  const [replay, setReplay] = useState<{ id: string; points: TripPoint[] } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api
      .adminLive()
      .then((r) => setRows(r.trips))
      .catch(() => setRows([]));
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [load]);

  const showReplay = async (id: string) => {
    if (replay?.id === id) return setReplay(null);
    const { points } = await api.getTrail(id);
    setReplay({ id, points });
  };

  const resolve = async (requestId: string, flagId: string) => {
    setBusy(flagId);
    setError(null);
    try {
      await api.resolveTripFlag(requestId, flagId, notes[flagId] ?? '');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resolve.');
    } finally {
      setBusy(null);
    }
  };

  if (!rows) return null;
  if (rows.length === 0) return <EmptyState title="No deliveries on the road">Trips appear here while a volunteer is carrying an item, and stay while any warning is open.</EmptyState>;
  return (
    <div className="space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      <ul className="space-y-4">
        {rows.map((r) => {
          const open = (r.trip.flags ?? []).filter((f) => !f.resolvedAt);
          const seen = r.trip.lastSeenAt ? Math.floor((Date.now() - Date.parse(r.trip.lastSeenAt)) / 60_000) : null;
          const active = r.trip.phase !== 'delivered' && r.trip.phase !== 'ended';
          return (
            <li key={r.requestId} className="rounded-[var(--radius-card)] bg-white p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap gap-2">
                    <Badge tone={active ? 'neem' : 'neutral'}>{PHASE_LABEL[r.trip.phase]}</Badge>
                    {open.length > 0 && <Badge tone="manjistha">{open.length} open warning{open.length === 1 ? '' : 's'}</Badge>}
                  </div>
                  <p className="type-heading mt-1 text-lg">{r.itemTitle}</p>
                  <p className="text-sm text-ink-500">
                    {r.volunteerName} carrying from {r.donorName} to {r.orgName}.
                    {r.trip.etaMinutes !== undefined && active && ` About ${r.trip.etaMinutes} min to go.`}
                    {seen !== null && active && ` Last location ${seen < 1 ? 'just now' : `${seen} min ago`}.`}
                    {r.trip.distanceTravelledKm > 0 && ` ${formatKm(r.trip.distanceTravelledKm * 1000)} so far.`}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={() => void showReplay(r.requestId)}>
                    {replay?.id === r.requestId ? 'Hide route' : 'Replay route'}
                  </Button>
                  <Link to={`/requests/${r.requestId}`} className="inline-flex h-9 items-center px-3 text-sm font-semibold text-neel-600">
                    Open
                  </Link>
                </div>
              </div>

              {(replay?.id === r.requestId || (active && r.trip.position)) && (
                <div className="mt-4">
                  <LiveMap
                    pickup={r.trip.pickupTarget}
                    drop={r.trip.dropTarget}
                    position={active ? r.trip.position : undefined}
                    trail={replay?.id === r.requestId ? replay.points : undefined}
                    label={`Route of ${r.itemTitle}`}
                  />
                  {replay?.id === r.requestId && <p className="mt-1 text-xs text-ink-500">{replay.points.length} recorded positions. Raw points are deleted after 30 days.</p>}
                </div>
              )}

              {open.length > 0 && (
                <ul className="mt-4 space-y-3 border-t border-wash-200 pt-4">
                  {open.map((f) => (
                    <li key={f.id} className="space-y-2">
                      <p className="text-[15px]">
                        <span className="font-semibold">{FLAG_LABELS[f.kind]}</span>
                        {f.escalated && <span className="text-manjistha-700"> (escalated)</span>}: {f.detail}{' '}
                        <span className="text-ink-500">{new Date(f.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
                      </p>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          className={inputClass}
                          placeholder="What did you find? e.g. called the volunteer, battery died"
                          value={notes[f.id] ?? ''}
                          onChange={(e) => setNotes((n) => ({ ...n, [f.id]: e.target.value }))}
                          aria-label="Resolution note"
                        />
                        <Button size="sm" loading={busy === f.id} disabled={(notes[f.id] ?? '').trim().length < 3} onClick={() => void resolve(r.requestId, f.id)}>
                          Resolve
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const PHASE_LABEL: Record<TripPhase, string> = {
  to_pickup: 'Going to pickup',
  at_pickup: 'At pickup',
  to_home: 'Carrying to home',
  arriving: 'Nearly there',
  delivered: 'Delivered',
  ended: 'Ended',
};
