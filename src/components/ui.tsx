import type { ButtonHTMLAttributes, ComponentType, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BedDouble,
  BookOpen,
  CheckCircle2,
  Info,
  Loader2,
  PencilRuler,
  Puzzle,
  Shirt,
  UtensilsCrossed,
  XCircle,
  type LucideProps,
} from 'lucide-react';
import type { AllowedCategory } from '../../shared/constants';
import type { NeedItem } from '../../shared/types';
import { useT } from '../i18n';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

// --- Buttons ------------------------------------------------------------------------

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'approve' | 'onDark';
type ButtonSize = 'sm' | 'md' | 'lg';

const BUTTON_BASE =
  'inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap';
const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-neel-600 text-white hover:bg-neel-700 active:bg-neel-800',
  secondary: 'border border-wash-300 bg-white text-ink-900 hover:border-neel-300',
  ghost: 'text-neel-600 hover:bg-neel-50',
  danger: 'border border-manjistha-100 bg-white text-manjistha-700 hover:bg-manjistha-50',
  approve: 'bg-neem-600 text-white hover:bg-neem-700',
  onDark: 'bg-haldi-500 text-ink-950 hover:bg-haldi-400',
};
const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-9 px-3 text-sm',
  md: 'h-11 px-4 text-[15px]',
  lg: 'h-13 px-6 text-base',
};

