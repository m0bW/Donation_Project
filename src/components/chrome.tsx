import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Bell, Flag, Languages, X } from 'lucide-react';
import type { AppNotification, ReportTargetType } from '../../shared/types';
import { LANGS, useI18n } from '../i18n';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Notice, cx, inputClass } from './ui';

function timeAgo(iso: string) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins} min`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} h`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/** Item 4: the bell. Polls every 30 s and on every page change. */
export function NotificationBell({ onDark = true }: { onDark?: boolean }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    if (!user) return;
    api
      .notifications()
      .then((r) => {
        setItems(r.notifications);
        setUnread(r.unreadCount);
      })
      .catch(() => {});
  }, [user?.id]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load, location.pathname]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  if (!user) return null;

  const openItem = async (n: AppNotification) => {
    setOpen(false);
    if (!n.readAt) {
      await api.markNotificationRead(n.id).catch(() => {});
      load();
    }
    if (n.link) navigate(n.link);
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={unread ? `${t('bell.open')}, ${t('bell.unread', { n: unread })}` : t('bell.open')}
        className={cx('relative rounded-[var(--radius-control)] p-2', onDark ? 'text-white hover:bg-white/10' : 'text-ink-700 hover:bg-wash-200')}
      >
        <Bell className="h-5 w-5" aria-hidden />
        {unread > 0 && (
          <span className="type-compact absolute -top-0.5 -right-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-manjistha-600 px-1 text-[12px] text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="fixed inset-x-3 top-16 z-50 max-h-[70vh] overflow-y-auto rounded-[var(--radius-card)] bg-white text-ink-900 shadow-[0_12px_40px_rgba(22,31,77,0.22)] sm:absolute sm:inset-x-auto sm:top-12 sm:right-0 sm:w-96">
          <div className="sticky top-0 flex items-center justify-between border-b border-wash-200 bg-white px-4 py-3">
            <p className="type-heading text-lg">{t('bell.title')}</p>
            {unread > 0 && (
              <button
                type="button"
                className="text-sm font-semibold text-neel-600 hover:underline"
                onClick={async () => {
                  await api.markAllNotificationsRead();
                  load();
                }}
              >
                {t('bell.markAll')}
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <p className="px-4 py-6 text-[15px] text-ink-500">{t('bell.empty')}</p>
          ) : (
            <ul>
              {items.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => openItem(n)}
                    className={cx('flex w-full gap-3 border-b border-wash-100 px-4 py-3 text-left hover:bg-wash-50', !n.readAt && 'bg-neel-50/60')}
                  >
                    <span className={cx('mt-2 h-2 w-2 shrink-0 rotate-45', n.readAt ? 'bg-transparent' : 'bg-manjistha-600')} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold leading-snug">{n.title}</span>
                      {n.body && <span className="mt-0.5 block text-sm text-ink-500">{n.body}</span>}
                    </span>
                    <span className="shrink-0 text-xs text-ink-500">{timeAgo(n.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** Item 9: language switch, remembered on this device. */
export function LanguagePicker({ onDark = true }: { onDark?: boolean }) {
  const { lang, setLang, t } = useI18n();
  return (
    <label className={cx('flex items-center gap-1.5', onDark ? 'text-white' : 'text-ink-700')}>
      <Languages className="h-4 w-4 shrink-0" aria-hidden />
      <span className="sr-only">{t('nav.language')}</span>
      <select
        aria-label={t('nav.language')}
        value={lang}
        onChange={(e) => setLang(e.target.value as typeof lang)}
        className={cx(
          'type-compact h-9 rounded-[var(--radius-control)] border px-2 text-[15px] focus:outline-none',
          onDark ? 'border-white/25 bg-neel-700 text-white' : 'border-wash-300 bg-white text-ink-900',
        )}
      >
        {LANGS.map((l) => (
          <option key={l.id} value={l.id}>
            {l.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Item 10: anyone signed in can flag something for the admin team. */
export function ReportButton({ targetType, targetId, compact }: { targetType: ReportTargetType; targetId: string; compact?: boolean }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [state, setState] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  if (state?.tone === 'success') return <p className="text-sm text-neem-700">{state.text}</p>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={cx('inline-flex items-center gap-1.5 text-sm text-ink-500 hover:text-manjistha-700', compact && 'text-xs')}>
        <Flag className="h-3.5 w-3.5" aria-hidden />
        {t('action.report')}
      </button>
    );
  }
  return (
    <form
      className="mt-2 space-y-2 rounded-[var(--radius-control)] bg-wash-50 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const r = await api.report(targetType, targetId, reason);
          setState({ tone: 'success', text: r.message || t('report.sent') });
        } catch (err) {
          setState({ tone: 'error', text: err instanceof Error ? err.message : 'Could not send.' });
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block text-sm font-semibold" htmlFor={`report-${targetId}`}>
        {t('report.hint')}
      </label>
      <textarea id={`report-${targetId}`} rows={2} required minLength={5} maxLength={300} className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
      {state?.tone === 'error' && <Notice tone="error">{state.text}</Notice>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="danger" loading={busy}>
          {t('action.send')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          <X className="h-4 w-4" aria-hidden />
          {t('action.cancel')}
        </Button>
      </div>
    </form>
  );
}
