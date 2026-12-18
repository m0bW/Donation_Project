import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Booking, Organisation } from '../../shared/types';
import { api, type ApprovalView, type SessionView } from '../lib/api';
import { useT } from '../i18n';
import { formatWhen } from './VolunteerPhase9';
import { Badge, Button, CheckRow, EmptyState, Field, Notice, Panel, Section, inputClass } from './ui';

/**
 * Volunteers asking to be approved by this home. Approving vouches for the person: staff must have
 * seen their original photo ID in person (a Cedar trust rule on the server checks this too).
 */
export function VolunteerRequestsPanel({ org }: { org: Organisation }) {
  const [approvals, setApprovals] = useState<ApprovalView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [idSeen, setIdSeen] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .listApprovals()
      .then((r) => setApprovals(r.approvals.filter((a) => a.orgId === org.id)))
      .catch(() => setApprovals([]));
  }, [org.id]);
  useEffect(load, [load]);

  const review = async (id: string, status: 'approved' | 'rejected') => {
    setBusy(id);
    setError(null);
    try {
      await api.reviewApproval(id, status, idSeen[id] === true);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(null);
    }
  };

  const pending = approvals.filter((a) => a.status === 'pending');
  const approved = approvals.filter((a) => a.status === 'approved');

  return (
    <Panel
      tone="quiet"
      title="Volunteers asking to join"
      description={pending.length ? `${pending.length} waiting. Approve only after you have seen their photo ID in person.` : undefined}
    >
      {error && <Notice tone="error" className="mb-3">{error}</Notice>}
      {approvals.length === 0 ? (
        <p className="text-[15px] text-ink-500">Volunteers who ask you to check their ID, or to help at your sessions, appear here.</p>
      ) : (
        <ul className="space-y-3">
          {pending.map((a) => (
            <li key={a.id} className="rounded-[var(--radius-card)] bg-white p-4">
              <p className="font-semibold">{a.volunteerName}</p>
              <p className="text-sm text-ink-500">
                {a.volunteerArea}, {a.volunteerHours} hours given{a.volunteerSkills.length ? `, ${a.volunteerSkills.map((s) => s.replace(/_/g, ' ')).join(', ')}` : ''}
              </p>
              <div className="mt-3">
                <CheckRow checked={idSeen[a.id] === true} onChange={(v) => setIdSeen((m) => ({ ...m, [a.id]: v }))}>
                  I saw their original photo ID (Aadhaar, PAN, driving licence, voter ID or passport) in person and the name matches.
                </CheckRow>
              </div>
              <div className="mt-3 flex gap-2">
                <Button variant="approve" size="sm" loading={busy === a.id} disabled={idSeen[a.id] !== true} onClick={() => review(a.id, 'approved')}>
                  Approve
                </Button>
                <Button variant="danger" size="sm" disabled={busy === a.id} onClick={() => review(a.id, 'rejected')}>
                  Decline
                </Button>
              </div>
            </li>
          ))}
          {approved.length > 0 && (
            <li className="pt-1 text-sm text-ink-500">
              ID checked and approved: {approved.map((a) => a.volunteerName).join(', ')}
            </li>
          )}
        </ul>
      )}
    </Panel>
  );
}

function SessionBookings({ session, onConfirmed }: { session: SessionView; onConfirmed: () => void }) {
  const [bookings, setBookings] = useState<(Booking & { volunteerName: string })[]>([]);
  const [hours, setHours] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .sessionBookings(session.id)
      .then((r) => setBookings(r.bookings.filter((b) => b.status !== 'cancelled' || b.confirmedAt)))
      .catch(() => setBookings([]));
  }, [session.id]);
  useEffect(load, [load]);

  const confirm = async (b: Booking, attended: boolean) => {
    setBusy(b.id);
    setError(null);
    try {
      await api.confirmBooking(b.id, { attended, hours: attended ? hours[b.id] ?? session.hours : 0 });
      load();
      onConfirmed();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not confirm.');
    } finally {
      setBusy(null);
    }
  };

  if (bookings.length === 0) return <p className="mt-3 text-sm text-ink-500">No bookings yet.</p>;
  return (
    <ul className="mt-3 divide-y divide-wash-200">
      {bookings.map((b) => (
        <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
          <span className="font-medium">{b.volunteerName}</span>
          {b.status === 'attended' ? (
            <Badge tone="neem">Came, {b.hoursConfirmed} h confirmed</Badge>
          ) : b.status === 'cancelled' ? (
            <Badge>Did not come</Badge>
          ) : session.started ? (
            <span className="flex flex-wrap items-center gap-2">
              <label className="type-compact text-sm text-ink-500" htmlFor={`h-${b.id}`}>
                Hours<span className="sr-only"> for {b.volunteerName}</span>
              </label>
              <input
                id={`h-${b.id}`}
                type="number"
                min={0.5}
                max={session.hours}
                step={0.5}
                value={hours[b.id] ?? session.hours}
                onChange={(e) => setHours((h) => ({ ...h, [b.id]: Number(e.target.value) }))}
                className="h-9 w-20 rounded-[var(--radius-control)] border border-wash-300 bg-white px-2 text-[15px]"
              />
              <Button size="sm" variant="approve" loading={busy === b.id} onClick={() => confirm(b, true)}>
                Confirm hours
              </Button>
              <Button size="sm" variant="ghost" disabled={busy === b.id} onClick={() => confirm(b, false)}>
                Didn't come
              </Button>
            </span>
          ) : (
            <Badge tone="neel">Booked</Badge>
          )}
        </li>
      ))}
      {error && <li className="py-2 text-sm text-manjistha-700">{error}</li>}
    </ul>
  );
}

