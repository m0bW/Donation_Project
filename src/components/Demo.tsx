import { useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Building2, HandHeart, PackageOpen, ShieldCheck } from 'lucide-react';
import type { RequestDetailView } from '../../shared/types';
import { useT } from '../i18n';
import { useAuth } from '../lib/auth';
import { CAN_OPEN_DEMO, IS_DEMO, openSite } from '../lib/demo';
import { DEMO_PEOPLE, homeOwnerOf } from '../lib/demoPeople';
import { Button, Notice, Panel, buttonClass, cx } from './ui';

const ICONS = { donor: PackageOpen, volunteer: HandHeart, organisation: Building2, admin: ShieldCheck };

/** Become one of the sample people, then open a page. */
function useBecome() {
  const { switchDemoUser } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const become = async (userId: string, to?: string) => {
    setBusy(true);
    try {
      await switchDemoUser(userId);
      if (to) {
        navigate(to);
        window.scrollTo(0, 0);
      }
    } finally {
      setBusy(false);
    }
  };
  return { become, busy };
}

const strip = 'mx-auto flex max-w-[1200px] px-4 sm:px-6 lg:px-8';

/** Says plainly that the data is for the showcase, and switches between the four kinds of people. */
export function DemoBar() {
  const t = useT();
  const { user } = useAuth();
  const { become, busy } = useBecome();

  if (CAN_OPEN_DEMO && !user) {
    return (
      <div className="bg-haldi-100 text-ink-900">
        <div className={cx(strip, 'flex-wrap items-center gap-x-4 gap-y-1 py-2 text-[15px]')}>
          <span>{t('demo.offer')}</span>
          <button type="button" onClick={() => openSite('demo')} className="font-semibold text-neel-700 underline underline-offset-4">
            {t('demo.open')}
          </button>
        </div>
      </div>
    );
  }
  if (!IS_DEMO) return null;

  return (
    <div className="bg-haldi-100 text-ink-900" role="region" aria-label={t('demo.title')}>
      <div className={cx(strip, 'flex-col gap-2.5 py-2.5 lg:flex-row lg:items-center lg:gap-6')}>
        <p className="text-sm lg:flex-1">
          <strong className="font-semibold">{t('demo.title')}</strong> {t('demo.note')}{' '}
          <button type="button" onClick={() => openSite('live')} className="font-semibold text-neel-700 underline underline-offset-2">
            {t('demo.leave')}
          </button>
        </p>
        <div className="flex gap-1.5" role="group" aria-label={t('demo.viewAs')}>
          <span className="hidden self-center pr-1 text-sm text-ink-700 xl:block">{t('demo.viewAs')}</span>
          {DEMO_PEOPLE.map(({ role, id, label }) => {
            const Icon = ICONS[role];
            const active = user?.id === id;
            return (
              <button
                key={role}
                type="button"
                aria-pressed={active}
                disabled={busy}
                onClick={() => void become(id, '/home')}
                className={cx(
                  'type-compact flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-control)] px-1.5 text-sm lg:h-9 lg:flex-none lg:px-3',
                  active ? 'bg-neel-600 text-white' : 'bg-white text-ink-900 hover:bg-neel-50',
                )}
              >
                <Icon className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden />
                <span className="truncate">{t(label)}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** The four ways to look around, on the landing page and wherever the demo needs a person first. */
export function DemoRoles({ next, className }: { next?: string; className?: string }) {
  const t = useT();
  const { become, busy } = useBecome();
  return (
    <div className={cx('grid gap-3 sm:grid-cols-2', className)}>
      {DEMO_PEOPLE.map(({ role, id, name, label, body }) => {
        const Icon = ICONS[role];
        const first = role === 'donor';
        const quiet = first ? 'text-ink-900/80' : 'text-ink-500';
        return (
          <button
            key={role}
            type="button"
            disabled={busy}
            onClick={() => void become(id, first && next ? next : '/home')}
            className={cx(
              'group flex items-center gap-3.5 rounded-[var(--radius-card)] p-4 text-left transition-transform hover:-translate-y-0.5',
              first ? 'bg-haldi-500 text-ink-950' : 'bg-white text-ink-900',
            )}
          >
            <span className={cx('grid h-11 w-11 shrink-0 place-items-center rounded-full', first ? 'bg-ink-950/10' : 'bg-neel-50 text-neel-700')}>
              <Icon className="h-[22px] w-[22px]" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="type-heading block text-[1.1rem]">
                {t(label)} <span className={cx('text-[15px]', quiet)}>({name})</span>
              </span>
              <span className={cx('block text-sm', quiet)}>{t(body)}</span>
            </span>
            <ArrowRight className="h-5 w-5 shrink-0 transition-transform group-hover:translate-x-1" aria-hidden />
          </button>
        );
      })}
    </div>
  );
}

/** Real accounts are never made inside the demo, so account pages ask which one the visitor wants. */
export function DemoGate() {
  const t = useT();
  const { pathname, search } = useLocation();
  const [params] = useSearchParams();
  const next = params.get('next') ?? '';
  return (
    <div className="mx-auto max-w-3xl py-2">
      <h1 className="type-display text-[2.2rem] sm:text-[2.75rem]">{t('demo.gateTitle')}</h1>
      <p className="mt-3 max-w-xl text-[17px] text-ink-500">{t('demo.gateBody')}</p>
      <DemoRoles className="mt-8" next={/^\/(?!\/)/.test(next) ? next : undefined} />
      <Panel tone="quiet" className="mt-10" title={t('demo.realTitle')} description={t('demo.realBody')}>
        <Button variant="secondary" onClick={() => openSite('live', pathname + search)}>
          {t('demo.realOpen')}
        </Button>
      </Panel>
    </div>
  );
}

/** One delivery from each side: each code is on the other person's screen. */
export function DemoSides({ request }: { request: RequestDetailView }) {
  const t = useT();
  const { user } = useAuth();
  const { become, busy } = useBecome();
  if (!IS_DEMO) return null;
  const home = homeOwnerOf(request.orgId);
  const sides = [
    { id: request.donorId, label: `${t('demo.donor')}: ${request.donorName}` },
    ...(request.volunteerId ? [{ id: request.volunteerId, label: `${t('demo.volunteer')}: ${request.volunteerName}` }] : []),
    ...(home ? [{ id: home, label: `${t('demo.home')}: ${request.orgName}` }] : []),
  ];
  return (
    <Notice tone="info" title={t('demo.sidesTitle')}>
      <p>{t('demo.sidesBody')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {sides.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={user?.id === id}
            disabled={busy}
            onClick={() => void become(id)}
            className={buttonClass(user?.id === id ? 'primary' : 'secondary', 'sm')}
          >
            {label}
          </button>
        ))}
      </div>
    </Notice>
  );
}
