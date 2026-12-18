import { useState, type FormEvent } from 'react';
import { Check, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import type { CustodyCodesResponse, RequestDetailView } from '../../shared/types';
import { useT } from '../i18n';
import { Badge, Button, Field, Notice, Panel, cx, inputClass } from './ui';
import { HandoffPhoto } from './HandoffPhoto';

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function CustodyTimeline({
  request,
  codes,
  onVerifyPickup,
  onVerifyDelivery,
  onPhotoSaved,
}: {
  request: RequestDetailView;
  codes: CustodyCodesResponse | null;
  onVerifyPickup: (code: string) => Promise<void>;
  onVerifyDelivery: (code: string) => Promise<void>;
  onPhotoSaved?: () => Promise<void> | void;
}) {
  const t = useT();
  const [codeInput, setCodeInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedMsg, setConfirmedMsg] = useState<string | null>(null);

  const isVolunteerFlow = request.delivery === 'volunteer';

  const canEnterPickup =
    isVolunteerFlow && request.viewerRole === 'volunteer' && request.status === 'accepted';
  const canEnterDelivery =
    (isVolunteerFlow && request.viewerRole === 'volunteer' && request.status === 'picked_up') ||
    (!isVolunteerFlow &&
      request.viewerRole === 'donor' &&
      (request.status === 'pending' || request.status === 'accepted'));
  // Volunteer handoffs need a photo of the item first; a donor delivering in person doesn't.
  const photoStage = isVolunteerFlow && request.viewerRole === 'volunteer' ? (canEnterPickup ? 'pickup' : canEnterDelivery ? 'delivery' : null) : null;
  const photoUrl = photoStage ? request.trip?.[photoStage]?.photoUrl : undefined;
  const photoMissing = Boolean(photoStage && !photoUrl);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setConfirmedMsg(null);
    const cleaned = codeInput.trim();
    if (!/^\d{6}$/.test(cleaned)) {
      setError('Enter the 6-digit numeric code.');
      return;
    }

    setBusy(true);
    try {
      if (canEnterPickup) {
        await onVerifyPickup(cleaned);
        setConfirmedMsg('Pickup confirmed. Head to the organisation and enter their delivery code on arrival.');
      } else if (canEnterDelivery) {
        await onVerifyDelivery(cleaned);
        setConfirmedMsg('Delivery confirmed. Progress and impact counts have been updated.');
      }
      setCodeInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const steps = isVolunteerFlow
    ? [
        { id: 'pending', label: 'Reserved for organisation', done: true },
        {
          id: 'accepted',
          label: 'Volunteer accepted pickup',
          done: ['accepted', 'picked_up', 'delivered'].includes(request.status),
        },
        {
          id: 'picked_up',
          label: 'Picked up from donor (code verified)',
          done: ['picked_up', 'delivered'].includes(request.status),
        },
        {
          id: 'delivered',
          label: 'Delivered to organisation (code verified)',
          done: request.status === 'delivered',
        },
      ]
    : [
        { id: 'pending', label: 'Reserved: the donor brings it', done: true },
        {
          id: 'delivered',
          label: 'Delivered to organisation (code verified)',
          done: request.status === 'delivered',
        },
      ];

  return (
    <div className="space-y-6">
      {/* Code Display (for donor pickup or org delivery) */}
      {codes?.pickupCode && (
        <Panel
          title="Your pickup code"
          description="Show this 6-digit code to the volunteer when they collect the items."
        >
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-control)] border border-neel-100 bg-neel-50 px-5 py-4">
            <span className="type-display text-[2rem] tracking-[0.22em] text-neel-700" data-testid="pickup-code">
              {codes.pickupCode}
            </span>
            <Badge tone="haldi">Waiting for pickup</Badge>
          </div>
        </Panel>
      )}

      {codes?.deliveryCode && (
        <Panel
          title="Organisation delivery code"
          description={
            isVolunteerFlow
              ? 'Show this 6-digit code to the volunteer only after inspecting the delivered items.'
              : 'Give this 6-digit code to the donor when they drop off the items.'
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-control)] border border-neem-100 bg-neem-50 px-5 py-4">
            <span className="type-display text-[2rem] tracking-[0.22em] text-neem-700" data-testid="delivery-code">
              {codes.deliveryCode}
            </span>
            <Badge tone="neem">Check the code</Badge>
          </div>
        </Panel>
      )}

      {/* Code Entry (for volunteer or self-delivering donor) */}
      {(canEnterPickup || canEnterDelivery) && (
        <Panel
          title={canEnterPickup ? 'Enter donor pickup code' : 'Enter organisation delivery code'}
          description={
            canEnterPickup
              ? 'Ask the donor for their 6-digit pickup code before leaving with the items.'
              : 'Ask the organisation staff for their 6-digit delivery code when handing over the items.'
          }
        >
          {request.locked ? (
            <Notice tone="error" title="Verification locked">
              Maximum 5 incorrect attempts reached. Contact the organisation through chat or an admin to resolve this
              request.
            </Notice>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {photoStage && (
                <div className="border-b border-wash-200 pb-4">
                  <HandoffPhoto requestId={request.id} stage={photoStage} photoUrl={photoUrl} onSaved={() => onPhotoSaved?.()} />
                </div>
              )}
              {photoStage && <p className="font-semibold text-ink-900">{t('code.step')}</p>}
              <Field
                label="6-digit code"
                htmlFor="custody-code-input"
                hint={`${request.attemptsRemaining} of 5 attempts remaining`}
              >
                <div className="flex flex-col gap-3 sm:flex-row">
                  <input
                    id="custody-code-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className={cx(inputClass, 'type-display max-w-[14rem] tracking-[0.25em]')}
                  />
                  <Button type="submit" loading={busy} disabled={photoMissing} variant={canEnterDelivery ? 'approve' : 'primary'}>
                    <KeyRound className="h-4 w-4" aria-hidden />
                    {photoMissing ? t('photo.needed') : canEnterPickup ? 'Confirm pickup' : 'Confirm delivery'}
                  </Button>
                </div>
              </Field>

              {request.attempts > 0 && request.attemptsRemaining <= 2 && (
                <Notice tone="warning">
                  Careful: only {request.attemptsRemaining} attempt{request.attemptsRemaining === 1 ? '' : 's'} left
                  before verification locks.
                </Notice>
              )}
              {error && <Notice tone="error">{error}</Notice>}
            </form>
          )}
        </Panel>
      )}

      {confirmedMsg && <Notice tone="success">{confirmedMsg}</Notice>}

      {request.status === 'delivered' && (
        <Notice tone="success" title="Delivery verified">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />
            Custody chain complete. {request.listingQuantity} item{request.listingQuantity === 1 ? '' : 's'} recorded as
            received by {request.orgName}.
          </span>
        </Notice>
      )}

      {request.locked && !canEnterPickup && !canEnterDelivery && (
        <Notice tone="error" title="Code entry locked">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-4 w-4 shrink-0" aria-hidden />
            5 incorrect verification attempts were recorded on this request.
          </span>
        </Notice>
      )}

      {/* Custody Timeline */}
      <Panel title={t('del.steps')} description="Each step is confirmed with a code and recorded.">
        <ol className="space-y-4">
          {steps.map((step, idx) => {
            const event = request.timeline.find((t) => t.status === step.id);
            return (
              <li key={step.id} className="flex items-start gap-3">
                <span
                  className={cx(
                    'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                    step.done ? 'bg-neem-600 text-white' : 'border border-wash-300 bg-wash-50 text-ink-500',
                  )}
                  aria-hidden
                >
                  {step.done ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                </span>
                <div className="min-w-0 flex-1 border-b border-wash-200 pb-3 last:border-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className={cx('font-semibold', step.done ? 'text-ink-900' : 'text-ink-500')}>{step.label}</p>
                    {event && <span className="text-xs text-ink-500">{formatTime(event.at)}</span>}
                  </div>
                  {event?.note && <p className="mt-0.5 text-sm text-ink-500">{event.note}</p>}
                </div>
              </li>
            );
          })}
        </ol>
      </Panel>
    </div>
  );
}
