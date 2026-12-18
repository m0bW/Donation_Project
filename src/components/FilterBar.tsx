import { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { ALLOWED_CATEGORIES, HYDERABAD_AREA_NAMES } from '../../shared/constants';
import type { MessageKey } from '../i18n/en';
import { useT } from '../i18n';
import type { SearchParams } from '../lib/api';
import { cx, inputClass } from './ui';

/**
 * Item 8: words, category, area (and urgency for needs). Typing waits 300 ms before searching,
 * so the list doesn't flicker on every keystroke.
 */
export function FilterBar({
  value,
  onChange,
  placeholder,
  withUrgency,
}: {
  value: SearchParams;
  onChange: (v: SearchParams) => void;
  placeholder: MessageKey;
  withUrgency?: boolean;
}) {
  const t = useT();
  const [q, setQ] = useState(value.q ?? '');

  useEffect(() => {
    const timer = setTimeout(() => {
      if ((value.q ?? '') !== q) onChange({ ...value, q: q || undefined });
    }, 300);
    return () => clearTimeout(timer);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = Boolean(value.q || value.category || value.area || value.urgency);
  const select = 'h-11 rounded-[var(--radius-control)] border border-wash-300 bg-white px-3 text-[15px] text-ink-900 focus:border-neel-600 focus:outline-none';

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center" role="search">
      <label className="relative min-w-0 flex-1 sm:min-w-[14rem]">
        <span className="sr-only">{t(placeholder)}</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-500" aria-hidden />
        <input type="search" className={cx(inputClass, 'pl-9')} placeholder={t(placeholder)} value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <select aria-label={t('filter.allCategories')} className={select} value={value.category ?? ''} onChange={(e) => onChange({ ...value, category: e.target.value || undefined })}>
          <option value="">{t('filter.allCategories')}</option>
          {ALLOWED_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t(`cat.${c}`)}
            </option>
          ))}
        </select>
        <select aria-label={t('filter.allAreas')} className={select} value={value.area ?? ''} onChange={(e) => onChange({ ...value, area: e.target.value || undefined })}>
          <option value="">{t('filter.allAreas')}</option>
          {HYDERABAD_AREA_NAMES.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
        {withUrgency && (
          <select aria-label={t('filter.anyUrgency')} className={select} value={value.urgency ?? ''} onChange={(e) => onChange({ ...value, urgency: e.target.value || undefined })}>
            <option value="">{t('filter.anyUrgency')}</option>
            <option value="high">{t('urgency.high')}</option>
            <option value="medium">{t('urgency.medium')}</option>
            <option value="low">{t('urgency.low')}</option>
          </select>
        )}
        {active && (
          <button
            type="button"
            onClick={() => {
              setQ('');
              onChange({});
            }}
            className="inline-flex h-11 items-center gap-1 px-2 text-[15px] font-semibold text-neel-600"
          >
            <X className="h-4 w-4" aria-hidden />
            {t('filter.clear')}
          </button>
        )}
      </div>
    </div>
  );
}
