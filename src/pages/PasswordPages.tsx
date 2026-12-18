import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Field, Notice, TextLink, inputClass } from '../components/ui';
import { useT } from '../i18n';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

function Shell({ title, body, children }: { title: string; body?: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-md rounded-[var(--radius-card)] bg-white p-6 sm:p-8">
      <h1 className="type-display text-[2rem]">{title}</h1>
      {body && <p className="mt-2 text-[15px] text-ink-700">{body}</p>}
      <div className="mt-6">{children}</div>
    </div>
  );
}

/** Item 5: ask for a reset link. Same reply whether or not the email has an account. */
export function ForgotPasswordPage() {
  const t = useT();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ message: string; devResetLink?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setResult(await api.forgotPassword(email));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={t('auth.forgotTitle')} body={t('auth.forgotBody')}>
      {result ? (
        <div className="space-y-4">
          <Notice tone="success">{result.message}</Notice>
          {result.devResetLink && (
            <Notice tone="info" title={t('auth.devLink')}>
              <Link to={result.devResetLink} className="break-all font-semibold underline">
                {window.location.origin}
                {result.devResetLink}
              </Link>
            </Notice>
          )}
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email" htmlFor="forgot-email">
            <input id="forgot-email" type="email" required autoComplete="email" className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" size="lg" className="w-full" loading={busy}>
            {t('auth.sendLink')}
          </Button>
        </form>
      )}
      <p className="mt-6 text-[15px]">
        <TextLink to="/auth">{t('auth.backToSignIn')}</TextLink>
      </p>
    </Shell>
  );
}

/** Item 5: choose a new password from the emailed link. Signs you in afterwards. */
export function ResetPasswordPage() {
  const t = useT();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { setSession } = useAuth();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const token = params.get('token') ?? '';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.resetPassword(token, password);
      setSession(res.token, res.user);
      navigate('/home');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={t('auth.resetTitle')}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('account.newPassword')} htmlFor="reset-password" hint="At least 8 characters.">
          <input id="reset-password" type="password" required minLength={8} autoComplete="new-password" className={inputClass} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {!token && <Notice tone="error">This reset link is incomplete. Ask for a new one.</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!token}>
          {t('auth.resetButton')}
        </Button>
      </form>
      <p className="mt-6 text-[15px]">
        <TextLink to="/forgot-password">{t('auth.forgotTitle')}</TextLink>
      </p>
    </Shell>
  );
}
