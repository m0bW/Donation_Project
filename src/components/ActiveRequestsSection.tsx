import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, PackageCheck } from 'lucide-react';
import type { RequestDetailView } from '../../shared/types';
import { api, RUNTIME_MODE } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Badge, Button, ButtonLink, Panel, Spinner } from './ui';

function statusTone(status: RequestDetailView['status']) {
  if (status === 'delivered') return 'neem' as const;
  if (status === 'accepted' || status === 'picked_up') return 'haldi' as const;
  if (status === 'cancelled') return 'manjistha' as const;
  return 'neel' as const;
}

const STATUS_LABEL: Record<RequestDetailView['status'], string> = {
  pending: 'Waiting',
  accepted: 'Volunteer accepted',
  picked_up: 'Picked up',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export function ActiveRequestsSection({ title = 'Active handoffs' }: { title?: string }) {
  const { user } = useAuth();
  const [requests, setRequests] = useState<RequestDetailView[]>([]);
  const [loading, setLoading] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const load = useCallback(() => {
    if (!user) return;
    setLoading(true);
    api
      .listRequests()
      .then((res) => setRequests(res.requests))
      .catch(() => setRequests([]))
      .finally(() => setLoading(false));
  }, [user?.id]);

  useEffect(() => {
    load();
  }, [load]);

  if (!user) return null;

  const seedSamples = async () => {
    setSeeding(true);
    try {
      await api.seedSampleHandoffs();
      load();
    } finally {
      setSeeding(false);
    }
  };

  return (
    <Panel
      tone="quiet"
      title={title}
      description="Open a handoff to view custody codes, private pickup address (when assigned), and participant chat."
    >
      {loading ? (
        <Spinner label="Loading handoffs…" />
      ) : requests.length === 0 ? (
        <div className="space-y-3">
          <p className="text-[15px] text-ink-500">No active requests for your account yet.</p>
          {RUNTIME_MODE === 'local' && user.isDemo && (
            <Button size="sm" variant="secondary" loading={seeding} onClick={seedSamples}>
              <PackageCheck className="h-4 w-4" aria-hidden />
              Create sample handoffs (demo)
            </Button>
          )}
        </div>
      ) : (
        <ul className="space-y-2.5">
          {requests.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] bg-white p-4"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={statusTone(r.status)}>{STATUS_LABEL[r.status]}</Badge>
                  <span className="text-xs text-ink-500 capitalize">{r.delivery === 'volunteer' ? 'Volunteer pickup' : 'Self-delivery'}</span>
                </div>
                <p className="mt-1 truncate font-semibold text-ink-900">{r.listingTitle}</p>
                <p className="truncate text-sm text-ink-500">
                  For {r.orgName} ({r.orgArea}) • You are {r.viewerRole}
                </p>
              </div>
              <ButtonLink to={`/requests/${r.id}`} size="sm" variant="secondary">
                Open
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </ButtonLink>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
