import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Lock, ShieldAlert, UserPlus } from 'lucide-react';
import {
  HYDERABAD_AREA_NAMES,
  SELF_ASSIGNABLE_ROLES,
  VOLUNTEER_HELP_TYPES,
  VOLUNTEER_TIME_SLOTS,
  type SelfAssignableRole,
  type VolunteerHelpType,
} from '../../shared/constants';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function AuthPage() {
  const { user, volunteerProfile, setSession, refreshMe } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [area, setArea] = useState(HYDERABAD_AREA_NAMES[0]);
  const [addressPrivate, setAddressPrivate] = useState('');
  const [selectedRoles, setSelectedRoles] = useState<SelfAssignableRole[]>(['donor']);
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [helpTypes, setHelpTypes] = useState<VolunteerHelpType[]>(['delivery']);
  const [freeSlots, setFreeSlots] = useState<string[]>(['sat_am']);
  const [skillsText, setSkillsText] = useState('two_wheeler, sorting');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const toggleRole = (role: SelfAssignableRole) => {
    setSelectedRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
    );
  };

  const toggleSlot = (slot: string) => {
    setFreeSlots((prev) => (prev.includes(slot) ? prev.filter((s) => s !== slot) : [...prev, slot]));
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSubmitting(true);
    try {
      const res = await api.login({ email, password });
      setSession(res.token, res.user, res.volunteerProfile, res.organisations);
      navigate('/donor');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignup = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!adultConfirmed) {
      setError('Please confirm that you are 18 years or older.');
      return;
    }
    if (selectedRoles.length === 0) {
      setError('Select at least one role (donor, volunteer, or organisation).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.signup({
        email,
        password,
        name,
        area,
        addressPrivate: addressPrivate || undefined,
        roles: selectedRoles,
        adultConfirmed: true,
        volunteerHelpTypes: selectedRoles.includes('volunteer') ? helpTypes : undefined,
        volunteerFreeSlots: selectedRoles.includes('volunteer') ? freeSlots : undefined,
        volunteerSkills: selectedRoles.includes('volunteer')
          ? skillsText
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
      });
      setSession(res.token, res.user, res.volunteerProfile);
      navigate(selectedRoles.includes('organisation') ? '/org' : '/donor');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-up failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRoleUpdate = async (role: SelfAssignableRole) => {
    if (!user || user.roles.includes('admin')) return;
    setError(null);
    setSuccess(null);
    const current = user.roles.filter((r): r is SelfAssignableRole => r !== 'admin');
    const next = current.includes(role) ? current.filter((r) => r !== role) : [...current, role];
    if (next.length === 0) {
      setError('Keep at least one active role.');
      return;
    }
    try {
      await api.updateRoles({
        roles: next,
        adultConfirmed: true,
        volunteerHelpTypes: ['delivery'],
        volunteerFreeSlots: ['sat_am'],
      });
      await refreshMe();
      setSuccess('Account roles updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update roles');
    }
  };

  if (user) {
    return (
      <div className="space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="text-lg font-bold text-slate-900">{user.name}</h1>
              <p className="text-xs text-slate-500">{user.email} • {user.area}</p>
            </div>
            {user.isDemo && (
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                DEMO ACCOUNT
              </span>
            )}
          </div>

          <div className="mt-4 flex flex-wrap gap-1.5">
            {user.roles.map((role) => (
              <span
                key={role}
                className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold capitalize text-emerald-700"
              >
                {role}
              </span>
            ))}
          </div>

          {user.addressPrivate && (
            <div className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
              <span className="font-semibold text-slate-800">Your Private Pickup Address: </span>
              {user.addressPrivate}
              <p className="mt-1 text-[11px] text-slate-500">
                Shared only with your assigned volunteer after task acceptance.
              </p>
            </div>
          )}
        </div>

        {!user.roles.includes('admin') && (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-bold text-slate-900">Manage Your Roles</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              One account can be both Donor and Volunteer. Admin roles cannot be self-assigned.
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {SELF_ASSIGNABLE_ROLES.map((role) => {
                const active = user.roles.includes(role);
                return (
                  <button
                    key={role}
                    type="button"
                    onClick={() => void handleRoleUpdate(role)}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold capitalize transition ${
                      active
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {active ? `✓ ${role}` : `+ ${role}`}
                  </button>
                );
              })}
            </div>
            {volunteerProfile && (
              <p className="mt-3 text-xs text-slate-600">
                Volunteer 18+ verified • Help: {volunteerProfile.helpTypes.join(', ')} • Confirmed hours:{' '}
                <strong>{volunteerProfile.hours}h</strong>
              </p>
            )}
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2 rounded-xl bg-red-50 p-3 text-xs text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {success && (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{success}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-emerald-100 bg-emerald-50/70 p-4 text-xs text-emerald-900">
        <div className="flex items-start gap-2">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          <div>
            <p className="font-semibold">Community Safety Rules</p>
            <p className="mt-0.5 text-emerald-800">
              Only unused items (clothes, books, toys, stationery, blankets, utensils). No money, cooked food, or
              medicines. Volunteers & organisation staff must be 18+.
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`rounded-lg py-2 text-xs font-semibold transition ${
              mode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
            className={`rounded-lg py-2 text-xs font-semibold transition ${
              mode === 'signup' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Create Account
          </button>
        </div>

        {mode === 'login' ? (
          <form onSubmit={handleLogin} className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              <Lock className="h-4 w-4" />
              {submitting ? 'Signing in…' : 'Sign In'}
            </button>
            <p className="text-[11px] text-slate-500">
              Tip: In local dev mode, you can also use the <strong>Local Switch</strong> bar above (demo password:{' '}
              <code>DemoPass123!</code>).
            </p>
          </form>
        ) : (
          <form onSubmit={handleSignup} className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Full Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Kiran Kumar"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Hyderabad Locality</label>
                <select
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                >
                  {HYDERABAD_AREA_NAMES.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="kiran@example.com"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Password (8+ chars)</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Pickup Address (Private — hidden until volunteer acceptance)
              </label>
              <input
                type="text"
                value={addressPrivate}
                onChange={(e) => setAddressPrivate(e.target.value)}
                placeholder="Flat / Street (never shown publicly)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-slate-700">Roles (Admin cannot be self-assigned)</span>
              <div className="grid grid-cols-3 gap-2">
                {SELF_ASSIGNABLE_ROLES.map((role) => {
                  const active = selectedRoles.includes(role);
                  return (
                    <button
                      key={role}
                      type="button"
                      onClick={() => toggleRole(role)}
                      className={`rounded-xl border px-2 py-2 text-xs font-semibold capitalize ${
                        active
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      {role}
                    </button>
                  );
                })}
              </div>
            </div>

            {selectedRoles.includes('volunteer') && (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs font-semibold text-slate-800">Volunteer Preferences (18+)</p>
                <div className="flex flex-wrap gap-2">
                  {VOLUNTEER_HELP_TYPES.map((ht) => (
                    <button
                      key={ht}
                      type="button"
                      onClick={() => setHelpTypes([ht])}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium capitalize ${
                        helpTypes.includes(ht)
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-300 bg-white text-slate-700'
                      }`}
                    >
                      {ht}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {VOLUNTEER_TIME_SLOTS.map((slot) => (
                    <button
                      key={slot.id}
                      type="button"
                      onClick={() => toggleSlot(slot.id)}
                      className={`rounded-lg border px-2 py-1 text-[11px] ${
                        freeSlots.includes(slot.id)
                          ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-800'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      {slot.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={skillsText}
                  onChange={(e) => setSkillsText(e.target.value)}
                  placeholder="Skills (comma-separated, e.g. two_wheeler, teaching)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
            )}

            <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={adultConfirmed}
                onChange={(e) => setAdultConfirmed(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-emerald-600"
              />
              <span>
                I confirm I am <strong>18 years or older</strong> (identity verified in person by partner organisations).
              </span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              <UserPlus className="h-4 w-4" />
              {submitting ? 'Creating account…' : 'Create Account'}
            </button>
          </form>
        )}

        {error && (
          <div className="mt-3 flex items-center gap-2 rounded-xl bg-red-50 p-3 text-xs text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>
    </div>
  );
}
