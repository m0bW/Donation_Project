import { Link } from 'react-router-dom';
import { MapPin, ShieldCheck } from 'lucide-react';
import { useT } from '../i18n';
import { useAuth } from '../lib/auth';
import { ReportButton } from './chrome';
import { CONDITION_LABELS, VOLUNTEER_TIME_SLOTS, type AllowedCategory } from '../../shared/constants';
import type { Need, NeedItem, PublicListing } from '../../shared/types';
import { Badge, CategoryGlyph, SetuBar, UrgencyBadge, buttonClass, cx } from './ui';

/** Category tiles for listings without a photo: quiet tints from the palette. */
const CATEGORY_TILE: Record<AllowedCategory, string> = {
  clothes: 'bg-neel-50 text-neel-600',
  books: 'bg-haldi-50 text-haldi-800',
  toys: 'bg-manjistha-50 text-manjistha-700',
  stationery: 'bg-neem-50 text-neem-700',
  blankets: 'bg-ink-100 text-ink-800',
  utensils: 'bg-wash-200 text-ink-700',
};

export function slotLabel(id?: string) {
  return VOLUNTEER_TIME_SLOTS.find((s) => s.id === id)?.label ?? id;
}

const STATUS: Record<PublicListing['status'], { tone: 'neem' | 'haldi' | 'neel' | 'manjistha' | 'neutral'; label: string }> = {
  available: { tone: 'neem', label: 'Available' },
  reserved: { tone: 'haldi', label: 'Reserved' },
  donated: { tone: 'neel', label: 'Donated' },
  removed: { tone: 'manjistha', label: 'Removed' },
  draft: { tone: 'neutral', label: 'Draft' },
};

export function ListingCard({ listing, showStatus, row }: { listing: PublicListing; showStatus?: boolean; row?: boolean }) {
  const t = useT();
  const photo = listing.photoUrls?.[0];
  return (
    <article
      className={cx(
        'flex overflow-hidden rounded-[var(--radius-card)] bg-white',
        row ? 'items-center gap-4 p-3' : 'flex-row sm:flex-col',
      )}
    >
      <div
        className={cx(
          'flex shrink-0 items-center justify-center overflow-hidden',
          row ? 'h-16 w-16 rounded-[var(--radius-control)]' : 'w-28 sm:aspect-[4/3] sm:w-full',
          !photo && CATEGORY_TILE[listing.category],
        )}
      >
        {photo ? (
          <img src={photo} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <CategoryGlyph category={listing.category} className={row ? 'h-7 w-7' : 'h-9 w-9 sm:h-14 sm:w-14'} />
        )}
      </div>
      <div className={cx('flex min-w-0 flex-1 flex-col', row ? 'gap-1' : 'gap-2 p-4 sm:p-5')}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="type-compact text-[13px] text-ink-500">{t(`cat.${listing.category}`)}</span>
          {showStatus && <Badge tone={STATUS[listing.status].tone}>{STATUS[listing.status].label}</Badge>}
          {listing.aiAssisted && <Badge tone="haldi">AI drafted</Badge>}
        </div>
        <h3 className={cx('type-heading leading-snug', row ? 'truncate text-base' : 'line-clamp-2 text-lg')}>{listing.title}</h3>
        {!row && <p className="line-clamp-2 text-[15px] text-ink-500">{listing.description}</p>}
        <p className={cx('type-compact flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-ink-500', !row && 'mt-auto pt-1')}>
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-3.5 w-3.5" aria-hidden />
            {listing.area}
          </span>
          <span>
            {listing.quantity} {listing.quantity === 1 ? 'item' : 'items'}
          </span>
          <span>{CONDITION_LABELS[listing.condition]}</span>
        </p>
      </div>
    </article>
  );
}

export function NeedCard({
  need,
  items,
  orgName,
  orgArea,
  verifiedAt,
}: {
  need: Need;
  items: NeedItem[];
  orgName?: string;
  orgArea?: string;
  /** When Cape of Care finished checking the home's registration, certificate and phone. */
  verifiedAt?: string;
}) {
  const t = useT();
  const { user } = useAuth();
  // Homes don't give to themselves; everyone else (signed in or not) sees the button.
  const canGive = !user || user.roles.includes('donor') || !user.roles.includes('organisation');
  const giveHref = (itemId: string) => {
    const target = `/donor/new?offer=${itemId}`;
    return user ? target : `/auth?mode=signup&role=donor&next=${encodeURIComponent(target)}`;
  };
  return (
    <article className="rounded-[var(--radius-card)] bg-white p-5 sm:p-6">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <UrgencyBadge urgency={need.urgency} />
        {need.aiAssisted && <Badge tone="haldi">Kit drafted with AI</Badge>}
      </div>
      <h3 className="type-heading text-xl leading-snug">{need.title}</h3>
      {orgName && (
        <p className="mt-1 text-[15px] text-ink-500">
          <span className="font-semibold text-neel-600">{orgName}</span>
          {orgArea && <>, {orgArea}</>}
          {verifiedAt && (
            <span
              className="ml-2 inline-flex translate-y-[2px] items-center gap-1 text-sm font-semibold text-neem-700"
              title={t('trust.verifiedHomeDetail', { date: new Date(verifiedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) })}
            >
              <ShieldCheck className="h-4 w-4" aria-hidden />
              {t('trust.verifiedHome')}
            </span>
          )}
        </p>
      )}
      <ul className="mt-5 space-y-5">
        {items.map((item) => (
          <li key={item.id}>
            <p className="mb-2 flex items-center gap-2 text-[15px] font-medium text-ink-800">
              <CategoryGlyph category={item.category} className="h-[18px] w-[18px] shrink-0 text-ink-500" />
              {item.title}
            </p>
            <SetuBar item={item} />
            {canGive && need.status === 'open' && item.quantityWanted > Math.max(item.quantityPledged, item.quantityReceived) && (
              <Link to={giveHref(item.id)} className={buttonClass('secondary', 'sm', 'mt-3')}>
                {t('give.thisButton')}
              </Link>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-4">
        <ReportButton targetType="need" targetId={need.id} compact />
      </div>
    </article>
  );
}
