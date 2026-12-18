import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Building2,
  HandHeart,
  HeartHandshake,
  House,
  LogOut,
  Menu,
  PackageOpen,
  ShieldCheck,
  Shuffle,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { MessageKey } from '../i18n/en';
import { useT } from '../i18n';
import { api, RUNTIME_MODE, type DemoPersona } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Guide, guideSeen } from './Guide';
import { LanguagePicker, NotificationBell } from './chrome';
import { cx } from './ui';

interface NavItem {
  to: string;
  label: MessageKey;
  icon: LucideIcon;
}

/**
 * Item 6: navigation follows who you are. Signed out, people see what they can join.
 * Signed in, they get Home plus only the sections for the roles they hold.
 * Matches and Impact are secondary: in the menu and the footer, and linked from where they're needed.
 */
function useNav(): { primary: NavItem[]; secondary: NavItem[] } {
  const { user } = useAuth();
  const roles = user?.roles ?? [];
  if (!user) {
    return {
      primary: [
        { to: '/donor', label: 'nav.give', icon: PackageOpen },
        { to: '/needs', label: 'nav.needs', icon: HeartHandshake },
        { to: '/volunteer', label: 'nav.volunteer', icon: HandHeart },
        { to: '/register-home', label: 'nav.forHomes', icon: Building2 },
      ],
      secondary: [{ to: '/impact', label: 'nav.impact', icon: BarChart3 }],
    };
  }
  const primary: NavItem[] = [{ to: '/home', label: 'nav.home', icon: House }];
  if (roles.includes('donor')) primary.push({ to: '/donor', label: 'nav.give', icon: PackageOpen });
  primary.push({ to: '/needs', label: 'nav.needs', icon: HeartHandshake });
  if (roles.includes('volunteer')) primary.push({ to: '/volunteer', label: 'nav.volunteer', icon: HandHeart });
  if (roles.includes('organisation')) primary.push({ to: '/org', label: 'nav.organisation', icon: Building2 });
  if (roles.includes('admin')) primary.push({ to: '/admin', label: 'nav.admin', icon: ShieldCheck });
  const secondary: NavItem[] = [];
  if (roles.includes('donor') || roles.includes('organisation')) secondary.push({ to: '/matches', label: 'nav.matches', icon: Shuffle });
  secondary.push({ to: '/impact', label: 'nav.impact', icon: BarChart3 });
  return { primary, secondary };
}

/** Wordmark: a stepped ikat diamond, the same shape as the band. */
function Wordmark() {
  const { user } = useAuth();
  return (
    <Link to={user ? '/home' : '/'} className="flex items-center gap-2.5" aria-label="Cape of Care home">
      <svg viewBox="0 0 14 14" className="h-7 w-7 shrink-0" shapeRendering="crispEdges" aria-hidden>
        <g fill="#b23a2e">
          <rect x="5" y="0" width="4" height="2" />
          <rect x="3" y="2" width="8" height="2" />
          <rect x="1" y="4" width="12" height="6" />
          <rect x="3" y="10" width="8" height="2" />
          <rect x="5" y="12" width="4" height="2" />
        </g>
        <g fill="#e3a92b">
          <rect x="6" y="4" width="2" height="6" />
          <rect x="4" y="6" width="6" height="2" />
        </g>
      </svg>
      <span className="type-display text-[1.375rem] text-white">Cape of Care</span>
    </Link>
  );
}

