import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { FileCheck2, Upload } from 'lucide-react';
import { HYDERABAD_AREA_NAMES, type SelfAssignableRole } from '../../shared/constants';
import { createOrganisationSchema } from '../../shared/schemas';
import type { OrgRegistrationType } from '../../shared/types';
import { Button, CheckRow, Field, Notice, Panel, Spinner, TextLink, inputClass } from '../components/ui';
import { useT } from '../i18n';
import type { MessageKey } from '../i18n/en';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

const REG_TYPES: [OrgRegistrationType, MessageKey][] = [
  ['cci', 'reg.typeCci'],
  ['trust', 'reg.typeTrust'],
  ['society', 'reg.typeSociety'],
  ['section8', 'reg.typeSection8'],
];
const CERT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const homeDetailsSchema = createOrganisationSchema.omit({ certificateKey: true });

interface PickedFile {
  fileName: string;
  mimeType: string;
  dataBase64: string;
}

function readFile(file: File): Promise<PickedFile> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ fileName: file.name, mimeType: file.type, dataBase64: String(reader.result).split(',')[1] ?? '' });
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * One form for a children's home: the staff member's account, the home's legal registration and its
 * certificate. Nothing goes live until an admin has checked the certificate, the registration number
 * and called the phone number. A new account confirms its email in place before anything is submitted.
 */
