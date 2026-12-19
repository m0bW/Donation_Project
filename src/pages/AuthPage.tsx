import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Building2, CircleDashed, HandHeart, PackageOpen, ShieldCheck } from 'lucide-react';
import {
  HYDERABAD_AREA_NAMES,
  SELF_ASSIGNABLE_ROLES,
  VOLUNTEER_HELP_TYPES,
  VOLUNTEER_TIME_SLOTS,
  type SelfAssignableRole,
  type VolunteerHelpType,
} from '../../shared/constants';
import { Badge, Button, CheckRow, Field, Notice, PageHeader, Panel, TextLink, ToggleChip, cx, inputClass } from '../components/ui';
import { useT } from '../i18n';
import { rememberDevCode } from './VerifyEmailPage';
import { PinPicker } from '../components/PinPicker';
import { setStoredToken } from '../lib/api';
import { api, RUNTIME_MODE } from '../lib/api';
import { useAuth } from '../lib/auth';

const ROLE_INFO: Record<SelfAssignableRole, { label: string; body: string; Icon: typeof PackageOpen }> = {
  donor: { label: 'Donor', body: 'List unused items from your home.', Icon: PackageOpen },
  volunteer: { label: 'Volunteer (18+)', body: 'Collect and deliver items, or give time.', Icon: HandHeart },
  organisation: { label: 'Organisation staff', body: 'Post needs for a verified children’s home.', Icon: Building2 },
};

const HELP_LABEL: Record<VolunteerHelpType, string> = { delivery: 'Deliveries', time: 'Time at a home', both: 'Both' };

