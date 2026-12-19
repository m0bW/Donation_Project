import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, MapPin, Truck, UserCheck } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import type { CustodyCodesResponse, Message, RequestDetailView, TripView } from '../../shared/types';
import { CustodyTimeline } from '../components/CustodyTimeline';
import { LiveTripCard } from '../components/LiveTripCard';
import { useTripSharing } from '../lib/useTripSharing';
import { RequestChat } from '../components/RequestChat';
import { Badge, Button, EmptyState, Notice, PageHeader, Panel, SetuBar, Spinner, inputClass } from '../components/ui';
import { ReportButton } from '../components/chrome';
import { api, transport, watchTrip } from '../lib/api';
import { useT } from '../i18n';
import { useAuth } from '../lib/auth';
import { slotLabel } from '../components/cards';
import { DemoSides } from '../components/Demo';

const BACK_TO = { donor: '/donor', volunteer: '/volunteer', organisation: '/org' } as const;
const BACK_LABEL = { donor: 'Donate', volunteer: 'Volunteer', organisation: 'your organisation' } as const;

const STATUS_BADGE: Record<RequestDetailView['status'], { label: string; tone: 'neel' | 'haldi' | 'neem' | 'manjistha' }> = {
  pending: { label: 'Waiting', tone: 'neel' },
  accepted: { label: 'Volunteer assigned', tone: 'haldi' },
  picked_up: { label: 'Picked up', tone: 'haldi' },
  delivered: { label: 'Delivered', tone: 'neem' },
  cancelled: { label: 'Cancelled', tone: 'manjistha' },
};

