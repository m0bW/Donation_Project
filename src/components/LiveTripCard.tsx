import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Navigation, Radio, ShieldCheck, WifiOff } from 'lucide-react';
import { FLAG_LABELS, formatKm } from '../../shared/geo';
import type { RequestDetailView, TripPhase, TripView } from '../../shared/types';
import { nativeLocation } from '../lib/nativeLocation';
import type { SharingStatus } from '../lib/useTripSharing';
import type { MessageKey } from '../i18n/en';
import { useT } from '../i18n';
import { LiveMap } from './LiveMap';
import { Badge, Button, Notice, Panel, cx } from './ui';

const STEPS: TripPhase[] = ['to_pickup', 'at_pickup', 'to_home', 'arriving', 'delivered'];

function ago(iso: string | undefined, now: number): { text: string; minutes: number } {
  if (!iso) return { text: '', minutes: 0 };
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  const minutes = Math.floor(s / 60);
  if (s < 10) return { text: 'just now', minutes };
  if (s < 60) return { text: `${s} s ago`, minutes };
  if (minutes < 60) return { text: `${minutes} min ago`, minutes };
  return { text: new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }), minutes };
}

/** Google Maps directions open the phone's map app; no key needed and nothing is sent to us. */
function directionsUrl(target: { lat: number; lng: number }) {
  return `https://www.google.com/maps/dir/?api=1&destination=${target.lat.toFixed(6)},${target.lng.toFixed(6)}&travelmode=two-wheeler`;
}

export interface TripSharingState {
  status: SharingStatus;
  lastSentAt: string | null;
  queued: number;
  hidden: boolean;
  start: () => Promise<void>;
}

