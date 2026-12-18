import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import {
  BarChart3,
  Building2,
  HandHeart,
  HeartHandshake,
  LogOut,
  PackageOpen,
  ShieldCheck,
  UserRound,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { api, RUNTIME_MODE, type DemoPersona } from '../lib/api';
import { useAuth } from '../lib/auth';
import { cx } from './ui';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

function useNavItems(): NavItem[] {
  const { user } = useAuth();
  const items: NavItem[] = [
    { to: '/donor', label: 'Donate', icon: PackageOpen },
    { to: '/needs', label: 'Needs', icon: HeartHandshake },
    { to: '/volunteer', label: 'Volunteer', icon: HandHeart },
    { to: '/org', label: 'Organisation', icon: Building2 },
    { to: '/impact', label: 'Impact', icon: BarChart3 },
  ];
  if (user?.roles.includes('admin')) items.push({ to: '/admin', label: 'Admin', icon: ShieldCheck });
  return items;
}

/** Wordmark: a stepped ikat diamond, the same shape as the band. */
function Wordmark() {
  return (
    <Link to="/donor" className="flex items-center gap-2.5" aria-label="SevaSetu home">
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
      <span className="type-display text-[1.375rem] text-white">SevaSetu</span>
    </Link>
  );
}

function PersonaSelect({ onDone }: { onDone?: () => void }) {
  const { user, switchDemoUser } = useAuth();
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
      aria-label="View the app as a demo person"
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
        View as a demo person…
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
  if (!user) {
    return (
      <Link to="/auth" className="type-compact rounded-[var(--radius-control)] bg-haldi-500 px-3.5 py-2 text-[15px] text-ink-950 hover:bg-haldi-400">
        Sign in
      </Link>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <Link to="/auth" title="Your account" className="flex items-center gap-2.5 rounded-[var(--radius-control)] py-1 pr-2 pl-1 hover:bg-white/10">
        <span className="type-heading flex h-8 w-8 items-center justify-center rounded-full bg-haldi-500 text-[15px] text-ink-950">
          {user.name.charAt(0)}
        </span>
        <span className="hidden max-w-[11rem] truncate text-[15px] font-medium text-white xl:block">{user.name}</span>
      </Link>
      <button type="button" onClick={logout} title="Sign out" aria-label="Sign out" className="rounded-[var(--radius-control)] p-2 text-neel-100 hover:bg-white/10 hover:text-white">
        <LogOut className="h-4 w-4" />
      </button>
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const navItems = useNavItems();
  const [personasOpen, setPersonasOpen] = useState(false);
  const tabs = [...navItems, { to: '/auth', label: user ? 'You' : 'Sign in', icon: UserRound }];

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30">
        <div className="bg-neel-600">
          <div className="mx-auto flex h-14 max-w-[1200px] items-center gap-6 px-4 sm:px-6 lg:h-16 lg:px-8">
            <Wordmark />

            <nav aria-label="Main" className="hidden h-full items-stretch gap-1 lg:flex">
              {navItems.map(({ to, label }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    cx(
                      'relative flex items-center px-3 text-base font-medium transition-colors',
                      isActive ? 'text-white after:absolute after:inset-x-3 after:bottom-0 after:h-[3px] after:bg-haldi-500' : 'text-neel-100 hover:text-white',
                    )
                  }
                >
                  {label}
                </NavLink>
              ))}
            </nav>

            <div className="ml-auto flex items-center gap-3">
              {RUNTIME_MODE === 'local' && (
                <>
                  <div className="hidden w-64 lg:block">
                    <PersonaSelect />
                  </div>
                  <button
                    type="button"
                    onClick={() => setPersonasOpen((v) => !v)}
                    aria-expanded={personasOpen}
                    className="type-compact flex items-center gap-1.5 rounded-[var(--radius-control)] border border-white/25 px-2.5 py-1.5 text-[15px] text-white lg:hidden"
                  >
                    {personasOpen ? <X className="h-4 w-4" aria-hidden /> : <Users className="h-4 w-4" aria-hidden />}
                    {user?.isDemo ? user.name.split(' ')[0] : 'Demo'}
                  </button>
                </>
              )}
              <div className="hidden lg:block">
                <AccountButton />
              </div>
            </div>
          </div>
          {personasOpen && (
            <div className="border-t border-white/15 px-4 py-3 sm:px-6 lg:hidden">
              <p className="mb-2 text-sm text-neel-100">See the app as a donor, volunteer, organisation or admin.</p>
              <PersonaSelect onDone={() => setPersonasOpen(false)} />
            </div>
          )}
        </div>
        <div className="ikat-band" aria-hidden />
      </header>

      <main className="mx-auto w-full max-w-[1200px] px-4 pt-8 pb-28 sm:px-6 lg:px-8 lg:pt-12 lg:pb-20">{children}</main>

      <footer className="mx-auto hidden max-w-[1200px] border-t border-wash-300 px-8 py-6 text-sm text-ink-500 lg:block">
        Items and time only. Never money, cooked food or medicines. Hyderabad demo data.
      </footer>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-wash-300 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <div className="mx-auto flex max-w-xl items-stretch">
          {tabs.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cx(
                  'type-compact relative flex min-w-0 flex-1 flex-col items-center gap-1 px-0.5 pt-2.5 pb-2 text-[11px] sm:px-1 sm:text-[12px]',
                  isActive ? 'text-neel-600 before:absolute before:inset-x-3 before:top-0 before:h-[3px] before:bg-haldi-500 sm:before:inset-x-4' : 'text-ink-500',
                )
              }
            >
              <Icon className="h-[22px] w-[22px]" aria-hidden strokeWidth={1.75} />
              <span className="truncate">{label}</span>
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
