import { useMemo } from 'react';
import type { Need, NeedItem, Organisation } from '../../shared/types';
import { useT } from '../i18n';
import { ButtonLink, SetuBar, cx } from './ui';

const WARM = /blanket|sweater|jacket|woollen|wool|fleece|shawl|warm|winter|quilt|razai|monkey cap/i;

/** Items that keep children warm: every blanket, plus clothes that read as winter wear. */
export function winterItems(items: NeedItem[], needs: Need[]) {
  const open = new Set(needs.filter((n) => n.status === 'open').map((n) => n.id));
  return items.filter((i) => open.has(i.needId) && (i.category === 'blankets' || (i.category === 'clothes' && WARM.test(i.title))));
}

/** Days until Makar Sankranti (14 January), the festival that closes Hyderabad's cold season. */
export function daysToSankranti(now = new Date()) {
  const year = now.getMonth() === 0 && now.getDate() > 14 ? now.getFullYear() + 1 : now.getMonth() === 0 ? now.getFullYear() : now.getFullYear() + 1;
  const target = new Date(year, 0, 14);
  return Math.max(0, Math.ceil((target.getTime() - now.getTime()) / 86_400_000));
}

/** A stepped ikat diamond flown as a Sankranti kite, with its string and tail. */
function IkatKite({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 170" className={className} aria-hidden shapeRendering="crispEdges">
      <path d="M60 118 C 52 140, 70 150, 58 170" fill="none" stroke="rgba(255,255,255,.45)" strokeWidth="1.5" shapeRendering="auto" />
      <g fill="#E3A92B">
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((row) => {
          const half = row < 6 ? row + 1 : 12 - row;
          return <rect key={row} x={60 - half * 8} y={20 + row * 8} width={half * 16} height={8} />;
        })}
      </g>
      <g fill="#B23A2E">
        {[0, 1, 2, 3, 4, 5].map((row) => {
          const half = row < 3 ? row + 1 : 6 - row;
          return <rect key={row} x={60 - half * 6} y={44 + row * 8} width={half * 12} height={8} />;
        })}
      </g>
      <rect x="56" y="64" width="8" height="8" fill="#24337A" />
      <g fill="#E3A92B">
        <rect x="52" y="126" width="6" height="6" />
        <rect x="62" y="140" width="6" height="6" />
      </g>
    </svg>
  );
}

/**
 * The season's one loud moment: how many blankets and sweaters homes still need before Sankranti,
 * drawn from live needs. Renders nothing when no home is asking for winter things.
 */
export function WinterDrive({
  needs,
  items,
  orgs,
  className,
  giveHref = '/needs?category=blankets',
}: {
  needs: Need[];
  items: NeedItem[];
  orgs: Organisation[];
  className?: string;
  giveHref?: string;
}) {
  const t = useT();
  const warm = useMemo(() => winterItems(items, needs), [items, needs]);
  if (warm.length === 0) return null;

  const total = warm.reduce(
    (acc, i) => ({
      quantityWanted: acc.quantityWanted + i.quantityWanted,
      quantityPledged: acc.quantityPledged + i.quantityPledged,
      quantityReceived: acc.quantityReceived + i.quantityReceived,
    }),
    { quantityWanted: 0, quantityPledged: 0, quantityReceived: 0 },
  );
  const still = Math.max(0, total.quantityWanted - Math.max(total.quantityPledged, total.quantityReceived));
  const homeIds = new Set(needs.filter((n) => warm.some((i) => i.needId === n.id)).map((n) => n.orgId));
  const homes = orgs.filter((o) => homeIds.has(o.id)).map((o) => o.name);
  const days = daysToSankranti();

  return (
    <section className={cx('relative overflow-hidden bg-neel-800 text-white', className)} aria-labelledby="winter-drive-title">
      <div className="mx-auto grid grid-cols-1 max-w-[1200px] items-center gap-8 px-4 py-12 sm:px-6 lg:grid-cols-[minmax(0,1fr)_12rem] lg:px-8 lg:py-16">
        <div className="max-w-2xl">
          <h2 id="winter-drive-title" className="type-display text-[2rem] !text-white leading-[1.05] sm:text-[2.6rem]">
            {t('winter.title')}
          </h2>
          <p className="mt-4 text-[18px] text-white/85 sm:text-[20px]">
            {still > 0 ? t('winter.still', { n: still, homes: homes.length, days }) : t('winter.covered')}
          </p>
          <div className="mt-6 max-w-xl">
            <SetuBar item={total} size="lg" onDark />
          </div>
          {homes.length > 0 && <p className="mt-4 text-[15px] text-white/70">{t('winter.homes', { names: homes.join(', ') })}</p>}
          <div className="mt-7 flex flex-wrap gap-3">
            <ButtonLink to={giveHref} variant="onDark" size="lg">
              {t('winter.cta')}
            </ButtonLink>
          </div>
        </div>
        <IkatKite className="mx-auto hidden h-56 w-auto -rotate-12 lg:block" />
      </div>
    </section>
  );
}
