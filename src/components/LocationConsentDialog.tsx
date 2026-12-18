import { useEffect, useRef } from 'react';
import { Camera, MapPin } from 'lucide-react';
import { useT } from '../i18n';
import { Button } from './ui';

/**
 * Shown before a volunteer claims a pickup. Claiming means sharing live location until delivery (the
 * server's Cedar rule refuses a claim without it), so the agreement is explicit and in plain words.
 */
export function LocationConsentDialog({
  itemTitle,
  busy,
  onAgree,
  onCancel,
}: {
  itemTitle: string;
  busy: boolean;
  onAgree: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      aria-labelledby="consent-title"
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-[var(--radius-panel,1rem)] border border-wash-200 bg-white p-0 text-ink-900 shadow-xl backdrop:bg-ink-900/50"
    >
      <div className="ikat-band h-2" aria-hidden />
      <div className="space-y-4 p-6">
        <p className="type-compact text-sm text-ink-500">{itemTitle}</p>
        <h2 id="consent-title" className="type-heading text-xl">
          {t('consent.title')}
        </h2>
        <p className="flex gap-3 text-[15px] text-ink-700">
          <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-neel-600" aria-hidden />
          {t('consent.body')}
        </p>
        <p className="flex gap-3 text-[15px] text-ink-700">
          <Camera className="mt-0.5 h-5 w-5 shrink-0 text-neel-600" aria-hidden />
          {t('consent.photos')}
        </p>
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            {t('consent.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={onAgree}>
            {t('consent.agree')}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
