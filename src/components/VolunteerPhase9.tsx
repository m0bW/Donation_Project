import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Clock, Download, IdCard, Users } from 'lucide-react';
import type { Certificate, Organisation } from '../../shared/types';
import { api, type ApprovalView, type PooledRouteResponse, type SessionView } from '../lib/api';
import { useT } from '../i18n';
import { downloadCertificatePdf } from '../lib/certificatePdf';
import { useAuth } from '../lib/auth';
import { RouteMap } from './RouteMap';
import { Badge, Button, EmptyState, Notice, Panel, Section, Spinner, TextLink } from './ui';

export function formatWhen(iso: string) {
  return new Date(iso).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/** Shown when the volunteer holds 2+ active pickups: one run, collect everything, then drop off. */
export function PooledRouteSection() {
  const t = useT();
  const [data, setData] = useState<PooledRouteResponse | null>(null);

  useEffect(() => {
    api
      .pooledRoute()
      .then(setData)
      .catch(() => setData(null));
  }, []);

  if (!data?.pooled) return null;
  const { route, start } = data;
  return (
    <Section
      title={t('vol.trip')}
      description={`${data.requestCount} pickups in one trip: collect everything first, then drop off. About ${route.totalKm} km and ${route.estimatedMinutes} minutes${route.source === 'amazon-location' ? ' by road (Amazon Location)' : ' (estimate)'}.`}
    >
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <RouteMap start={start} stops={route.stops} />
        <ol className="space-y-3">
          {route.stops.map((s) => (
            <li key={`${s.requestId}-${s.kind}`} className="grid grid-cols-[1.75rem_1fr] gap-2">
              <span className={`type-heading flex h-7 w-7 items-center justify-center rounded-[4px] text-sm ${s.kind === 'pickup' ? 'bg-haldi-500' : 'bg-neem-600 text-white'}`}>
                {s.order}
              </span>
              <span>
                <span className="block font-semibold">{s.label}</span>
                <span className="text-sm text-ink-500">
                  {s.area}, {s.legKm.toFixed(1)} km from previous stop
                </span>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </Section>
  );
}

/** Sessions at homes: ask a home for approval, then book; cancel before it starts. */
export function SessionsSection({ onHoursChanged }: { onHoursChanged?: () => void }) {
  const t = useT();
  const { volunteerProfile } = useAuth();
  const [sessions, setSessions] = useState<SessionView[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const givesTime = Boolean(volunteerProfile?.helpTypes.some((h) => h === 'time' || h === 'both'));

  const load = useCallback(() => {
    api
      .listSessions()
      .then((r) => setSessions(r.sessions.filter((s) => !s.started)))
      .catch(() => setSessions([]));
  }, []);
  useEffect(load, [load]);

  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    setMessage(null);
    try {
      await fn();
      setMessage({ tone: 'success', text: ok });
      load();
      onHoursChanged?.();
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Something went wrong.' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section title={t('vol.sessions')} description="Give time in person. Each home approves its volunteers once; after that you can book any of its sessions.">
      {!givesTime && <Notice tone="info" className="mb-4">Your profile is set to deliveries only. Edit your profile and add "Time at a home" to join sessions.</Notice>}
      {message && <Notice tone={message.tone} className="mb-4">{message.text}</Notice>}
      {sessions === null ? (
        <Spinner label="Loading sessions…" />
      ) : sessions.length === 0 ? (
        <EmptyState title="No upcoming sessions">Homes post sessions here when they need help.</EmptyState>
      ) : (
        <ul className="grid gap-3 xl:grid-cols-2">
          {sessions.map((s) => {
            const booked = s.myBooking?.status === 'booked';
            return (
              <li key={s.id} className="flex flex-col rounded-[var(--radius-card)] bg-white p-5">
                <p className="text-[15px]">
                  <span className="font-semibold text-neel-600">{s.orgName}</span>
                  <span className="text-ink-500">, {s.orgArea}</span>
                </p>
                <h3 className="type-heading mt-1 text-lg leading-snug">{s.title}</h3>
                {s.description && <p className="mt-1 text-[15px] text-ink-700">{s.description}</p>}
                <p className="type-compact mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium text-ink-500">
                  <span className="inline-flex items-center gap-1">
                    <CalendarDays className="h-4 w-4" aria-hidden />
                    {formatWhen(s.startsAt)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-4 w-4" aria-hidden />
                    {s.hours} h
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-4 w-4" aria-hidden />
                    {s.seatsLeft} of {s.seats} places left
                  </span>
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-3 pt-1">
                  {booked ? (
                    <>
                      <Badge tone="neem">You're booked</Badge>
                      <Button variant="ghost" size="sm" loading={busy === s.id} onClick={() => act(s.id, () => api.cancelBooking(s.myBooking!.id), 'Booking cancelled; your place is free for someone else.')}>
                        Cancel booking
                      </Button>
                    </>
                  ) : s.myApprovalStatus === 'approved' ? (
                    <Button size="sm" disabled={s.seatsLeft === 0 || !givesTime} loading={busy === s.id} onClick={() => act(s.id, () => api.bookSession(s.id), `Booked: ${s.title}.`)}>
                      {s.seatsLeft === 0 ? 'Full' : 'Book a place'}
                    </Button>
                  ) : s.myApprovalStatus === 'pending' ? (
                    <Badge tone="haldi">Waiting for {s.orgName} to approve you</Badge>
                  ) : s.myApprovalStatus === 'rejected' ? (
                    <Badge tone="manjistha">This home did not approve you</Badge>
                  ) : (
                    <Button variant="secondary" size="sm" disabled={!givesTime} loading={busy === s.orgId} onClick={() => act(s.orgId, () => api.requestApproval(s.orgId), `Asked ${s.orgName} to approve you. You can book once they do.`)}>
                      Ask to volunteer here
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

/** PDF certificate with a QR code to the public /verify page. */
export function CertificatePanel() {
  const { volunteerProfile } = useAuth();
  const [certs, setCerts] = useState<Certificate[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .myCertificates()
      .then((r) => setCerts(r.certificates))
      .catch(() => setCerts([]));
  }, []);

  if (!volunteerProfile) return null;
  const latest = certs[0];
  const outdated = latest && latest.hours !== volunteerProfile.hours;

  const issue = async () => {
    setBusy(true);
    setError(null);
    try {
      const { certificate } = await api.issueCertificate();
      setCerts((c) => [certificate, ...c]);
      await downloadCertificatePdf(certificate);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the certificate.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel tone="quiet" title="Your certificate">
      {volunteerProfile.hours <= 0 ? (
        <p className="text-[15px] text-ink-500">Once a home confirms your hours, you can download a certificate with a QR code anyone can verify.</p>
      ) : (
        <div className="space-y-3">
          <p className="text-[15px] text-ink-700">
            A PDF for your {volunteerProfile.hours} confirmed hours, with a QR code that links to a public check.
          </p>
          {latest && !outdated ? (
            <Button variant="secondary" size="sm" onClick={() => downloadCertificatePdf(latest)}>
              <Download className="h-4 w-4" aria-hidden />
              Download certificate
            </Button>
          ) : (
            <Button size="sm" loading={busy} onClick={issue}>
              <Download className="h-4 w-4" aria-hidden />
              {latest ? 'Update and download' : 'Create certificate'}
            </Button>
          )}
          {latest && (
            <p className="text-sm text-ink-500">
              Anyone can check it at <TextLink to={`/verify/${latest.id}`}>/verify/{latest.id}</TextLink>
            </p>
          )}
          {error && <Notice tone="error">{error}</Notice>}
        </div>
      )}
    </Panel>
  );
}

/**
 * Shown to delivery volunteers whose photo ID no home has seen yet. Pickups reveal a donor's home
 * address, so a Cedar rule blocks claiming until a partner home has checked the ID in person.
 */
export function IdCheckPanel() {
  const t = useT();
  const { trust, refreshMe } = useAuth();
  const [homes, setHomes] = useState<Organisation[]>([]);
  const [approvals, setApprovals] = useState<ApprovalView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    void Promise.all([api.listOrganisations(), api.listApprovals()])
      .then(([o, a]) => {
        setHomes(o.organisations.filter((h) => h.status === 'approved'));
        setApprovals(a.approvals);
      })
      .catch(() => undefined);
  }, []);
  useEffect(load, [load]);

  if (!trust || trust.idCheckedBy.length > 0) return null;

  const ask = async (orgId: string) => {
    setBusy(orgId);
    setError(null);
    try {
      await api.requestApproval(orgId);
      load();
      await refreshMe();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-[var(--radius-card)] border-l-4 border-haldi-500 bg-haldi-50 p-5">
      <p className="flex items-center gap-2 font-semibold text-ink-900">
        <IdCard className="h-5 w-5 text-haldi-800" aria-hidden />
        {t('trust.idNotChecked')}
      </p>
      <p className="mt-2 max-w-2xl text-[15px] text-ink-700">{t('trust.idGate')}</p>
      {error && <Notice tone="error" className="mt-3">{error}</Notice>}
      <ul className="mt-4 divide-y divide-haldi-100">
        {homes.map((h) => {
          const status = approvals.find((a) => a.orgId === h.id)?.status;
          return (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
              <span>
                <span className="font-semibold">{h.name}</span>
                <span className="text-ink-500">, {h.area}</span>
              </span>
              {status === 'pending' ? (
                <Badge tone="haldi">{t('trust.asked')}</Badge>
              ) : status === 'rejected' ? (
                <Badge tone="manjistha">Not approved</Badge>
              ) : (
                <Button variant="secondary" size="sm" loading={busy === h.id} onClick={() => void ask(h.id)}>
                  {t('trust.askHome')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
