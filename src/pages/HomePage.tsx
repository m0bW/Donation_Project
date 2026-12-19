import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import type { HomeTask } from '../../shared/types';
import { Badge, Button, ButtonLink, EmptyState, Notice, Spinner, TextLink, cx } from '../components/ui';
import type { MessageKey } from '../i18n/en';
import { useT } from '../i18n';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

const ROLE_LABEL: Record<HomeTask['role'], MessageKey | null> = {
  donor: 'home.roleDonor',
  volunteer: 'home.roleVolunteer',
  organisation: 'home.roleOrganisation',
  admin: 'home.roleAdmin',
  everyone: null,
};

function greetingKey(): MessageKey {
  const h = new Date().getHours();
  return h < 12 ? 'home.morning' : h < 17 ? 'home.afternoon' : 'home.evening';
}

function TaskRow({ task, showRole, onDone }: { task: HomeTask; showRole: boolean; onDone: () => Promise<void> }) {
  const t = useT();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const role = ROLE_LABEL[task.role];

  const run = async (label: string, method: 'POST' | 'PATCH', path: string, body?: unknown) => {
    setBusy(label);
    setError(null);
    try {
      await api.runTaskAction(method, path, body);
      await onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <li className={cx('rounded-[var(--radius-card)] bg-white p-5', task.tone === 'urgent' && 'border-l-4 border-manjistha-600', task.tone === 'done' && 'opacity-80')}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap gap-x-3 gap-y-1">
            {task.tone === 'urgent' && <Badge tone="manjistha">Now</Badge>}
            {task.tone === 'done' && <Badge tone="neem">{t('home.done')}</Badge>}
            {showRole && role && <span className="type-compact text-[13px] text-ink-500">{t(role)}</span>}
          </div>
          <p className="type-heading text-lg leading-snug">{task.title}</p>
          {task.detail && <p className="mt-1 text-[15px] text-ink-700">{task.detail}</p>}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {task.actions?.map((a) => (
            <Button
              key={a.label}
              size="sm"
              variant={a.tone === 'secondary' ? 'secondary' : a.tone === 'danger' ? 'danger' : 'primary'}
              loading={busy === a.label}
              disabled={Boolean(busy)}
              onClick={() => run(a.label, a.method, a.path, a.body)}
            >
              {a.label}
            </Button>
          ))}
          {task.href && (
            <ButtonLink to={task.href} size="sm" variant={task.actions?.length ? 'ghost' : task.tone === 'urgent' ? 'primary' : 'secondary'}>
              {task.hrefLabel ?? 'Open'}
            </ButtonLink>
          )}
        </div>
      </div>
      {error && <Notice tone="error" className="mt-3">{error}</Notice>}
    </li>
  );
}

/** Item 1: one screen per person that says what to do next, across every role they hold. */
export function HomePage() {
  const { user, loading: authLoading } = useAuth();
  const t = useT();
  const [tasks, setTasks] = useState<HomeTask[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    try {
      setTasks((await api.homeTasks()).tasks);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    if (user) void load();
  }, [user?.id, load]);

  if (!authLoading && !user) return <Navigate to="/" replace />;
  if (!user) return <Spinner label="…" />;

  const roles = user.roles;
  const multiRole = new Set((tasks ?? []).map((x) => x.role)).size > 1;
  const quick = [
    roles.includes('donor') && { to: '/donor/new', label: t('home.giveItem') },
    roles.includes('organisation') && { to: '/org', label: t('home.postNeed') },
    roles.includes('volunteer') && { to: '/volunteer', label: t('home.findPickups') },
    { to: '/needs', label: t('home.browseNeeds') },
  ].filter(Boolean) as { to: string; label: string }[];

  return (
    <div className="grid grid-cols-1 gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <section aria-labelledby="home-title" className="min-w-0">
        <h1 id="home-title" className="type-display text-[2.25rem] sm:text-5xl">
          {t(greetingKey(), { name: user.name.split(' ')[0] })}
        </h1>
        <h2 className="type-heading mt-8 mb-4 text-2xl">{t('home.next')}</h2>
        {error && <Notice tone="error">{t('home.loadError')}</Notice>}
        {tasks === null && !error ? (
          <Spinner label="…" />
        ) : tasks && tasks.length === 0 ? (
          <EmptyState title={t('home.caughtUp')}>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-neem-600" aria-hidden />
              {t('home.caughtUpBody')}
            </span>
          </EmptyState>
        ) : (
          <ul className="space-y-3">
            {tasks?.map((task) => <TaskRow key={task.id} task={task} showRole={multiRole} onDone={load} />)}
          </ul>
        )}
      </section>

      <aside className="space-y-3 lg:sticky lg:top-28 lg:self-start lg:pt-24">
        <h2 className="type-heading text-xl">{t('home.quick')}</h2>
        <div className="flex flex-col gap-2">
          {quick.map((q, i) => (
            <ButtonLink key={q.to} to={q.to} variant={i === 0 ? 'primary' : 'secondary'} className="justify-start">
              {q.label}
            </ButtonLink>
          ))}
        </div>
        <p className="pt-3 text-sm text-ink-500">
          <TextLink to="/impact">{t('nav.impact')}</TextLink>
        </p>
      </aside>
    </div>
  );
}
