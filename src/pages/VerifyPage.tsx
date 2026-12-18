import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, XCircle } from 'lucide-react';
import { Spinner, TextLink } from '../components/ui';
import { api } from '../lib/api';

/** Public certificate check: shows only the name, confirmed hours and issue date. */
export function VerifyPage() {
  const { id = '' } = useParams();
  const [result, setResult] = useState<{ volunteerName: string; hours: number; issuedAt: string } | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'missing'>('loading');

  useEffect(() => {
    api
      .verifyCertificate(id)
      .then((r) => {
        setResult(r);
        setState('ok');
      })
      .catch(() => setState('missing'));
  }, [id]);

  return (
    <div className="mx-auto max-w-xl py-4">
      <p className="text-[15px] text-ink-500">Certificate {id.toUpperCase()}</p>
      {state === 'loading' && <Spinner label="Checking the certificate…" />}
      {state === 'ok' && result && (
        <>
          <h1 className="type-display mt-2 text-[2.75rem]">{result.volunteerName}</h1>
          <p className="mt-4 flex items-start gap-3 text-[17px] text-ink-700">
            <CheckCircle2 className="mt-1 h-5 w-5 shrink-0 text-neem-600" aria-hidden />
            <span>
              This is a genuine Cape of Care certificate for <strong>{result.hours} confirmed hours</strong> of volunteer service, issued{' '}
              {new Date(result.issuedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}. Hours are
              confirmed by the receiving homes.
            </span>
          </p>
        </>
      )}
      {state === 'missing' && (
        <>
          <h1 className="type-display mt-2 text-[2.75rem]">Not found</h1>
          <p className="mt-4 flex items-start gap-3 text-[17px] text-ink-700">
            <XCircle className="mt-1 h-5 w-5 shrink-0 text-manjistha-600" aria-hidden />
            No certificate has this number. Check the number on the certificate, or scan its QR code again.
          </p>
        </>
      )}
      <p className="mt-8 text-[15px] text-ink-500">
        <TextLink to="/donor">About Cape of Care</TextLink>
      </p>
    </div>
  );
}
