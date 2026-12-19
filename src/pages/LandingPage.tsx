import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BadgeCheck, Building2, EyeOff, HandHeart, KeyRound, LockKeyhole, PackageOpen, type LucideProps } from 'lucide-react';
import { ALLOWED_CATEGORIES, NEED_PRIORITY_RANK } from '../../shared/constants';
import type { ImpactSummary } from '../../shared/impact';
import type { Need, NeedItem, Organisation } from '../../shared/types';
import { NeedCard } from '../components/cards';
import { ButtonLink, CATEGORY_ICONS, SetuBar, UrgencyBadge, cx } from '../components/ui';
import { WinterDrive } from '../components/WinterDrive';
import { DemoRoles } from '../components/Demo';
import { useT } from '../i18n';
import type { MessageKey } from '../i18n/en';
import { api } from '../lib/api';
import { IS_DEMO } from '../lib/demo';

const stillNeeded = (i: NeedItem) => Math.max(0, i.quantityWanted - Math.max(i.quantityPledged, i.quantityReceived));
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Full-width band; the page owns its own containers so colour can run edge to edge. */
function Band({ className, children, id }: { className?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className={className}>
      <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 lg:px-8">{children}</div>
    </section>
  );
}

/** The three ways in. Each one opens sign-up with the right role already chosen. */
function Choice({ to, Icon, title, body, tone }: { to: string; Icon: ComponentType<LucideProps>; title: string; body: string; tone: 'haldi' | 'white' }) {
  return (
    <Link
      to={to}
      className={cx(
        'group flex items-center gap-4 rounded-[var(--radius-card)] p-4 transition-transform hover:-translate-y-0.5 sm:p-5',
        tone === 'haldi' ? 'bg-haldi-500 text-ink-950' : 'bg-white text-ink-900',
      )}
    >
      <span className={cx('grid h-12 w-12 shrink-0 place-items-center rounded-full', tone === 'haldi' ? 'bg-ink-950/10' : 'bg-neel-50 text-neel-700')}>
        <Icon className="h-6 w-6" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="type-heading block text-[1.2rem]">{title}</span>
        <span className={cx('block text-[15px]', tone === 'haldi' ? 'text-ink-900/80' : 'text-ink-500')}>{body}</span>
      </span>
      <ArrowRight className="h-5 w-5 shrink-0 transition-transform group-hover:translate-x-1" aria-hidden />
    </Link>
  );
}