export function LiveTripCard({
  request,
  trip,
  sharing,
  demo,
  onSimulate,
}: {
  request: RequestDetailView;
  trip: TripView;
  sharing?: TripSharingState;
  demo?: boolean;
  onSimulate?: () => Promise<void>;
}) {
  const t = useT();
  const [now, setNow] = useState(Date.now());
  const [simulating, setSimulating] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  const active = trip.phase !== 'delivered' && trip.phase !== 'ended';
  const role = request.viewerRole;
  const isVolunteer = role === 'volunteer';
  const seen = ago(trip.lastSeenAt, now);
  const stale = active && trip.lastSeenAt !== undefined && seen.minutes >= 5;
  const stepIndex = STEPS.indexOf(trip.phase);
  const beforePickup = trip.phase === 'to_pickup' || trip.phase === 'at_pickup';
  const target = beforePickup ? trip.pickupTarget : trip.dropTarget;
  const openFlags = (trip.flags ?? []).filter((f) => !f.resolvedAt);

  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          {t('trip.title')}
          {active && <Badge tone={stale ? 'manjistha' : 'neem'}>{t(`trip.phase.${trip.phase}` as MessageKey)}</Badge>}
        </span>
      }
    >
      <div className="space-y-5">
        {/* Phase stepper */}
        <ol className="grid grid-cols-5 gap-1.5" aria-label="Delivery progress">
          {STEPS.map((step, i) => {
            const done = trip.phase === 'delivered' || i < stepIndex;
            const current = i === stepIndex && active;
            return (
              <li key={step} className="min-w-0">
                <span
                  className={cx(
                    'block h-1.5 rounded-full',
                    done ? 'bg-neem-600' : current ? 'bg-haldi-500 motion-safe:animate-pulse' : 'bg-wash-200',
                  )}
                  aria-hidden
                />
                <span className={cx('mt-1.5 block truncate text-[11px] sm:text-xs', current ? 'font-semibold text-ink-900' : 'text-ink-500')}>
                  {t(`trip.phase.${step}` as MessageKey)}
                </span>
              </li>
            );
          })}
        </ol>

        {/* ETA and freshness */}
        {active && (
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              {trip.phase === 'at_pickup' ? (
                <p className="type-display text-3xl text-ink-900">{t('trip.phase.at_pickup')}</p>
              ) : trip.etaMinutes !== undefined ? (
                <p className="type-display text-3xl text-ink-900">{t('trip.eta', { min: trip.etaMinutes })}</p>
              ) : (
                <p className="text-[15px] text-ink-500">Waiting for the first location…</p>
              )}
              <p className={cx('mt-1 flex items-center gap-1.5 text-sm', stale ? 'font-semibold text-manjistha-700' : 'text-ink-500')}>
                {stale ? <WifiOff className="h-4 w-4" aria-hidden /> : <Radio className="h-4 w-4 text-neem-600" aria-hidden />}
                {stale ? t('trip.stale', { min: seen.minutes }) : trip.lastSeenAt ? t('trip.updated', { ago: seen.text }) : ''}
                {trip.distanceTravelledKm > 0 && <span className="text-ink-500">· {t('trip.travelled', { km: formatKm(trip.distanceTravelledKm * 1000) })}</span>}
              </p>
            </div>
            {isVolunteer && target && (
              <a href={directionsUrl(target)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-[var(--radius-control)] bg-neel-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-neel-700">
                <Navigation className="h-4 w-4" aria-hidden />
                {t('trip.navigate')}
              </a>
            )}
          </div>
        )}

        {/* Map: live position for those allowed, otherwise the stops only */}
        {active && (trip.canSeePosition || isVolunteer || trip.pickupTarget || trip.dropTarget) && (
          <LiveMap
            pickup={beforePickup || role !== 'organisation' ? trip.pickupTarget : undefined}
            drop={trip.dropTarget}
            position={trip.position}
            label={`Live map: ${t(`trip.phase.${trip.phase}` as MessageKey)}`}
          />
        )}
        {active && !trip.canSeePosition && role === 'donor' && <p className="text-sm text-ink-500">{t('trip.hidden.donor')}</p>}
        {active && !trip.canSeePosition && role === 'organisation' && <p className="text-sm text-ink-500">{t('trip.hidden.home')}</p>}

        {/* The volunteer's own sharing status */}
        {isVolunteer && active && sharing && <SharingStatusLine sharing={sharing} />}

        {isVolunteer && active && demo && onSimulate && (
          <Button
            variant="secondary"
            size="sm"
            loading={simulating}
            onClick={async () => {
              setSimulating(true);
              try {
                await onSimulate();
              } finally {
                setSimulating(false);
              }
            }}
          >
            {t('trip.demo')}
          </Button>
        )}

        {/* Handoff evidence */}
        {(trip.pickup?.photoUrl || trip.delivery?.photoUrl) && (
          <div>
            <p className="type-compact mb-2 text-sm text-ink-500">{t('trip.handoffs')}</p>
            <div className="grid grid-cols-2 gap-3">
              {(['pickup', 'delivery'] as const).map((stage) => {
                const h = trip[stage];
                if (!h?.photoUrl) return null;
                return (
                  <figure key={stage} className="overflow-hidden rounded-[var(--radius-control)] border border-wash-200 bg-white">
                    <img src={h.photoUrl} alt={`Item at ${stage}`} className="aspect-[4/3] w-full object-cover" loading="lazy" />
                    <figcaption className="space-y-0.5 p-2 text-xs text-ink-500">
                      <span className="block font-semibold text-ink-900">{stage === 'pickup' ? 'At pickup' : 'At the home'}</span>
                      {h.photoAt && <span className="block">{new Date(h.photoAt).toLocaleString('en-IN', { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' })}</span>}
                      {h.verified === true && (
                        <span className="flex items-center gap-1 text-neem-700">
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> {t('trip.verifiedHere')}
                        </span>
                      )}
                      {h.verified === false && h.distanceM !== undefined && (
                        <span className="flex items-center gap-1 text-manjistha-700">
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> {t('trip.farAway', { km: formatKm(h.distanceM) })}
                        </span>
                      )}
                    </figcaption>
                  </figure>
                );
              })}
            </div>
          </div>
        )}

        {/* Warnings: volunteer, home and admins */}
        {openFlags.length > 0 && (
          <div>
            <p className="type-compact mb-2 text-sm text-ink-500">{t('trip.flags')}</p>
            <ul className="space-y-2">
              {openFlags.map((f) => (
                <li key={f.id} className="flex gap-2 rounded-[var(--radius-control)] bg-manjistha-50 p-3 text-sm">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-manjistha-700" aria-hidden />
                  <span>
                    <span className="font-semibold text-ink-900">{FLAG_LABELS[f.kind]}.</span> {f.detail}
                    {f.recoveredAt && <span className="text-ink-500"> Location came back; an admin will check.</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {trip.phase === 'delivered' && (
          <p className="flex items-center gap-1.5 text-sm text-neem-700">
            <Check className="h-4 w-4" aria-hidden />
            Location sharing stopped at delivery. {trip.distanceTravelledKm > 0 && `${formatKm(trip.distanceTravelledKm * 1000)} travelled.`}
          </p>
        )}
      </div>
    </Panel>
  );
}

function SharingStatusLine({ sharing }: { sharing: TripSharingState }) {
  const t = useT();
  if (sharing.status === 'denied') return <Notice tone="error">{t('trip.share.denied')} <Button size="sm" variant="secondary" className="ml-2" onClick={() => void sharing.start()}>{t('trip.share.start')}</Button></Notice>;
  if (sharing.status === 'unsupported') return <Notice tone="error">{t('trip.share.unsupported')}</Notice>;
  if (sharing.hidden) return <Notice tone="warning">{t('trip.share.hidden')}</Notice>;
  if (sharing.status === 'sharing' || sharing.status === 'starting') {
    return (
      <div className="rounded-[var(--radius-control)] bg-neem-50 p-3 text-sm text-neem-700">
        <p className="flex items-center gap-2 font-semibold">
          <span className="relative flex h-2.5 w-2.5" aria-hidden>
            <span className="absolute inline-flex h-full w-full rounded-full bg-neem-500 opacity-60 motion-safe:animate-ping" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-neem-600" />
          </span>
          {t('trip.share.on')}
        </p>
        {!nativeLocation() && <p className="mt-1 text-ink-700">{t('trip.share.keepOpen')}</p>}
        {sharing.queued > 1 && <p className="mt-1 text-ink-500">{t('trip.share.queued', { n: sharing.queued })}</p>}
      </div>
    );
  }
  return (
    <Button variant="primary" onClick={() => void sharing.start()}>
      <Radio className="h-4 w-4" aria-hidden />
      {t('trip.share.start')}
    </Button>
  );
}