/** Item 5: edit name, locality and private address; change password. */
function DetailsPanel() {
  const { user, refreshMe } = useAuth();
  const t = useT();
  const [name, setName] = useState(user?.name ?? '');
  const [area, setArea] = useState(user?.area ?? HYDERABAD_AREA_NAMES[0]);
  const [address, setAddress] = useState(user?.addressPrivate ?? '');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<{ where: 'details' | 'password'; tone: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<'details' | 'password' | null>(null);

  const saveDetails = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('details');
    setMsg(null);
    try {
      await api.updateProfile({ name, area, addressPrivate: address });
      await refreshMe();
      setMsg({ where: 'details', tone: 'success', text: t('account.saved') });
    } catch (err) {
      setMsg({ where: 'details', tone: 'error', text: err instanceof Error ? err.message : 'Could not save.' });
    } finally {
      setBusy(null);
    }
  };

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('password');
    setMsg(null);
    try {
      const res = await api.changePassword({ currentPassword: current, newPassword: next });
      setStoredToken(res.token);
      setCurrent('');
      setNext('');
      setMsg({ where: 'password', tone: 'success', text: t('account.passwordChanged') });
    } catch (err) {
      setMsg({ where: 'password', tone: 'error', text: err instanceof Error ? err.message : 'Could not change it.' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6 lg:col-span-1">
      <form onSubmit={saveDetails}>
        <Panel title={t('account.details')}>
          <div className="space-y-4">
            <Field label={t('account.name')} htmlFor="acc-name">
              <input id="acc-name" required minLength={2} className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </Field>
            <Field label={t('account.area')} htmlFor="acc-area">
              <select id="acc-area" className={inputClass} value={area} onChange={(e) => setArea(e.target.value)}>
                {HYDERABAD_AREA_NAMES.map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </Field>
            <Field label={t('account.address')} htmlFor="acc-addr" hint={t('account.addressHint')}>
              <input id="acc-addr" className={inputClass} value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="street-address" />
            </Field>
            {msg?.where === 'details' && <Notice tone={msg.tone}>{msg.text}</Notice>}
            <Button type="submit" loading={busy === 'details'}>
              {t('account.save')}
            </Button>
          </div>
        </Panel>
      </form>
      <form onSubmit={changePassword}>
        <Panel title={t('account.password')}>
          <div className="space-y-4">
            <Field label={t('account.currentPassword')} htmlFor="acc-cur">
              <input id="acc-cur" type="password" required className={inputClass} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
            </Field>
            <Field label={t('account.newPassword')} htmlFor="acc-new" hint={t('account.passwordHint')}>
              <input id="acc-new" type="password" required minLength={8} className={inputClass} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
            </Field>
            {msg?.where === 'password' && <Notice tone={msg.tone}>{msg.text}</Notice>}
            <Button type="submit" variant="secondary" loading={busy === 'password'}>
              {t('account.password')}
            </Button>
          </div>
        </Panel>
      </form>
    </div>
  );
}

/** Each trust check this person has passed, and how to do the ones they haven't. */
function TrustChecks() {
  const t = useT();
  const { user, volunteerProfile, trust } = useAuth();
  if (!user) return null;
  const delivers = volunteerProfile?.helpTypes.some((h) => h === 'delivery' || h === 'both');
  const rows: { done: boolean; text: string; href?: string }[] = [
    { done: Boolean(user.emailVerifiedAt), text: user.emailVerifiedAt ? t('trust.emailVerified') : t('trust.needEmail'), href: '/verify-email?next=/auth' },
    { done: true, text: 'You confirmed you are 18 or older.' },
  ];
  if (user.roles.includes('volunteer') && delivers) {
    const by = trust?.idCheckedBy ?? [];
    rows.push({ done: by.length > 0, text: by.length ? t('trust.idChecked', { homes: by.join(', ') }) : t('trust.needId'), href: '/volunteer' });
  }
  if (trust && trust.completedDeliveries > 0) rows.push({ done: true, text: t('trust.deliveries', { n: trust.completedDeliveries }) });
  if (volunteerProfile && volunteerProfile.hours > 0) rows.push({ done: true, text: t('trust.hours', { n: volunteerProfile.hours }) });
  if (user.roles.includes('volunteer') && delivers && trust) {
    rows.push(
      trust.openTripFlags >= 3
        ? { done: false, text: t('trust.underReview', { n: trust.openTripFlags }) }
        : { done: true, text: trust.openTripFlags ? t('trust.someFlags', { n: trust.openTripFlags }) : t('trust.cleanTrips') },
    );
  }
  rows.push({ done: true, text: 'Your exact address is never shown publicly.' });

  return (
    <Panel tone="quiet" title={t('trust.panelTitle')} description={t('trust.panelBody')}>
      <ul className="space-y-2.5 text-[15px] text-ink-700">
        {rows.map((r) => (
          <li key={r.text} className="flex gap-2.5">
            {r.done ? (
              <ShieldCheck className="mt-0.5 h-[18px] w-[18px] shrink-0 text-neem-600" aria-hidden />
            ) : (
              <CircleDashed className="mt-0.5 h-[18px] w-[18px] shrink-0 text-haldi-800" aria-hidden />
            )}
            {r.done || !r.href ? (
              <span>{r.text}</span>
            ) : (
              <Link to={r.href} className="font-semibold text-neel-700 underline underline-offset-4">
                {r.text}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function AccountView() {
  const { user, refreshMe } = useAuth();
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [busyRole, setBusyRole] = useState<string | null>(null);
  if (!user) return null;
  const isAdmin = user.roles.includes('admin');

  const toggle = async (role: SelfAssignableRole) => {
    setMessage(null);
    const current = user.roles.filter((r): r is SelfAssignableRole => r !== 'admin');
    const next = current.includes(role) ? current.filter((r) => r !== role) : [...current, role];
    if (next.length === 0) {
      setMessage({ tone: 'error', text: 'Keep at least one role turned on.' });
      return;
    }
    setBusyRole(role);
    try {
      await api.updateRoles({ roles: next, adultConfirmed: true, volunteerHelpTypes: ['delivery'], volunteerFreeSlots: ['sat_am'] });
      await refreshMe();
      setMessage({ tone: 'success', text: 'Roles updated.' });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Could not update roles.' });
    } finally {
      setBusyRole(null);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={user.isDemo ? <Badge tone="haldi">Demo account</Badge> : undefined}
        title={user.name}
        description={`${user.email}. ${user.area}, Hyderabad.`}
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-8">
        <Panel title="What you do on Cape of Care" description="Turn roles on or off. Admin access can't be self-assigned.">
          {isAdmin ? (
            <Notice tone="info" title="Admin account">Admin roles are managed by the platform team.</Notice>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-3">
              {SELF_ASSIGNABLE_ROLES.map((role) => {
                const on = user.roles.includes(role);
                const { label, body, Icon } = ROLE_INFO[role];
                return (
                  <li key={role}>
                    <button
                      type="button"
                      aria-pressed={on}
                      disabled={busyRole !== null}
                      onClick={() => void toggle(role)}
                      className={cx(
                        'flex h-full w-full flex-col items-start gap-2 rounded-[var(--radius-card)] border-2 p-4 text-left transition-colors',
                        on ? 'border-neel-600 bg-neel-50' : 'border-transparent bg-white hover:border-wash-300',
                      )}
                    >
                      <Icon className={cx('h-6 w-6', on ? 'text-neel-700' : 'text-ink-500')} aria-hidden />
                      <span className="type-heading text-lg">{label}</span>
                      <span className="text-sm text-ink-500">{body}</span>
                      <span className={cx('mt-auto text-xs font-semibold', on ? 'text-neel-700' : 'text-ink-500')}>
                        {busyRole === role ? 'Saving…' : on ? 'On' : 'Off'}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {message && <Notice tone={message.tone} className="mt-4">{message.text}</Notice>}
        </Panel>

        <DetailsPanel />

        <TrustChecks />

        {user.roles.includes('donor') && (
          <div className="lg:col-start-1">
            <PinPicker
              kind="pickup"
              pin={user.pin}
              address={user.addressPrivate}
              fallback={{ lat: user.lat ?? 17.385, lng: user.lng ?? 78.4867 }}
              onSaved={() => void refreshMe()}
            />
          </div>
        )}
      </div>
    </>
  );
}

export function AuthPage() {
  const { user, setSession } = useAuth();
  const t = useT();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const nextPath = params.get('next')?.startsWith('/') ? params.get('next')! : '/home';
  const presetRole = params.get('role') as SelfAssignableRole | null;
  const [mode, setMode] = useState<'login' | 'signup'>(params.get('mode') === 'signup' ? 'signup' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [area, setArea] = useState(HYDERABAD_AREA_NAMES[0]);
  const [addressPrivate, setAddressPrivate] = useState('');
  const [roles, setRoles] = useState<SelfAssignableRole[]>(presetRole && SELF_ASSIGNABLE_ROLES.includes(presetRole) ? [presetRole] : ['donor']);
  const [adult, setAdult] = useState(false);
  const [helpTypes, setHelpTypes] = useState<VolunteerHelpType[]>(['delivery']);
  const [freeSlots, setFreeSlots] = useState<string[]>(['sat_am']);
  const [skills, setSkills] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <AccountView />;

  const toggleIn = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        const res = await api.login({ email, password });
        setSession(res.token, res.user, res.volunteerProfile, res.organisations);
        // On AWS an unconfirmed account can't sign in yet: a fresh code has been emailed.
        navigate(res.token === 'pending' ? `/verify-email?next=${encodeURIComponent(nextPath)}` : nextPath);
        return;
      }
      if (!adult) throw new Error('Confirm that you are 18 or older to join.');
      if (roles.length === 0) throw new Error('Choose at least one way to take part.');
      const isVol = roles.includes('volunteer');
      const res = await api.signup({
        email,
        password,
        name,
        area,
        addressPrivate: addressPrivate || undefined,
        roles,
        adultConfirmed: true,
        volunteerHelpTypes: isVol ? helpTypes : undefined,
        volunteerFreeSlots: isVol ? freeSlots : undefined,
        volunteerSkills: isVol ? skills.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      });
      setSession(res.token, res.user, res.volunteerProfile);
      rememberDevCode(res.devVerificationCode);
      const after = params.get('next') ? nextPath : roles.includes('organisation') ? '/register-home' : '/home';
      navigate(`/verify-email?next=${encodeURIComponent(after)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 overflow-hidden rounded-[var(--radius-card)] bg-white lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className="hidden flex-col justify-between gap-10 bg-neel-600 p-10 text-white lg:flex">
        <div>
          <h1 className="type-display text-[2.75rem] text-white">A bridge from your shelf to a child's hands.</h1>
          <p className="mt-4 text-[17px] text-neel-100">
            Cape of Care connects Hyderabad households with verified children's homes. Items and time only: never money, cooked food or
            medicines.
          </p>
        </div>
        <ul className="space-y-4 text-sm">
          {SELF_ASSIGNABLE_ROLES.map((r) => {
            const { label, body, Icon } = ROLE_INFO[r];
            return (
              <li key={r} className="flex gap-3">
                <Icon className="h-5 w-5 shrink-0 text-haldi-500" aria-hidden />
                <span>
                  <span className="block font-semibold">{label}</span>
                  <span className="text-neel-100">{body}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="p-5 sm:p-8 lg:p-10">
        <div className="mb-8 flex gap-6 border-b border-wash-300" role="tablist" aria-label="Sign in or create account">
          {(['login', 'signup'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => {
                setMode(m);
                setError(null);
              }}
              className={cx('-mb-px border-b-[3px] pb-2.5 text-base font-semibold', mode === m ? 'border-haldi-500 text-ink-900' : 'border-transparent text-ink-500 hover:text-ink-900')}
            >
              {m === 'login' ? t('auth.signInTab') : t('auth.createTab')}
            </button>
          ))}
        </div>

        <h2 className="type-display mb-2 text-[2rem]">{mode === 'login' ? t('auth.welcome') : t('auth.join')}</h2>
        <p className="mb-6 text-sm text-ink-500">
          {mode === 'login' ? 'Sign in with your email and password.' : 'Everyone on Cape of Care is 18 or older.'}
        </p>

        <form onSubmit={submit} className="space-y-4">
          {mode === 'signup' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name" htmlFor="name">
                <input id="name" required className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </Field>
              <Field label="Locality" htmlFor="area">
                <select id="area" className={inputClass} value={area} onChange={(e) => setArea(e.target.value)}>
                  {HYDERABAD_AREA_NAMES.map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
              </Field>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('auth.email')} htmlFor="email">
              <input id="email" type="email" required className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            </Field>
            <Field label={t('auth.password')} htmlFor="password" hint={mode === 'signup' ? 'At least 8 characters.' : undefined}>
              <input
                id="password"
                type="password"
                required
                minLength={mode === 'signup' ? 8 : 1}
                className={inputClass}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
            </Field>
          </div>

          {mode === 'signup' && (
            <>
              <Field label="Pickup address (private, optional)" htmlFor="addr" hint="Only shared with the volunteer assigned to collect from you.">
                <input id="addr" className={inputClass} value={addressPrivate} onChange={(e) => setAddressPrivate(e.target.value)} autoComplete="street-address" />
              </Field>

              <fieldset>
                <legend className="mb-2 text-sm font-semibold text-ink-800">How will you take part?</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  {SELF_ASSIGNABLE_ROLES.map((r) => {
                    const on = roles.includes(r);
                    const { label, Icon } = ROLE_INFO[r];
                    return (
                      <button
                        key={r}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setRoles((rs) => toggleIn(rs, r))}
                        className={cx(
                          'flex h-11 items-center gap-2 rounded-[var(--radius-control)] border px-3 text-[15px] font-medium',
                          on ? 'border-neel-600 bg-neel-50 text-neel-800' : 'border-wash-300 text-ink-700',
                        )}
                      >
                        <Icon className="h-4 w-4" aria-hidden />
                        {label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {roles.includes('organisation') && (
                <Notice tone="info">
                  {t('auth.orgNote')} <TextLink to="/register-home">{t('reg.title')}</TextLink>
                </Notice>
              )}

              {roles.includes('volunteer') && (
                <Panel tone="quiet" className="!p-4">
                  <div className="space-y-4">
                    <div>
                      <p className="mb-2 text-sm font-semibold text-ink-800">I can help with</p>
                      <div className="flex flex-wrap gap-2">
                        {VOLUNTEER_HELP_TYPES.map((h) => (
                          <ToggleChip key={h} active={helpTypes.includes(h)} onClick={() => setHelpTypes((hs) => toggleIn(hs, h))}>
                            {HELP_LABEL[h]}
                          </ToggleChip>
                        ))}
                      </div>
                    </div>
                    <div>
                      <p className="mb-2 text-sm font-semibold text-ink-800">I'm usually free</p>
                      <div className="flex flex-wrap gap-2">
                        {VOLUNTEER_TIME_SLOTS.map((s) => (
                          <ToggleChip key={s.id} active={freeSlots.includes(s.id)} onClick={() => setFreeSlots((fs) => toggleIn(fs, s.id))}>
                            {s.label}
                          </ToggleChip>
                        ))}
                      </div>
                    </div>
                    <Field label="Skills (optional)" htmlFor="skills" hint="Comma separated, e.g. two-wheeler, teaching, Telugu.">
                      <input id="skills" className={inputClass} value={skills} onChange={(e) => setSkills(e.target.value)} />
                    </Field>
                  </div>
                </Panel>
              )}

              <CheckRow checked={adult} onChange={setAdult}>
                I confirm I am 18 or older. Partner homes check ID in person; never upload ID documents here.
              </CheckRow>
            </>
          )}

          {error && <Notice tone="error">{error}</Notice>}

          <Button type="submit" size="lg" className="w-full" loading={busy}>
            {mode === 'login' ? t('auth.signInTab') : t('auth.createTab')}
          </Button>
          {mode === 'login' && (
            <>
              <p className="text-center text-[15px]">
                <TextLink to="/forgot-password">{t('auth.forgot')}</TextLink>
              </p>
              {RUNTIME_MODE === 'local' && (
                <p className="text-center text-xs text-ink-500">Demo accounts use the password DemoPass123!, or pick a person from the demo switcher.</p>
              )}
            </>
          )}
        </form>
      </div>
    </div>
  );
}