function PersonaSelect({ onDone }: { onDone?: () => void }) {
  const { user, switchDemoUser } = useAuth();
  const t = useT();
  const [personas, setPersonas] = useState<DemoPersona[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (RUNTIME_MODE === 'local') {
      api
        .listDemoPersonas()
        .then((r) => setPersonas(r.personas))
        .catch(() => {});
    }
  }, []);

  if (RUNTIME_MODE !== 'local' || personas.length === 0) return null;

  return (
    <select
      aria-label={t('nav.demoPerson')}
      disabled={busy}
      value={user?.isDemo ? user.id : ''}
      onChange={async (e) => {
        if (!e.target.value) return;
        setBusy(true);
        try {
          await switchDemoUser(e.target.value);
          onDone?.();
        } finally {
          setBusy(false);
        }
      }}
      className="type-compact h-9 w-full rounded-[var(--radius-control)] border border-white/25 bg-neel-700 px-2.5 text-[15px] text-white focus:border-haldi-500 focus:outline-none"
    >
      <option value="" disabled>
        {t('nav.demoPerson')}
      </option>
      {personas.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name} ({p.roles.join(' + ')}
          {p.orgStatus ? `, org ${p.orgStatus}` : ''})
        </option>
      ))}
    </select>
  );
}

function AccountButton() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const t = useT();
  if (!user) {
    return (
      <Link to="/auth" className="type-compact rounded-[var(--radius-control)] bg-haldi-500 px-3.5 py-2 text-[15px] text-ink-950 hover:bg-haldi-400">
        {t('nav.signIn')}
      </Link>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <Link to="/auth" title={user.name} className="flex items-center gap-2.5 rounded-[var(--radius-control)] py-1 pr-2 pl-1 hover:bg-white/10">
        <span className="type-heading flex h-8 w-8 items-center justify-center rounded-full bg-haldi-500 text-[15px] text-ink-950">{user.name.charAt(0)}</span>
        <span className="hidden max-w-[10rem] truncate text-[15px] font-medium text-white 2xl:block">{user.name}</span>
      </Link>
      <button
        type="button"
        onClick={() => {
          logout();
          navigate('/');
        }}
        title={t('nav.signOut')} aria-label={t('nav.signOut')} className="rounded-[var(--radius-control)] p-2 text-neel-100 hover:bg-white/10 hover:text-white">
        <LogOut className="h-4 w-4" />
      </button>
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const t = useT();
  const location = useLocation();
  const { primary, secondary } = useNav();
  const [menuOpen, setMenuOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const tabs = [...primary.slice(0, 4), { to: '/auth', label: (user ? 'nav.you' : 'nav.signIn') as MessageKey, icon: UserRound }];
  const overflow = [...primary.slice(4), ...secondary];

  // Item 7: first visit shows the guide once (not on the auth or verify pages).
  useEffect(() => {
    if (!loading && !user && !guideSeen() && location.pathname !== '/' && !/^\/(auth|verify|reset-password|forgot-password|register-home)/.test(location.pathname)) setGuideOpen(true);
  }, [loading, user, location.pathname]);

  useEffect(() => setMenuOpen(false), [location.pathname]);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30">
        <div className="bg-neel-600">
          <div className="mx-auto flex h-14 max-w-[1200px] items-center gap-5 px-4 sm:px-6 lg:h-16 lg:px-8">
            <Wordmark />

            <nav aria-label="Main" className="hidden h-full items-stretch gap-0.5 lg:flex">
              {primary.map(({ to, label }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    cx(
                      'relative flex items-center px-2.5 text-base font-medium transition-colors xl:px-3',
                      isActive ? 'text-white after:absolute after:inset-x-3 after:bottom-0 after:h-[3px] after:bg-haldi-500' : 'text-neel-100 hover:text-white',
                    )
                  }
                >
                  {t(label)}
                </NavLink>
              ))}
            </nav>

            <div className="ml-auto flex items-center gap-2">
              <div className="hidden lg:block">
                <LanguagePicker />
              </div>
              {RUNTIME_MODE === 'local' && (
                <div className="hidden w-40 lg:block xl:w-48">
                  <PersonaSelect />
                </div>
              )}
              <NotificationBell />
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-expanded={menuOpen}
                aria-controls="site-menu"
                className="type-compact flex items-center gap-1.5 rounded-[var(--radius-control)] border border-white/25 px-2.5 py-1.5 text-[15px] text-white lg:hidden"
              >
                {menuOpen ? <X className="h-4 w-4" aria-hidden /> : <Menu className="h-4 w-4" aria-hidden />}
                {t('nav.menu')}
              </button>
              <div className="hidden lg:block">
                <AccountButton />
              </div>
            </div>
          </div>
          {menuOpen && (
            <div id="site-menu" className="space-y-3 border-t border-white/15 px-4 py-3 sm:px-6 lg:hidden">
              <nav aria-label="More" className="flex flex-wrap gap-2">
                {overflow.map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    className={({ isActive }) =>
                      cx('type-compact flex h-10 items-center gap-2 rounded-[var(--radius-control)] px-3 text-[15px]', isActive ? 'bg-haldi-500 text-ink-950' : 'bg-neel-700 text-white')
                    }
                  >
                    <Icon className="h-4 w-4" aria-hidden />
                    {t(label)}
                  </NavLink>
                ))}
                <button type="button" onClick={() => setGuideOpen(true)} className="type-compact flex h-10 items-center rounded-[var(--radius-control)] bg-neel-700 px-3 text-[15px] text-white">
                  {t('nav.howItWorks')}
                </button>
              </nav>
              <LanguagePicker />
              {RUNTIME_MODE === 'local' && (
                <div>
                  <p className="mb-2 text-sm text-neel-100">{t('nav.demoHint')}</p>
                  <PersonaSelect onDone={() => setMenuOpen(false)} />
                </div>
              )}
            </div>
          )}
        </div>
        <div className="ikat-band" aria-hidden />
        {user && !user.emailVerifiedAt && !location.pathname.startsWith('/verify-email') && location.pathname !== '/register-home' && (
          <div className="bg-haldi-100 text-ink-900">
            <div className="mx-auto flex max-w-[1200px] flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-[15px] sm:px-6 lg:px-8">
              <span>{t('verify.banner')}</span>
              <Link to={`/verify-email?next=${encodeURIComponent(location.pathname)}`} className="font-semibold text-neel-700 underline underline-offset-4">
                {t('verify.bannerCta')}
              </Link>
            </div>
          </div>
        )}
      </header>

      <main
        className={cx(
          'w-full',
          // The signed-out landing page runs colour edge to edge and manages its own width.
          location.pathname === '/' && !user
            ? 'pb-24 lg:pb-0'
            : 'mx-auto max-w-[1200px] px-4 pt-8 pb-28 sm:px-6 lg:px-8 lg:pt-12 lg:pb-20',
        )}
      >
        {children}
      </main>

      <footer className="mx-auto hidden max-w-[1200px] flex-wrap items-center gap-x-6 gap-y-2 border-t border-wash-300 px-8 py-6 text-sm text-ink-500 lg:flex">
        <span>{t('footer.rules')}</span>
        {secondary.map(({ to, label }) => (
          <Link key={to} to={to} className="font-semibold text-neel-600 hover:underline">
            {t(label)}
          </Link>
        ))}
        <button type="button" onClick={() => setGuideOpen(true)} className="font-semibold text-neel-600 hover:underline">
          {t('nav.howItWorks')}
        </button>
      </footer>

      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-wash-300 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        <div className="mx-auto flex max-w-xl items-stretch">
          {tabs.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cx(
                  'type-compact relative flex min-w-0 flex-1 flex-col items-center gap-1 px-1 pt-2.5 pb-2 text-[12px]',
                  isActive ? 'text-neel-600 before:absolute before:inset-x-4 before:top-0 before:h-[3px] before:bg-haldi-500' : 'text-ink-500',
                )
              }
            >
              <Icon className="h-[22px] w-[22px]" aria-hidden strokeWidth={1.75} />
              <span className="truncate">{t(label)}</span>
            </NavLink>
          ))}
        </div>
      </nav>

      {guideOpen && <Guide onClose={() => setGuideOpen(false)} />}
    </div>
  );
}