export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', extra?: string) {
  return cx(BUTTON_BASE, BUTTON_VARIANTS[variant], BUTTON_SIZES[size], extra);
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize; loading?: boolean }) {
  return (
    <button type="button" {...props} disabled={props.disabled || loading} className={buttonClass(variant, size, className)}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function ButtonLink({
  to,
  variant = 'primary',
  size = 'md',
  className,
  children,
}: {
  to: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link to={to} className={buttonClass(variant, size, className)}>
      {children}
    </Link>
  );
}

export function TextLink({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return (
    <Link
      to={to}
      className={cx('font-semibold text-neel-600 underline decoration-neel-300 decoration-2 underline-offset-4 hover:decoration-neel-600', className)}
    >
      {children}
    </Link>
  );
}

// --- Structure ----------------------------------------------------------------------

/**
 * A white surface, used for forms and things you act on.
 * tone="quiet" drops the box: just a rule above and the heading, for supporting content.
 */
export function Panel({
  title,
  description,
  actions,
  children,
  className,
  tone = 'white',
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  tone?: 'white' | 'quiet';
}) {
  return (
    <section
      className={cx(
        tone === 'white' ? 'rounded-[var(--radius-card)] bg-white p-5 sm:p-7' : 'border-t-2 border-ink-900 pt-5',
        className,
      )}
    >
      {(title || actions) && (
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title && <h2 className="type-heading text-xl sm:text-[1.375rem]">{title}</h2>}
            {description && <p className="mt-1 text-[15px] text-ink-500">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** A content section on the page background: a rule, a heading, then the content. */
export function Section({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('border-t border-wash-300 pt-6', className)}>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="type-heading text-[1.375rem] sm:text-2xl">{title}</h2>
          {description && <p className="mt-1 text-[15px] text-ink-500">{description}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <header className="mb-8 flex flex-col gap-5 sm:mb-10 lg:flex-row lg:items-end lg:justify-between">
      <div className="max-w-3xl">
        {eyebrow && <div className="mb-3">{eyebrow}</div>}
        <h1 className="type-display text-[2.375rem] sm:text-5xl lg:text-[3.5rem]">{title}</h1>
        {description && <p className="mt-3 max-w-2xl text-[17px] text-ink-700">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

// --- Tags & notices -------------------------------------------------------------------

type Tone = 'neutral' | 'neel' | 'haldi' | 'neem' | 'manjistha';
const TAG_MARK: Record<Tone, string> = {
  neutral: 'bg-ink-300',
  neel: 'bg-neel-500',
  haldi: 'bg-haldi-500',
  neem: 'bg-neem-600',
  manjistha: 'bg-manjistha-600',
};
const TAG_TEXT: Record<Tone, string> = {
  neutral: 'text-ink-500',
  neel: 'text-neel-600',
  haldi: 'text-haldi-800',
  neem: 'text-neem-700',
  manjistha: 'text-manjistha-700',
};

/** Status text with a small woven diamond, instead of a pill. */
export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cx('type-compact inline-flex items-center gap-1.5 text-[13px] leading-none', TAG_TEXT[tone], className)}>
      <span className={cx('h-[7px] w-[7px] shrink-0 rotate-45', TAG_MARK[tone])} aria-hidden />
      {children}
    </span>
  );
}

type NoticeTone = 'info' | 'success' | 'warning' | 'error';
const NOTICE: Record<NoticeTone, { cls: string; Icon: ComponentType<LucideProps> }> = {
  info: { cls: 'border-neel-500 bg-neel-50 text-neel-800', Icon: Info },
  success: { cls: 'border-neem-600 bg-neem-50 text-neem-700', Icon: CheckCircle2 },
  warning: { cls: 'border-haldi-500 bg-haldi-50 text-haldi-800', Icon: AlertTriangle },
  error: { cls: 'border-manjistha-600 bg-manjistha-50 text-manjistha-700', Icon: XCircle },
};

export function Notice({ tone = 'info', title, children, className }: { tone?: NoticeTone; title?: ReactNode; children?: ReactNode; className?: string }) {
  const { cls, Icon } = NOTICE[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('flex gap-3 rounded-r-[var(--radius-control)] border-l-[3px] px-4 py-3 text-[15px]', cls, className)}>
      <Icon className="mt-0.5 h-[18px] w-[18px] shrink-0" aria-hidden />
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={title ? 'mt-0.5' : ''}>{children}</div>}
      </div>
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-[var(--radius-card)] bg-wash-50 px-5 py-7">
      <p className="type-heading text-lg">{title}</p>
      {children && <p className="mt-1 max-w-md text-[15px] text-ink-500">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <p className="flex items-center gap-2 text-[15px] text-ink-500" role="status">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      {label}
    </p>
  );
}

// --- Forms ------------------------------------------------------------------------------

export const inputClass =
  'block h-11 w-full rounded-[var(--radius-control)] border border-wash-300 bg-white px-3 text-base text-ink-900 placeholder:text-ink-300 transition-colors hover:border-neel-300 focus:border-neel-600 focus:outline-none focus:ring-3 focus:ring-neel-100 disabled:bg-wash-100 disabled:text-ink-500 [&:is(textarea)]:h-auto [&:is(textarea)]:py-2.5';

export function Field({
  label,
  hint,
  htmlFor,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="type-compact mb-1.5 block text-[15px] text-ink-800">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1.5 text-sm text-ink-500">{hint}</p>}
    </div>
  );
}

export function CheckRow({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label
      className={cx(
        'flex cursor-pointer items-start gap-3 rounded-[var(--radius-control)] border p-3.5 text-[15px] text-ink-800 transition-colors',
        checked ? 'border-neel-600 bg-neel-50' : 'border-wash-300 bg-white hover:border-neel-300',
      )}
    >
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-neel-600" />
      <span>{children}</span>
    </label>
  );
}

export function ToggleChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        'type-compact h-9 shrink-0 rounded-[var(--radius-control)] border px-3.5 text-[15px] transition-colors',
        active ? 'border-neel-600 bg-neel-600 text-white' : 'border-wash-300 bg-white text-ink-700 hover:border-neel-300',
      )}
    >
      {children}
    </button>
  );
}

// --- Domain visuals -------------------------------------------------------------------

export const CATEGORY_ICONS: Record<AllowedCategory, ComponentType<LucideProps>> = {
  clothes: Shirt,
  books: BookOpen,
  toys: Puzzle,
  stationery: PencilRuler,
  blankets: BedDouble,
  utensils: UtensilsCrossed,
};

export function CategoryGlyph({ category, className }: { category: AllowedCategory; className?: string }) {
  const Icon = CATEGORY_ICONS[category];
  return <Icon className={className} aria-hidden strokeWidth={1.75} />;
}

/**
 * The Setu bar: one need item's journey across the bridge.
 * received (neem) | pledged, not yet received (haldi) | still needed (open track).
 * The filled part draws in once on load (the product's only ambient motion).
 */
export function SetuBar({
  item,
  compact,
  size = 'md',
  onDark,
}: {
  item: Pick<NeedItem, 'quantityWanted' | 'quantityPledged' | 'quantityReceived'>;
  compact?: boolean;
  size?: 'md' | 'lg';
  /** On an indigo band: lighter track and legend. */
  onDark?: boolean;
}) {
  const wanted = Math.max(1, item.quantityWanted);
  const received = Math.min(item.quantityReceived, wanted);
  const pledgedOnly = Math.min(Math.max(item.quantityPledged - item.quantityReceived, 0), wanted - received);
  const open = Math.max(wanted - received - pledgedOnly, 0);
  const filled = received + pledgedOnly;
  const t = useT();
  const label = `${t('bar.received', { n: received })}, ${t('bar.promised', { n: pledgedOnly })}, ${t('bar.still', { n: open, total: item.quantityWanted })}`;

  return (
    <div>
      <div
        role="img"
        aria-label={label}
        className={cx('w-full overflow-hidden rounded-[3px]', onDark ? 'bg-white/15' : 'bg-wash-200', compact ? 'h-1.5' : size === 'lg' ? 'h-4' : 'h-2.5')}
      >
        <div className="animate-setu-draw flex h-full origin-left" style={{ width: `${(filled / wanted) * 100}%` }}>
          <span className="h-full bg-neem-600" style={{ width: filled ? `${(received / filled) * 100}%` : 0 }} />
          <span className="h-full flex-1 bg-haldi-500" />
        </div>
      </div>
      {!compact && (
        <p className={cx('type-compact mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium', onDark ? 'text-white/80' : 'text-ink-500')}>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[1px] bg-neem-600" aria-hidden />
            <span>{t('bar.received', { n: received })}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[1px] bg-haldi-500" aria-hidden />
            <span>{t('bar.promised', { n: pledgedOnly })}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className={cx('h-2 w-2 rounded-[1px]', onDark ? 'bg-white/30' : 'bg-wash-300')} aria-hidden />
            <span>{t('bar.still', { n: open, total: item.quantityWanted })}</span>
          </span>
        </p>
      )}
    </div>
  );
}

export function UrgencyBadge({ urgency }: { urgency: 'low' | 'medium' | 'high' }) {
  const t = useT();
  if (urgency === 'high') return <Badge tone="manjistha">{t('urgency.high')}</Badge>;
  if (urgency === 'medium') return <Badge tone="haldi">{t('urgency.medium')}</Badge>;
  return <Badge>{t('urgency.low')}</Badge>;
}