export function RequestDetailPage() {
  const t = useT();
  const { id } = useParams<{ id: string }>();
  const { user, refreshMe } = useAuth();
  const [request, setRequest] = useState<RequestDetailView | null>(null);
  const [codes, setCodes] = useState<CustodyCodesResponse | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [demo, setDemo] = useState(false);

  const setTrip = useCallback((trip: TripView) => setRequest((prev) => (prev ? { ...prev, trip } : prev)), []);

  // The volunteer shares location from claim to delivery, only on this screen (or in the native app).
  const sharingActive =
    !!request && request.viewerRole === 'volunteer' && (request.status === 'accepted' || request.status === 'picked_up') && !!request.trip;
  const sharing = useTripSharing(id, sharingActive, setTrip, request?.trip?.position);

  useEffect(() => {
    api.health().then((h) => setDemo(Boolean(h.demo))).catch(() => setDemo(false));
  }, []);

  const loadAll = useCallback(async () => {
    if (!id || !user) return;
    try {
      const [reqRes, codeRes, msgRes] = await Promise.all([
        api.getRequest(id),
        api.getRequestCodes(id),
        api.listMessages(id),
      ]);
      setRequest(reqRes.request);
      setCodes(codeRes);
      setMessages(msgRes.messages);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load this request.');
    } finally {
      setLoading(false);
    }
  }, [id, user?.id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Real-time Server-Sent Events stream with clean fallback polling.
  useEffect(() => {
    if (!id || !user || !request) return;
    let source: EventSource | null = null;
    let fallbackTimer: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;

    const startFallback = () => {
      if (fallbackTimer) return;
      fallbackTimer = setInterval(() => {
        void loadAll();
      }, 4000);
    };

    api
      .getStreamToken(id)
      .then(({ streamToken }) => {
        if (cancelled) return;
        source = transport.openStream(`/api/requests/${encodeURIComponent(id)}/events?streamToken=${encodeURIComponent(streamToken)}`);
        source.addEventListener('ready', () => setLive(true));
        source.addEventListener('message', (evt) => {
          try {
            const msg = JSON.parse((evt as MessageEvent).data) as Message;
            setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
          } catch {
            // ignore malformed event
          }
        });
        source.addEventListener('request', () => {
          void loadAll();
        });
        // Live position and phase, already filtered to what this viewer may see.
        source.addEventListener('trip', (evt) => {
          try {
            const data = JSON.parse((evt as MessageEvent).data) as { trip: TripView };
            setTrip(data.trip);
          } catch {
            // ignore malformed event
          }
        });
        source.onerror = () => {
          setLive(false);
          startFallback();
        };
      })
      .catch(() => {
        setLive(false);
        startFallback();
      });

    // On AWS the trip subscription says when something moved; the trip view itself is re-read.
    const stopWatching = watchTrip(id, () => {
      api.getTrip(id).then((r) => setTrip(r.trip)).catch(() => undefined);
    });

    return () => {
      cancelled = true;
      setLive(false);
      source?.close();
      stopWatching();
      if (fallbackTimer) clearInterval(fallbackTimer);
    };
  }, [id, user?.id, Boolean(request), loadAll, setTrip]);

  if (!user) {
    return (
      <EmptyState title="Sign in to open this request">
        Only the donor, assigned volunteer, or organisation staff on a request can view its custody codes and chat.
      </EmptyState>
    );
  }

  if (loading) return <Spinner label="Loading request details…" />;

  if (error || !request) {
    return (
      <div className="space-y-4">
        <Link to="/donor" className="inline-flex items-center gap-1.5 text-sm font-semibold text-neel-600">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back
        </Link>
        <Notice tone="error" title="Cannot open request">
          {error ?? 'Request not found.'}
        </Notice>
      </div>
    );
  }

  const badge = STATUS_BADGE[request.status];

  const handleVerifyPickup = async (code: string) => {
    const res = await api.verifyPickupCode(request.id, code, await sharing.currentPosition());
    setRequest(res.request);
    const nextCodes = await api.getRequestCodes(request.id);
    setCodes(nextCodes);
  };

  const handleVerifyDelivery = async (code: string) => {
    const position = request.viewerRole === 'volunteer' ? await sharing.currentPosition() : undefined;
    const res = await api.verifyDeliveryCode(request.id, code, position);
    setRequest(res.request);
    const nextCodes = await api.getRequestCodes(request.id);
    setCodes(nextCodes);
    await refreshMe();
  };

  const handleSendMessage = async (text: string) => {
    const res = await api.sendMessage(request.id, text);
    setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
  };

  return (
    <div className="space-y-6">
      <Link to={BACK_TO[request.viewerRole]} className="inline-flex items-center gap-1.5 text-sm font-semibold text-neel-600 hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Back to {BACK_LABEL[request.viewerRole]}
      </Link>

      <PageHeader
        eyebrow={<Badge tone={badge.tone}>{badge.label}</Badge>}
        title={request.listingTitle}
        description={`${request.listingQuantity} items for ${request.orgName}, ${request.orgArea}. You are the ${request.viewerRole === 'organisation' ? 'receiving home' : request.viewerRole}.`}
      />

      <DemoSides request={request} />

      {request.pickupDeadline && (
        <Notice tone="warning" className="mb-6">
          {request.viewerRole === 'volunteer'
            ? `Confirm the pickup by ${new Date(request.pickupDeadline).toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. After that it goes back to the feed for another volunteer.`
            : `The volunteer has until ${new Date(request.pickupDeadline).toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' })} to collect it; otherwise it is offered to other volunteers automatically.`}
        </Notice>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-8">
        <div className="space-y-6">
          {request.trip && (
            <LiveTripCard
              request={request}
              trip={request.trip}
              sharing={request.viewerRole === 'volunteer' ? sharing : undefined}
              demo={demo}
              onSimulate={async () => {
                await api.simulateTrip(request.id);
              }}
            />
          )}

          {/* Conditional Address Privacy Panel */}
          <Panel
            title={t('del.where')}
            description={
              request.delivery === 'volunteer'
                ? "The donor's exact address is shown only to the volunteer collecting it, until it is picked up."
                : 'The donor brings it straight to the home below.'
            }
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-[var(--radius-control)] bg-wash-50 p-4">
                <p className="type-compact flex items-center gap-1.5 text-sm text-ink-500">
                  <MapPin className="h-4 w-4 text-neel-600" aria-hidden />
                  Pickup (donor: {request.donorName})
                </p>
                <p className="mt-1 font-semibold text-ink-900">{request.listingArea}, Hyderabad</p>
                {request.donorAddressPrivate ? (
                  <p className="mt-1.5 text-sm text-ink-700" data-testid="donor-private-address">
                    {request.donorAddressPrivate}
                  </p>
                ) : (
                  <p className="mt-1.5 text-xs text-ink-500">
                    Exact street address is hidden unless you are the assigned volunteer during an active pickup.
                  </p>
                )}
              </div>

              <div className="rounded-[var(--radius-control)] bg-wash-50 p-4">
                <p className="type-compact flex items-center gap-1.5 text-sm text-ink-500">
                  {request.delivery === 'volunteer' ? (
                    <Truck className="h-4 w-4 text-neel-600" aria-hidden />
                  ) : (
                    <UserCheck className="h-4 w-4 text-neel-600" aria-hidden />
                  )}
                  Drop-off ({request.orgName})
                </p>
                <p className="mt-1 font-semibold text-ink-900">{request.orgArea}, Hyderabad</p>
                <p className="mt-1.5 text-sm text-ink-700">{request.orgAddress}</p>
                {request.volunteerName && (
                  <p className="mt-2 text-xs font-medium text-neel-700">Volunteer: {request.volunteerName}</p>
                )}
              </div>
            </div>

            {(request.meetingPlace || request.meetingTime) && (
              <p className="mt-3 text-sm text-ink-500">
                When and where: {[request.meetingPlace, slotLabel(request.meetingTime) ?? request.meetingTime].filter(Boolean).join(', ')}
              </p>
            )}
          </Panel>

          <CustodyTimeline
            request={request}
            codes={codes}
            onVerifyPickup={handleVerifyPickup}
            onVerifyDelivery={handleVerifyDelivery}
            onPhotoSaved={loadAll}
          />

          <ChangePlans request={request} isAdmin={user.roles.includes('admin')} onChanged={loadAll} />
        </div>

        <aside className="space-y-6 lg:sticky lg:top-24 lg:self-start">
          <Panel title="Need progress" description={`${request.needTitle} — ${request.needItemTitle}`}>
            <SetuBar item={request.needItem} />
          </Panel>

          <RequestChat
            messages={messages}
            viewerRole={request.viewerRole}
            viewerId={user.id}
            live={live}
            disabled={request.status === 'cancelled'}
            onSend={handleSendMessage}
          />
        </aside>
      </div>
    </div>
  );
}

/** Item 3: the way out of every state that isn't finished yet. */
function ChangePlans({ request, isAdmin, onChanged }: { request: RequestDetailView; isAdmin: boolean; onChanged: () => Promise<void> | void }) {
  const t = useT();
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState<'cancel' | 'release' | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const role = request.viewerRole;
  const open = request.status === 'pending' || request.status === 'accepted';
  const canCancel = open && (role === 'donor' || role === 'organisation' || isAdmin);
  const canRelease = request.status === 'accepted' && role === 'volunteer';
  const canUnlock = request.locked && (role === 'organisation' || isAdmin) && request.status !== 'delivered' && request.status !== 'cancelled';

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ tone: 'success', text: ok });
      setConfirm(null);
      await onChanged();
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'That did not work.' });
    } finally {
      setBusy(false);
    }
  };

  if (!canCancel && !canRelease && !canUnlock && request.status !== 'cancelled') {
    return (
      <div>
        <ReportButton targetType="listing" targetId={request.listingId} />
      </div>
    );
  }

  return (
    <Panel tone="quiet" title={t('del.changePlans')}>
      <div className="space-y-4">
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        {canUnlock && (
          <div>
            <p className="mb-2 text-[15px] text-ink-700">Code entry is locked after 5 wrong tries. Check the code with the other person, then reset.</p>
            <Button loading={busy} onClick={() => run(() => api.unlockRequest(request.id), 'Reset. They can enter the code again.')}>
              Reset code attempts
            </Button>
          </div>
        )}
        {canRelease &&
          (confirm === 'release' ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[15px]">Hand it back so another volunteer can collect it?</span>
              <Button variant="danger" size="sm" loading={busy} onClick={() => run(() => api.releasePickup(request.id), 'Handed back. Thanks for letting everyone know.')}>
                Yes, hand it back
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>
                Keep it
              </Button>
            </div>
          ) : (
            <Button variant="secondary" onClick={() => setConfirm('release')}>
              I can't make this pickup
            </Button>
          ))}
        {canCancel &&
          (confirm === 'cancel' ? (
            <div className="space-y-2">
              <label className="block text-[15px] font-semibold" htmlFor="cancel-reason">
                Why are you cancelling? (optional, shared with the others)
              </label>
              <input id="cancel-reason" className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" size="sm" loading={busy} onClick={() => run(() => api.cancelRequest(request.id, reason || undefined), 'Cancelled. The item is listed again.')}>
                  Cancel this delivery
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>
                  Keep it
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" onClick={() => setConfirm('cancel')}>
              Cancel this delivery
            </Button>
          ))}
        <ReportButton targetType="listing" targetId={request.listingId} />
      </div>
    </Panel>
  );
}
