import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { MailCheck } from 'lucide-react';
import { Button, Notice, Spinner, inputClass } from '../components/ui';
import { useT } from '../i18n';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

const DEV_CODE_KEY = 'capeofcare_dev_code';

/** Local demo only: there is no email server, so sign-up hands back the code and we show it here. */
export function rememberDevCode(code?: string) {
  try {
    if (code) sessionStorage.setItem(DEV_CODE_KEY, code);
  } catch {
    // ignore
  }
}
function readDevCode(): string | null {
  try {
    return sessionStorage.getItem(DEV_CODE_KEY);
  } catch {
    return null;
  }
}

/** Trust step one: prove you own the email address. */
export function VerifyEmailPage() {
  const t = useT();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next')?.startsWith('/') ? params.get('next')! : '/home';
  const { user, loading, refreshMe } = useAuth();
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(readDevCode);
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user?.emailVerifiedAt) navigate(next, { replace: true });
  }, [user?.emailVerifiedAt, navigate, next]);

  if (loading) return <Spinner label="…" />;
  if (!user) return <Navigate to={`/auth?next=${encodeURIComponent('/verify-email')}`} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await api.verifyEmail(code);
      try {
        sessionStorage.removeItem(DEV_CODE_KEY);
      } catch {
        // ignore
      }
      await refreshMe();
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'That code did not work.' });
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setMessage(null);
    try {
      const res = await api.resendEmailCode();
      if (res.devVerificationCode) {
        rememberDevCode(res.devVerificationCode);
        setDevCode(res.devVerificationCode);
      }
      setCode('');
      setMessage({ tone: 'success', text: res.message });
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Could not send a new code.' });
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <MailCheck className="h-10 w-10 text-neel-600" aria-hidden />
      <h1 className="type-display mt-4 text-[2.2rem]">{t('verify.title')}</h1>
      <p className="mt-3 text-[17px] text-ink-700">{t('verify.body', { email: user.email })}</p>
      {devCode && (
        <Notice tone="info" className="mt-6" title={t('verify.demoTitle')}>
          {t('verify.demoBody')} <strong className="text-lg tracking-[0.2em] tabular-nums">{devCode}</strong>
        </Notice>
      )}
      <form onSubmit={submit} className="mt-6 space-y-4">
        <label htmlFor="email-code" className="block text-sm font-semibold text-ink-800">
          {t('verify.label')}
        </label>
        <input
          id="email-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          className={`${inputClass} h-14 text-center text-2xl font-semibold tracking-[0.5em] tabular-nums`}
        />
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        <Button type="submit" size="lg" className="w-full" loading={busy} disabled={code.length !== 6}>
          {t('verify.submit')}
        </Button>
      </form>
      <p className="mt-4 text-[15px] text-ink-500">
        {t('verify.noCode')}{' '}
        <button type="button" onClick={() => void resend()} className="font-semibold text-neel-600 underline underline-offset-4">
          {t('verify.resend')}
        </button>
      </p>
      <p className="mt-6 text-sm text-ink-500">{t('verify.why')}</p>
    </div>
  );
}