export function LandingPage() {
  const t = useT();
  const [needs, setNeeds] = useState<Need[]>([]);
  const [items, setItems] = useState<NeedItem[]>([]);
  const [orgs, setOrgs] = useState<Organisation[]>([]);
  const [impact, setImpact] = useState<ImpactSummary | null>(null);

  useEffect(() => {
    Promise.all([api.listNeeds(), api.listOrganisations()])
      .then(([n, o]) => {
        setNeeds(n.needs);
        setItems(n.needItems);
        setOrgs(o.organisations);
      })
      .catch(() => undefined); // the page still works without live data
    api.getImpact(true).then(setImpact).catch(() => undefined);
  }, []);

  const orgById = useMemo(() => new Map(orgs.map((o) => [o.id, o])), [orgs]);
  const open = useMemo(
    () =>
      needs
        .filter((n) => n.status === 'open' && items.some((i) => i.needId === n.id && stillNeeded(i) > 0))
        .sort((a, b) => NEED_PRIORITY_RANK[a.urgency] - NEED_PRIORITY_RANK[b.urgency]),
    [needs, items],
  );
  // The single most pressing item, shown as proof in the hero.
  const spotlight = useMemo(() => {
    for (const need of open) {
      const item = items.filter((i) => i.needId === need.id && stillNeeded(i) > 0).sort((a, b) => stillNeeded(b) - stillNeeded(a))[0];
      const org = orgById.get(need.orgId);
      if (item && org) return { need, item, org };
    }
    return null;
  }, [open, items, orgById]);

  const totals = impact?.totals;
  const allStats: [number, MessageKey][] = totals
    ? [
        [totals.itemsDelivered, 'land.statDelivered'],
        [Math.round(totals.confirmedVolunteerHours), 'land.statHours'],
        [totals.approvedOrganisations, 'land.statHomes'],
        [totals.openNeeds, 'land.statOpen'],
      ]
    : [];
  const stats = allStats.filter(([n]) => n > 0); // a zero reads as "nothing happens here"

  const steps: [MessageKey, MessageKey][] = [
    ['land.how1Title', 'land.how1'],
    ['land.how2Title', 'land.how2'],
    ['land.how3Title', 'land.how3'],
    ['land.how4Title', 'land.how4'],
  ];
  const trust: [ComponentType<LucideProps>, MessageKey, MessageKey][] = [
    [BadgeCheck, 'land.trust1Title', 'land.trust1'],
    [KeyRound, 'land.trust2Title', 'land.trust2'],
    [LockKeyhole, 'land.trust3Title', 'land.trust3'],
    [EyeOff, 'land.trust4Title', 'land.trust4'],
  ];

  return (
    <div>
      {/* Hero */}
      <Band className="bg-neel-600 pt-10 pb-12 text-white sm:pt-14 lg:pt-20 lg:pb-20">
        <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-14">
          <div>
            <p className="type-compact text-[15px] tracking-wide text-haldi-400">{t('land.eyebrow')}</p>
            <h1 className="type-display mt-3 max-w-[15ch] text-[2.6rem] text-white sm:text-[3.6rem] lg:text-[4.4rem]">{t('land.title')}</h1>
            <p className="mt-5 max-w-xl text-[17px] text-neel-100 sm:text-lg">{t('land.lede')}</p>

            <h2 className="type-heading mt-10 text-[1.15rem] text-white">{t(IS_DEMO ? 'demo.chooseTitle' : 'land.chooseTitle')}</h2>
            {IS_DEMO ? (
              <DemoRoles className="mt-4 max-w-2xl" />
            ) : (
              <div className="mt-4 grid max-w-xl gap-3">
                <Choice to="/auth?mode=signup&role=donor" Icon={PackageOpen} title={t('land.giveTitle')} body={t('land.giveBody')} tone="haldi" />
                <Choice to="/auth?mode=signup&role=volunteer" Icon={HandHeart} title={t('land.volTitle')} body={t('land.volBody')} tone="white" />
                <Choice to="/register-home" Icon={Building2} title={t('land.homeTitle')} body={t('land.homeBody')} tone="white" />
              </div>
            )}
            <p className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[15px]">
              <Link to="/needs" className="font-semibold text-white underline decoration-haldi-500 decoration-2 underline-offset-4 hover:text-haldi-400">
                {t('land.browse')}
              </Link>
              <span className="text-neel-100">
                {t('land.haveAccount')}{' '}
                <Link to="/auth" className="font-semibold text-white underline decoration-white/40 underline-offset-4 hover:decoration-white">
                  {t('auth.signInTab')}
                </Link>
              </span>
            </p>
          </div>

          <div>
            {/* Phones already show the mark in the header; the full logo needs this much room to read. */}
            <img src="/brand/cape-of-care-logo.svg" alt="Cape of Care" width={500} height={420} className="mx-auto mb-6 hidden h-auto w-72 lg:block" />
            {spotlight && (
              <aside className="rounded-[var(--radius-card)] bg-white p-5 text-ink-900 sm:p-6" aria-label={t('land.rightNow')}>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-manjistha-600">
                    <span className="relative flex h-2.5 w-2.5">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-manjistha-600 opacity-60 motion-reduce:hidden" />
                      <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-manjistha-600" />
                    </span>
                    {t('land.rightNow')}
                  </span>
                  <UrgencyBadge urgency={spotlight.need.urgency} />
                </div>
                <p className="type-heading mt-4 text-[1.6rem]">
                  {t('land.needsMore', { org: spotlight.org.name, n: stillNeeded(spotlight.item), item: lowerFirst(spotlight.item.title) })}
                </p>
                <p className="mt-1 text-[15px] text-ink-500">
                  {spotlight.org.area}, Hyderabad · {spotlight.need.title}
                </p>
                <div className="mt-5">
                  <SetuBar item={spotlight.item} />
                </div>
                <ButtonLink
                  to={`/auth?mode=signup&role=donor&next=${encodeURIComponent(`/donor/new?offer=${spotlight.item.id}`)}`}
                  className="mt-5 w-full"
                >
                  {t('land.giveThis')}
                </ButtonLink>
              </aside>
            )}
          </div>
        </div>
      </Band>
      <div className="ikat-band" aria-hidden />

      {/* Numbers */}
      {stats.length > 0 && (
        <Band className="bg-white py-8 sm:py-10">
          <dl className={cx('grid grid-cols-2 gap-x-6 gap-y-6', stats.length > 3 ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}>
            {stats.map(([n, key]) => (
              <div key={key} className="flex flex-col">
                <dt className="text-[15px] text-ink-500">{t(key)}</dt>
                <dd className="type-display order-first text-[2.4rem] text-neel-700 tabular-nums sm:text-[3rem]">{n.toLocaleString('en-IN')}</dd>
              </div>
            ))}
          </dl>
          {impact?.includesDemoData && <p className="mt-4 text-xs text-ink-500">{t('land.sampleNote')}</p>}
        </Band>
      )}

      {/* The season's one loud moment */}
      <WinterDrive needs={needs} items={items} orgs={orgs} giveHref="/auth?mode=signup&role=donor&next=%2Fneeds%3Fcategory%3Dblankets" />

      {/* How it works: the actual hand-off chain */}
      <Band className="py-14 sm:py-20">
        <h2 className="type-display max-w-[20ch] text-[2rem] sm:text-[2.6rem]">{t('land.howTitle')}</h2>
        <ol className="relative mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4 lg:gap-6">
          <span aria-hidden className="absolute top-5 right-[12%] left-[12%] hidden h-[3px] origin-left animate-setu-draw bg-haldi-500 lg:block" />
          {steps.map(([title, body], i) => (
            <li key={title} className="relative">
              <span className="relative z-10 grid h-10 w-10 place-items-center rounded-full bg-neel-600 text-base font-bold text-white ring-4 ring-wash-100">
                {i + 1}
              </span>
              <h3 className="type-heading mt-4 text-[1.25rem]">{t(title)}</h3>
              <p className="mt-1.5 text-[15px] text-ink-700">{t(body)}</p>
            </li>
          ))}
        </ol>
      </Band>

      {/* Live needs */}
      {open.length > 0 && (
        <Band className="bg-white py-14 sm:py-20">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <h2 className="type-display text-[2rem] sm:text-[2.6rem]">{t('land.needsTitle')}</h2>
            <Link to="/needs" className="inline-flex items-center gap-1.5 font-semibold text-neel-700 hover:text-neel-800">
              {t('land.seeAll', { n: open.length })} <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
          <div className="mt-8 grid gap-4 lg:grid-cols-3">
            {open.slice(0, 3).map((need) => (
              <NeedCard
                key={need.id}
                need={need}
                items={items.filter((i) => i.needId === need.id)}
                orgName={orgById.get(need.orgId)?.name}
                orgArea={orgById.get(need.orgId)?.area}
                verifiedAt={orgById.get(need.orgId)?.verification?.checkedAt}
              />
            ))}
          </div>
        </Band>
      )}

      {/* What you can give + trust */}
      <Band className="py-14 sm:py-20">
        <div className="grid grid-cols-1 gap-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
          <div>
            <h2 className="type-display text-[2rem] sm:text-[2.6rem]">{t('land.whatTitle')}</h2>
            <ul className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-2">
              {ALLOWED_CATEGORIES.map((c) => {
                const Icon = CATEGORY_ICONS[c];
                return (
                  <li key={c} className="flex items-center gap-3 rounded-[var(--radius-control)] bg-white px-3 py-3 text-[15px] font-medium">
                    <Icon className="h-5 w-5 shrink-0 text-neel-600" aria-hidden />
                    {t(`cat.${c}` as MessageKey)}
                  </li>
                );
              })}
            </ul>
            <p className="mt-4 text-[15px] font-semibold text-manjistha-600">{t('land.never')}</p>
          </div>
          <div>
            <h2 className="type-display text-[2rem] sm:text-[2.6rem]">{t('land.trustTitle')}</h2>
            <ul className="mt-8 grid gap-6 sm:grid-cols-2">
              {trust.map(([Icon, title, body]) => (
                <li key={title} className="flex gap-4">
                  <Icon className="mt-0.5 h-6 w-6 shrink-0 text-neem-600" aria-hidden />
                  <span>
                    <span className="type-heading block text-[1.1rem]">{t(title)}</span>
                    <span className="mt-1 block text-[15px] text-ink-700">{t(body)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Band>

      {/* For homes */}
      <Band className="bg-haldi-100 py-14 sm:py-20">
        <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <div>
            <h2 className="type-display max-w-[18ch] text-[2rem] sm:text-[2.6rem]">{t('land.homesTitle')}</h2>
            <p className="mt-4 max-w-xl text-[17px] text-ink-700">{t('land.homesBody')}</p>
            <ButtonLink to="/register-home" size="lg" className="mt-8">
              {t('land.homesCta')}
            </ButtonLink>
          </div>
          <ul className="space-y-3">
            {(['land.homes1', 'land.homes2', 'land.homes3'] as MessageKey[]).map((k, i) => (
              <li key={k} className="flex items-center gap-4 rounded-[var(--radius-card)] bg-white p-4 text-[16px] font-medium">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-haldi-500 text-sm font-bold text-ink-950">{i + 1}</span>
                {t(k)}
              </li>
            ))}
          </ul>
        </div>
      </Band>

      {/* Final call */}
      <Band className="bg-neel-600 py-14 text-white sm:py-16">
        <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
          <h2 className="type-display max-w-[18ch] text-[2rem] text-white sm:text-[2.6rem]">{t('land.finalTitle')}</h2>
          <ButtonLink to="/auth?mode=signup&role=donor" size="lg" variant="onDark">
            {t('land.finalCta')}
          </ButtonLink>
        </div>
      </Band>
    </div>
  );
}