export function RegisterHomePage() {
  const t = useT();
  const navigate = useNavigate();
  const { user, organisations, loading, setSession, refreshMe } = useAuth();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [homeName, setHomeName] = useState('');
  const [description, setDescription] = useState('');
  const [area, setArea] = useState(HYDERABAD_AREA_NAMES[0]);
  const [address, setAddress] = useState('');
  const [registrationType, setRegistrationType] = useState<OrgRegistrationType>('cci');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [darpanId, setDarpanId] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [certificate, setCertificate] = useState<PickedFile | null>(null);
  const [adult, setAdult] = useState(false);
  const [step, setStep] = useState<'form' | 'code'>('form');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading) return <Spinner label="…" />;
  if (user && organisations.some((o) => o.status !== 'rejected')) return <Navigate to="/org" replace />;

  const details = () =>
    homeDetailsSchema.safeParse({
      name: homeName,
      description,
      area,
      address,
      registrationType,
      registrationNumber,
      darpanId,
      contactPhone,
      adultStaffConfirmed: adult || undefined,
    });

  /** Upload the certificate and register the home. Needs a confirmed email (Cedar rule). */
  const finish = async () => {
    const d = details();
    if (!d.success || !certificate) throw new Error('Check the home details.');
    const { certificateKey } = await api.uploadCertificate(certificate);
    await api.registerOrganisation({ ...d.data, adultStaffConfirmed: true, certificateKey });
    await refreshMe();
    navigate('/org');
  };

  const pickCertificate = async (file?: File) => {
    setError(null);
    if (!file) return;
    if (!CERT_TYPES.includes(file.type)) return setError('Upload a JPG, PNG, WebP or PDF file.');
    if (file.size > 5 * 1024 * 1024) return setError('The file is larger than 5 MB.');
    setCertificate(await readFile(file));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const d = details();
    if (!d.success) return setError(d.error.issues[0]?.message ?? 'Check the home details.');
    if (!certificate) return setError('Upload a photo or PDF of your registration certificate.');
    setBusy(true);
    try {
      if (!user) {
        const res = await api.signup({ email, password, name, area, roles: ['organisation'], adultConfirmed: true });
        setSession(res.token, res.user, res.volunteerProfile);
        setDevCode(res.devVerificationCode ?? null);
        setStep('code');
        return;
      }
      if (!user.roles.includes('organisation')) {
        const roles = [...user.roles.filter((r): r is SelfAssignableRole => r !== 'admin'), 'organisation' as const];
        await api.updateRoles({ roles, adultConfirmed: true });
      }
      if (!user.emailVerifiedAt) {
        const res = await api.resendEmailCode();
        setDevCode(res.devVerificationCode ?? null);
        setStep('code');
        return;
      }
      await finish();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const confirmAndFinish = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.verifyEmail(code);
      await finish();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const steps: MessageKey[] = ['reg.step1', 'reg.step2', 'reg.step3'];
  const intro = (
    <div>
      <h1 className="type-display text-[2.4rem] sm:text-[3rem]">{t('reg.title')}</h1>
      <p className="mt-3 max-w-md text-[17px] text-ink-700">{t('reg.lede')}</p>
      <ol className="mt-8 space-y-4">
        {steps.map((k, i) => (
          <li key={k} className="flex items-center gap-4">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-neel-600 text-sm font-bold text-white">{i + 1}</span>
            <span className="text-[16px] font-medium">{t(k)}</span>
          </li>
        ))}
      </ol>
      <Panel tone="quiet" title={t('reg.whatNext')} className="mt-8 hidden lg:block">
        <p className="text-sm text-ink-700">{t('reg.whatNextBody')}</p>
      </Panel>
      {!user && (
        <p className="mt-6 text-[15px] text-ink-500">
          {t('reg.alreadyHave')} <TextLink to="/auth?next=/register-home">{t('auth.signInTab')}</TextLink>
        </p>
      )}
    </div>
  );

  if (step === 'code') {
    return (
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-12">
        {intro}
        <form onSubmit={confirmAndFinish}>
          <Panel title={t('reg.codeTitle')}>
            <div className="space-y-4">
              <p className="text-[15px] text-ink-700">{t('reg.codeBody', { email: user?.email ?? email })}</p>
              {devCode && (
                <Notice tone="info" title={t('verify.demoTitle')}>
                  {t('verify.demoBody')} <strong className="text-lg tracking-[0.2em] tabular-nums">{devCode}</strong>
                </Notice>
              )}
              <Field label={t('verify.label')} htmlFor="reg-code">
                <input
                  id="reg-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className={`${inputClass} h-14 max-w-[14rem] text-center text-2xl font-semibold tracking-[0.5em] tabular-nums`}
                />
              </Field>
              {error && <Notice tone="error">{error}</Notice>}
              <Button type="submit" size="lg" loading={busy} disabled={code.length !== 6}>
                {t('reg.codeSubmit')}
              </Button>
            </div>
          </Panel>
        </form>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-12">
      {intro}
      <form onSubmit={submit} className="space-y-6">
        {user ? (
          <Notice tone="info">{t('reg.signedInAs', { name: user.name })}</Notice>
        ) : (
          <Panel title={t('reg.aboutYou')}>
            <div className="space-y-4">
              <Field label="Full name" htmlFor="reg-name">
                <input id="reg-name" required className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('auth.email')} htmlFor="reg-email">
                  <input id="reg-email" type="email" required className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
                </Field>
                <Field label={t('auth.password')} htmlFor="reg-password" hint="At least 8 characters.">
                  <input
                    id="reg-password"
                    type="password"
                    required
                    minLength={8}
                    className={inputClass}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                  />
                </Field>
              </div>
            </div>
          </Panel>
        )}

        <Panel title={t('reg.yourHome')}>
          <div className="space-y-4">
            <Field label={t('reg.homeName')} htmlFor="reg-home">
              <input id="reg-home" required minLength={3} className={inputClass} value={homeName} onChange={(e) => setHomeName(e.target.value)} />
            </Field>
            <Field label={t('reg.whoYouServe')} htmlFor="reg-desc" hint={t('reg.whoHint')}>
              <textarea id="reg-desc" required minLength={10} rows={3} className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Locality" htmlFor="reg-area">
                <select id="reg-area" className={inputClass} value={area} onChange={(e) => setArea(e.target.value)}>
                  {HYDERABAD_AREA_NAMES.map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
              </Field>
              <Field label={t('reg.address')} htmlFor="reg-addr" hint={t('reg.addressHint')}>
                <input id="reg-addr" required minLength={6} className={inputClass} value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="street-address" />
              </Field>
            </div>
          </div>
        </Panel>

        <Panel title={t('reg.regType')}>
          <div className="space-y-4">
            <fieldset>
              <legend className="sr-only">{t('reg.regType')}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {REG_TYPES.map(([value, label]) => (
                  <label
                    key={value}
                    className={`flex cursor-pointer items-center gap-3 rounded-[var(--radius-control)] border px-3 py-3 text-[15px] ${
                      registrationType === value ? 'border-neel-600 bg-neel-50 font-semibold text-neel-800' : 'border-wash-300'
                    }`}
                  >
                    <input type="radio" name="reg-type" value={value} checked={registrationType === value} onChange={() => setRegistrationType(value)} className="accent-neel-600" />
                    {t(label)}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('reg.regNumber')} htmlFor="reg-number" hint={t('reg.regNumberHint')}>
                <input id="reg-number" required className={inputClass} value={registrationNumber} onChange={(e) => setRegistrationNumber(e.target.value)} />
              </Field>
              <Field label={t('reg.darpan')} htmlFor="reg-darpan">
                <input id="reg-darpan" className={inputClass} value={darpanId} onChange={(e) => setDarpanId(e.target.value)} />
              </Field>
            </div>
            <Field label={t('reg.phone')} htmlFor="reg-phone" hint={t('reg.phoneHint')}>
              <input id="reg-phone" type="tel" required inputMode="tel" autoComplete="tel" className={inputClass} value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} />
            </Field>
            <Field label={t('reg.certificate')} htmlFor="reg-cert" hint={t('reg.certificateHint')}>
              <label
                htmlFor="reg-cert"
                className="flex cursor-pointer items-center gap-3 rounded-[var(--radius-control)] border border-dashed border-neel-300 bg-neel-50/50 px-4 py-4 text-[15px] hover:border-neel-600"
              >
                {certificate ? <FileCheck2 className="h-5 w-5 shrink-0 text-neem-600" aria-hidden /> : <Upload className="h-5 w-5 shrink-0 text-neel-600" aria-hidden />}
                <span className="min-w-0 truncate">{certificate ? t('reg.certificateUploaded', { name: certificate.fileName }) : t('reg.certificate')}</span>
              </label>
              <input id="reg-cert" type="file" accept=".pdf,image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void pickCertificate(e.target.files?.[0])} />
            </Field>
            <CheckRow checked={adult} onChange={setAdult}>
              {t('reg.confirm')}
            </CheckRow>
          </div>
        </Panel>

        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" size="lg" className="w-full sm:w-auto" loading={busy}>
          {t('reg.submit')}
        </Button>
        <p className="text-sm text-ink-500 lg:hidden">{t('reg.whatNextBody')}</p>
      </form>
    </div>
  );
}