function defaultStart() {
  const d = new Date(Date.now() + 2 * 86_400_000);
  d.setHours(10, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Post timed sessions, then confirm attendance and hours afterwards. */
export function OrgSessionsSection({ org }: { org: Organisation }) {
  const t = useT();
  const approved = org.status === 'approved';
  const [sessions, setSessions] = useState<SessionView[]>([]);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startsAt, setStartsAt] = useState(defaultStart);
  const [hours, setHours] = useState(2);
  const [seats, setSeats] = useState(4);
  const [skills, setSkills] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .listSessions('mine')
      .then((r) => setSessions(r.sessions))
      .catch(() => setSessions([]));
  }, []);
  useEffect(load, [load]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.createSession({
        orgId: org.id,
        title,
        description: description || undefined,
        startsAt: new Date(startsAt).toISOString(),
        hours,
        seats,
        skills: skills.split(',').map((s) => s.trim()).filter(Boolean),
      });
      setOpen(false);
      setTitle('');
      setDescription('');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not post the session.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title={t('org.sessions')}
      description="Timed sessions where approved volunteers give their time. Afterwards, confirm who came; their hours count towards their certificate."
      actions={
        approved && !open ? (
          <Button size="sm" onClick={() => setOpen(true)}>
            Post a session
          </Button>
        ) : undefined
      }
    >
      {!approved && <Notice tone="warning" className="mb-4">You can post sessions once an admin approves your organisation.</Notice>}
      {open && (
        <form onSubmit={create} className="mb-6">
          <Panel title="New session">
            <div className="space-y-4">
              <Field label="Title" htmlFor="ses-title">
                <input id="ses-title" required className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Saturday reading circle" />
              </Field>
              <Field label="What volunteers will do (optional)" htmlFor="ses-desc">
                <textarea id="ses-desc" rows={2} className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Starts" htmlFor="ses-start">
                  <input id="ses-start" type="datetime-local" required className={inputClass} value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
                </Field>
                <Field label="Hours" htmlFor="ses-hours">
                  <input id="ses-hours" type="number" min={0.5} max={12} step={0.5} required className={inputClass} value={hours} onChange={(e) => setHours(Number(e.target.value))} />
                </Field>
                <Field label="Places" htmlFor="ses-seats">
                  <input id="ses-seats" type="number" min={1} max={100} required className={inputClass} value={seats} onChange={(e) => setSeats(Number(e.target.value))} />
                </Field>
              </div>
              <Field label="Helpful skills (optional)" htmlFor="ses-skills" hint="Comma separated, e.g. teaching, craft, Telugu.">
                <input id="ses-skills" className={inputClass} value={skills} onChange={(e) => setSkills(e.target.value)} />
              </Field>
              {error && <Notice tone="error">{error}</Notice>}
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={busy}>
                  Post session
                </Button>
              </div>
            </div>
          </Panel>
        </form>
      )}
      {sessions.length === 0 ? (
        <EmptyState title="No sessions yet">{approved ? 'Post one when you need hands on a particular day.' : undefined}</EmptyState>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {sessions.map((s) => (
            <li key={s.id} className="rounded-[var(--radius-card)] bg-white p-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {s.started ? <Badge>Finished or under way</Badge> : <Badge tone="neel">Upcoming</Badge>}
                <span className="text-sm text-ink-500">
                  {formatWhen(s.startsAt)}, {s.hours} h, {s.seats - s.seatsLeft} of {s.seats} booked
                </span>
              </div>
              <h3 className="type-heading mt-1 text-lg">{s.title}</h3>
              <SessionBookings session={s} onConfirmed={load} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
