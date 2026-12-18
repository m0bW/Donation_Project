import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, MapPin, Truck, UserCheck } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import type { CustodyCodesResponse, Message, RequestDetailView } from '../../shared/types';
import { CustodyTimeline } from '../components/CustodyTimeline';
import { RequestChat } from '../components/RequestChat';
import { Badge, EmptyState, Notice, PageHeader, Panel, SetuBar, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { slotLabel } from '../components/cards';

const BACK_TO = { donor: '/donor', volunteer: '/volunteer', organisation: '/org' } as const;
const BACK_LABEL = { donor: 'Donate', volunteer: 'Volunteer', organisation: 'your organisation' } as const;

const STATUS_BADGE: Record<RequestDetailView['status'], { label: string; tone: 'neel' | 'haldi' | 'neem' | 'manjistha' }> = {
  pending: { label: 'Waiting for handoff', tone: 'neel' },
  accepted: { label: 'Volunteer assigned', tone: 'haldi' },
  picked_up: { label: 'Picked up', tone: 'haldi' },
  delivered: { label: 'Delivered', tone: 'neem' },
  cancelled: { label: 'Cancelled', tone: 'manjistha' },
};

export function RequestDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user, refreshMe } = useAuth();
  const [request, setRequest] = useState<RequestDetailView | null>(null);
  const [codes, setCodes] = useState<CustodyCodesResponse | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);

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
        source = new EventSource(`/api/requests/${encodeURIComponent(id)}/events?streamToken=${encodeURIComponent(streamToken)}`);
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
        source.onerror = () => {
          setLive(false);
          startFallback();
        };
      })
      .catch(() => {
        setLive(false);
        startFallback();
      });

    return () => {
      cancelled = true;
      setLive(false);
      source?.close();
      if (fallbackTimer) clearInterval(fallbackTimer);
    };
  }, [id, user?.id, Boolean(request), loadAll]);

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
    const res = await api.verifyPickupCode(request.id, code);
    setRequest(res.request);
    const nextCodes = await api.getRequestCodes(request.id);
    setCodes(nextCodes);
  };

  const handleVerifyDelivery = async (code: string) => {
    const res = await api.verifyDeliveryCode(request.id, code);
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

      {request.pickupDeadline && (
        <Notice tone="warning" className="mb-6">
          {request.viewerRole === 'volunteer'
            ? `Confirm the pickup by ${new Date(request.pickupDeadline).toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. After that it goes back to the feed for another volunteer.`
            : `The volunteer has until ${new Date(request.pickupDeadline).toLocaleString('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' })} to collect it; otherwise it is offered to other volunteers automatically.`}
        </Notice>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-8">
        <div className="space-y-6">
          {/* Conditional Address Privacy Panel */}
          <Panel
            title="Handoff locations"
            description={
              request.delivery === 'volunteer'
                ? 'Donor exact address is shared only with the assigned volunteer while pickup is active.'
                : 'Self-delivery: drop off directly at the organisation address below.'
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
          />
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
