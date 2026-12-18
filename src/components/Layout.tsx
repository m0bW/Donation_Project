import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Building2,
  HandHeart,
  LogOut,
  PackageOpen,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
} from 'lucide-react';
import { api, RUNTIME_MODE, type DemoPersona } from '../lib/api';
import { useAuth } from '../lib/auth';

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout, switchDemoUser } = useAuth();
  const location = useLocation();
  const [personas, setPersonas] = useState<DemoPersona[]>([]);
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    if (RUNTIME_MODE === 'local') {
      api.listDemoPersonas().then((r) => setPersonas(r.personas)).catch(() => {});
    }
  }, []);

  const navItems = [
    { to: '/donor', label: 'Donate', icon: PackageOpen, show: true },
    { to: '/matches', label: 'Matches', icon: Sparkles, show: true },
    { to: '/volunteer', label: 'Volunteer', icon: HandHeart, show: true },
    { to: '/org', label: 'Org', icon: Building2, show: true },
    { to: '/admin', label: 'Admin', icon: ShieldCheck, show: Boolean(user?.roles.includes('admin')) },
    { to: '/auth', label: user ? 'Account' : 'Sign In', icon: UserCheck, show: true },
  ].filter((item) => item.show);

  const handlePersonaChange = async (userId: string) => {
    if (!userId) return;
    setSwitching(true);
    try {
      await switchDemoUser(userId);
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-3">
          <Link to="/" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-600 text-sm font-bold text-white">
              S
            </span>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-base font-bold tracking-tight text-slate-900">SevaSetu</span>
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                  HYD DEMO
                </span>
              </div>
              <p className="text-[11px] text-slate-500">Items & Time Only • No Money/Food/Meds</p>
            </div>
          </Link>

          <div className="flex items-center gap-2">
            {user ? (
              <div className="flex items-center gap-2">
                <div className="hidden text-right sm:block">
                  <p className="text-xs font-semibold text-slate-800">{user.name}</p>
                  <p className="text-[10px] text-slate-500">{user.roles.join(', ')}</p>
                </div>
                <button
                  type="button"
                  onClick={logout}
                  title="Sign out"
                  className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <Link
                to="/auth"
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Sign In
              </Link>
            )}
          </div>
        </div>

        {RUNTIME_MODE === 'local' && personas.length > 0 && (
          <div className="border-t border-slate-100 bg-slate-50 px-4 py-2">
            <div className="mx-auto flex max-w-2xl items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-[11px] font-medium text-slate-600">
                <Users className="h-3.5 w-3.5 text-emerald-600" />
                Local Switch:
              </span>
              <select
                aria-label="Switch local demo persona"
                disabled={switching}
                value={user?.isDemo ? user.id : ''}
                onChange={(e) => void handlePersonaChange(e.target.value)}
                className="w-full max-w-xs rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-emerald-500 focus:outline-none"
              >
                <option value="" disabled>
                  Select demo persona (Admin / Org / Donor / Volunteer)…
                </option>
                {personas.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — [{p.roles.join('+')}]
                    {p.orgStatus ? ` (${p.orgStatus})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-2xl px-4 py-4">{children}</main>

      <nav
        aria-label="Primary navigation"
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur"
      >
        <div className="mx-auto flex max-w-2xl items-center justify-around px-2 py-1.5">
          {navItems.map(({ to, label, icon: Icon }) => {
            const active = location.pathname === to || (to === '/donor' && location.pathname === '/');
            return (
              <Link
                key={to}
                to={to}
                className={`flex flex-col items-center gap-0.5 rounded-xl px-3 py-1.5 text-[11px] font-medium transition ${
                  active ? 'text-emerald-700 bg-emerald-50' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span>{label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
