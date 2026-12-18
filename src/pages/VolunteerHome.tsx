import { useEffect, useState } from 'react';
import { MapPin, ShieldCheck } from 'lucide-react';
import { ActiveRequestsSection } from '../components/ActiveRequestsSection';
import { ButtonLink, EmptyState, Notice, PageHeader, Panel, Spinner, Badge } from '../components/ui';
import { slotLabel } from '../components/cards';
import { api, type VolunteerPublicSummary } from '../lib/api';
import { useAuth } from '../lib/auth';

const HELP_LABEL: Record<string, string> = { delivery: 'Pickups and deliveries', time: 'Time at a home', both: 'Deliveries and time' };

export function VolunteerHome() {
  const { user, volunteerProfile } = useAuth();
  const [volunteers, setVolunteers] = useState<VolunteerPublicSummary[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!user) return;
    setLoading(true);
    api
      .listVolunteers()
      .then((res) => setVolunteers(res.volunteers))
      .catch(() => setVolunteers([]))
      .finally(() => setLoading(false));
  }, [user?.id]);

  return (
    <>
      <PageHeader
        title="Volunteer"
        description="Adults 18 and over can collect items from donors and drop them at homes, or give time at sessions. Partner homes check ID in person."
      />

      <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)] lg:gap-8">
        <aside className="space-y-4 lg:sticky lg:top-10 lg:self-start">
          {user && volunteerProfile ? (
            <section className="rounded-[var(--radius-card)] bg-neel-600 p-6 text-white">
              <div className="flex items-center justify-between">
                <p className="text-sm text-neel-100">Your volunteer profile</p>
                <ShieldCheck className="h-5 w-5 text-haldi-500" aria-hidden />
              </div>
              <p className="type-display mt-4 text-[4rem] text-haldi-500">{volunteerProfile.hours}</p>
              <p className="text-sm text-neel-100">confirmed hours</p>
              <dl className="mt-5 space-y-3 border-t border-white/20 pt-4 text-sm">
                <div>
                  <dt className="text-neel-100">Helps with</dt>
                  <dd className="font-medium">{volunteerProfile.helpTypes.map((h) => HELP_LABEL[h] ?? h).join(', ')}</dd>
                </div>
                <div>
                  <dt className="text-neel-100">Free</dt>
                  <dd className="font-medium">{volunteerProfile.freeSlots.map((s) => slotLabel(s)).join('; ')}</dd>
                </div>
                <div>
                  <dt className="text-neel-100">Area</dt>
                  <dd className="font-medium">{user.area}</dd>
                </div>
              </dl>
            </section>
          ) : (
            <Panel title={user ? 'Turn on volunteering' : 'Join as a volunteer'}>
              <p className="mb-4 text-sm text-ink-500">
                {user
                  ? 'Add the volunteer role from your account page. You will confirm you are 18 or older.'
                  : 'Sign up, confirm you are 18 or older, and pick when you are free.'}
              </p>
              <ButtonLink to="/auth">{user ? 'Open account' : 'Sign in or join'}</ButtonLink>
            </Panel>
          )}
          <Notice tone="info">Delivery task claiming lands with Phase 5. Active handoffs appear below.</Notice>
          <ActiveRequestsSection title="Your active deliveries" />
        </aside>

        <section className="min-w-0">
          <h2 className="type-heading mb-5 text-2xl">Volunteers in Hyderabad</h2>
          {!user ? (
            <EmptyState title="Sign in to see the volunteer roster">The roster is only visible to signed-in members.</EmptyState>
          ) : loading ? (
            <Spinner label="Loading volunteers…" />
          ) : volunteers.length === 0 ? (
            <EmptyState title="No volunteers yet" />
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {volunteers.map((v) => (
                <li key={v.userId} className="rounded-[var(--radius-card)] bg-white p-5">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-neel-50 type-heading text-neel-700">
                      {v.name.charAt(0)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{v.name}</p>
                      <p className="flex items-center gap-1 text-xs text-ink-500">
                        <MapPin className="h-3 w-3" aria-hidden />
                        {v.area}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {v.helpTypes.map((h) => (
                      <Badge key={h} tone="neel">
                        {HELP_LABEL[h] ?? h}
                      </Badge>
                    ))}
                    <Badge>{v.hours} hours given</Badge>
                  </div>
                  {v.skills.length > 0 && <p className="mt-2 text-xs text-ink-500">{v.skills.map((s) => s.replace(/_/g, ' ')).join(', ')}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
