import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, HandHeart, PackageOpen, X } from 'lucide-react';
import { useT } from '../i18n';
import { useAuth } from '../lib/auth';
import { LanguagePicker } from './chrome';

const SEEN_KEY = 'sevasetu_guide_seen';

export function guideSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return true; // can't remember it, so don't nag on every visit
  }
}

function markSeen() {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    // ignore
  }
}

/**
 * Item 7: first-visit guide. Three steps in plain words, then "how would you like to help?",
 * which opens sign-up with that role already chosen.
 */
export function Guide({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { user } = useAuth();
  const navigate = useNavigate();
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialog.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  });

  const close = () => {
    markSeen();
    onClose();
  };
  const go = (path: string) => {
    markSeen();
    onClose();
    navigate(path);
  };

  const steps = [
    [t('guide.step1Title'), t('guide.step1')],
    [t('guide.step2Title'), t('guide.step2')],
    [t('guide.step3Title'), t('guide.step3')],
  ];
  const choices = [
    { label: t('guide.asDonor'), Icon: PackageOpen, path: user ? '/donor/new' : '/auth?mode=signup&role=donor' },
    { label: t('guide.asVolunteer'), Icon: HandHeart, path: user ? '/volunteer' : '/auth?mode=signup&role=volunteer' },
    { label: t('guide.asOrg'), Icon: Building2, path: user ? '/org' : '/auth?mode=signup&role=organisation' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink-950/50 sm:items-center sm:p-6" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="guide-title"
        className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-t-[var(--radius-card)] bg-white focus:outline-none sm:rounded-[var(--radius-card)]"
      >
        <div className="ikat-band" aria-hidden />
        <div className="p-5 sm:p-8">
          <div className="flex items-start justify-between gap-4">
            <h2 id="guide-title" className="type-display text-[2rem] sm:text-[2.5rem]">
              {t('guide.title')}
            </h2>
            <button type="button" onClick={close} aria-label={t('nav.close')} className="rounded-[var(--radius-control)] p-2 text-ink-500 hover:bg-wash-100">
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="mt-2">
            <LanguagePicker onDark={false} />
          </div>
          <ol className="mt-6 grid gap-5 sm:grid-cols-3">
            {steps.map(([title, body], i) => (
              <li key={title}>
                <span className="type-display text-[2rem] leading-none text-haldi-500">{i + 1}</span>
                <p className="type-heading mt-2 text-lg">{title}</p>
                <p className="mt-1 text-[15px] text-ink-700">{body}</p>
              </li>
            ))}
          </ol>
          <p className="mt-6 border-t border-wash-200 pt-5 text-[15px] font-medium text-manjistha-700">{t('footer.rules')}</p>
          <h3 className="type-heading mt-6 text-xl">{t('guide.choose')}</h3>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            {choices.map(({ label, Icon, path }) => (
              <button
                key={label}
                type="button"
                onClick={() => go(path)}
                className="flex items-center gap-3 rounded-[var(--radius-control)] border-2 border-wash-300 bg-white p-3.5 text-left text-[15px] font-semibold hover:border-neel-600 hover:bg-neel-50"
              >
                <Icon className="h-6 w-6 shrink-0 text-neel-600" aria-hidden />
                {label}
              </button>
            ))}
          </div>
          <button type="button" onClick={close} className="mt-4 text-[15px] font-semibold text-neel-600 underline decoration-neel-300 decoration-2 underline-offset-4">
            {t('guide.browse')}
          </button>
        </div>
      </div>
    </div>
  );
}
