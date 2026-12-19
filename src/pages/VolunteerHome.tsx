import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, MapPin, ShieldCheck } from 'lucide-react';
import {
  HYDERABAD_AREA_NAMES,
  VOLUNTEER_HELP_TYPES,
  VOLUNTEER_TIME_SLOTS,
  type VolunteerHelpType,
} from '../../shared/constants';
import type { DeliveryFeedItem } from '../../shared/requests';
import { ActiveRequestsSection } from '../components/ActiveRequestsSection';
import { CertificatePanel, IdCheckPanel, PooledRouteSection, SessionsSection } from '../components/VolunteerPhase9';
import { slotLabel } from '../components/cards';
import { LocationConsentDialog } from '../components/LocationConsentDialog';
import {
  Badge,
  Button,
  ButtonLink,
  CategoryGlyph,
  CheckRow,
  EmptyState,
  Field,
  Notice,
  PageHeader,
  Panel,
  Section,
  Spinner,
  ToggleChip,
  UrgencyBadge,
  inputClass,
} from '../components/ui';
import { ApiError, api, type VolunteerPublicSummary } from '../lib/api';
import { useT } from '../i18n';
import { useAuth } from '../lib/auth';

const HELP_LABEL: Record<string, string> = { delivery: 'Pickups and deliveries', time: 'Time at a home', both: 'Deliveries and time' };

function toggleIn<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

/** Flow 5: 18+ enrolment with area, help type, free slots and skills. */
function EnrolmentForm({ onSaved, onCancel }: { onSaved: () => Promise<void>; onCancel?: () => void }) {
  const t = useT();
  const { user, volunteerProfile } = useAuth();
  const [area, setArea] = useState(user?.area ?? HYDERABAD_AREA_NAMES[0]);
  const [helpTypes, setHelpTypes] = useState<VolunteerHelpType[]>(volunteerProfile?.helpTypes ?? ['delivery']);
  const [freeSlots, setFreeSlots] = useState<string[]>(volunteerProfile?.freeSlots ?? ['sat_am']);
  const [skills, setSkills] = useState((volunteerProfile?.skills ?? []).join(', '));
  const [adult, setAdult] = useState(Boolean(volunteerProfile?.adultConfirmed18Plus));
  const [urgentEmails, setUrgentEmails] = useState(Boolean(volunteerProfile?.urgentEmailAlerts));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!adult) {
      setError('Confirm you are 18 or older to volunteer.');
      return;
    }
    setBusy(true);
    try {
      await api.updateVolunteerProfile({
        area,
        helpTypes,
        freeSlots,
        skills: skills.split(',').map((s) => s.trim()).filter(Boolean),
        urgentEmailAlerts: urgentEmails,
        adultConfirmed18Plus: true,
      });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your profile.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save}>
      <Panel title={volunteerProfile ? 'Edit your volunteer profile' : 'Become a volunteer'}>
        <div className="space-y-5">
          <Field label="Your area" htmlFor="vol-area" hint="Pickups are matched to this locality and nearby ones.">
            <select id="vol-area" className={inputClass} value={area} onChange={(e) => setArea(e.target.value)}>
              {HYDERABAD_AREA_NAMES.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </Field>
          <fieldset>
            <legend className="type-compact mb-2 text-[15px] text-ink-800">I can help with</legend>
            <div className="flex flex-wrap gap-2">
              {VOLUNTEER_HELP_TYPES.map((h) => (
                <ToggleChip key={h} active={helpTypes.includes(h)} onClick={() => setHelpTypes((hs) => toggleIn(hs, h))}>
                  {HELP_LABEL[h]}
                </ToggleChip>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="type-compact mb-2 text-[15px] text-ink-800">I'm usually free</legend>
            <div className="flex flex-wrap gap-2">
              {VOLUNTEER_TIME_SLOTS.map((s) => (
                <ToggleChip key={s.id} active={freeSlots.includes(s.id)} onClick={() => setFreeSlots((fs) => toggleIn(fs, s.id))}>
                  {s.label}
                </ToggleChip>
              ))}
            </div>
          </fieldset>
          <Field label="Skills (optional)" htmlFor="vol-skills" hint="Comma separated, e.g. two-wheeler, teaching, Telugu.">
            <input id="vol-skills" className={inputClass} value={skills} onChange={(e) => setSkills(e.target.value)} />
          </Field>
          <CheckRow checked={urgentEmails} onChange={setUrgentEmails}>
            {t('vol.urgentEmails')}
          </CheckRow>
          <CheckRow checked={adult} onChange={setAdult}>
            I confirm I am 18 or older. Partner homes check ID in person; never upload ID documents here.
          </CheckRow>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            {onCancel && (
              <Button variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            )}
            <Button type="submit" loading={busy}>
              Save profile
            </Button>
          </div>
        </div>
      </Panel>
    </form>
  );
}

function FeedCard({ item, onClaim, claiming }: { item: DeliveryFeedItem; onClaim: () => void; claiming: boolean }) {
  const t = useT();
  return (
    <li className="grid gap-4 rounded-[var(--radius-card)] bg-white p-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <div className="min-w-0">
        <div className="mb-1 flex flex-wrap gap-x-4 gap-y-1">
          {item.need.urgency === 'high' && <UrgencyBadge urgency="high" />}
          {item.areaMatch && item.slotMatch ? (
            <Badge tone="neem">Fits your area and time</Badge>
          ) : (
            <>
              <Badge tone={item.areaMatch ? 'neem' : 'neutral'}>{item.areaMatch ? 'Near you' : 'Outside your area'}</Badge>
              <Badge tone={item.slotMatch ? 'neem' : 'neutral'}>{item.slotMatch ? 'Fits your time' : 'Different time'}</Badge>
            </>
          )}
        </div>
        <h3 className="type-heading flex items-center gap-2 text-lg leading-snug">
          <CategoryGlyph category={item.listing.category} className="h-5 w-5 shrink-0 text-ink-500" />
          {item.listing.title}
        </h3>
        <p className="mt-2 flex flex-wrap items-center gap-x-2 text-[15px] text-ink-700">
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-4 w-4 text-ink-500" aria-hidden />
            Collect in {item.listing.area}
          </span>
          <ArrowRight className="h-4 w-4 text-ink-300" aria-hidden />
          <span>
            Deliver to <strong className="font-semibold">{item.organisation.name}</strong>, {item.organisation.area}
          </span>
        </p>
        <p className="type-compact mt-1 text-sm font-medium text-ink-500">
          {item.distanceKm.toFixed(1)} km from you
          {item.listing.pickupSlot && <>, donor prefers {slotLabel(item.listing.pickupSlot)}</>}
        </p>
      </div>
      <Button onClick={onClaim} loading={claiming}>
        {t('vol.claim')}
      </Button>
    </li>
  );
}

export function VolunteerHome() {
  const t = useT();
  const { user, volunteerProfile, refreshMe } = useAuth();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [feed, setFeed] = useState<DeliveryFeedItem[]>([]);
  const [eligible, setEligible] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [consentFor, setConsentFor] = useState<DeliveryFeedItem | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'error' | 'warning'; text: string } | null>(null);
  const [volunteers, setVolunteers] = useState<VolunteerPublicSummary[]>([]);

  const isVolunteer = Boolean(user?.roles.includes('volunteer') && volunteerProfile);

  const loadFeed = useCallback(async () => {
    if (!isVolunteer) return;
    setLoadingFeed(true);
    try {
      const res = await api.getDeliveryFeed({ showAll });
      setFeed(res.items);
      setEligible(res.eligibleForDelivery);
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof Error ? err.message : 'Could not load pickups.' });
    } finally {
      setLoadingFeed(false);
    }
  }, [isVolunteer, showAll]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  useEffect(() => {
    if (!user) return;
    api
      .listVolunteers()
      .then((r) => setVolunteers(r.volunteers))
      .catch(() => setVolunteers([]));
  }, [user?.id]);

  // Claiming = agreeing to share live location until delivery, so the volunteer says yes first.
  const claim = async (requestId: string) => {
    setClaimingId(requestId);
    setMessage(null);
    try {
      await api.acceptDeliveryRequest(requestId, true);
      setConsentFor(null);
      navigate(`/requests/${requestId}`);
    } catch (err) {
      const conflict = err instanceof ApiError && err.status === 409;
      setMessage({
        tone: conflict ? 'warning' : 'error',
        text: conflict ? 'Another volunteer claimed this pickup a moment ago. Here are the ones still open.' : err instanceof Error ? err.message : 'Could not claim.',
      });
      setConsentFor(null);
      await loadFeed();
    } finally {
      setClaimingId(null);
    }
  };

  return (
    <>
      {consentFor && (
        <LocationConsentDialog
          itemTitle={consentFor.listing.title}
          busy={claimingId === consentFor.request.id}
          onAgree={() => void claim(consentFor.request.id)}
          onCancel={() => setConsentFor(null)}
        />
      )}
      <PageHeader
        title={t('vol.title')}
        description={t('vol.body')}
      />

      <div className="grid grid-cols-1 gap-x-12 gap-y-10 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <aside className="space-y-8 lg:sticky lg:top-28 lg:self-start">
          {!user ? (
            <Panel title="Join as a volunteer">
              <p className="mb-4 text-[15px] text-ink-500">Sign up, confirm you are 18 or older, and pick when you are free.</p>
              <ButtonLink to="/auth">Sign in or join</ButtonLink>
            </Panel>
          ) : isVolunteer && !editing ? (
            <section className="rounded-[var(--radius-card)] bg-neel-600 p-6 text-white">
              <div className="flex items-center justify-between">
                <p className="text-sm text-neel-100">Your volunteer profile</p>
                <ShieldCheck className="h-5 w-5 text-haldi-500" aria-hidden />
              </div>
              <p className="type-display mt-4 text-[4rem] text-haldi-500">{volunteerProfile!.hours}</p>
              <p className="text-sm text-neel-100">confirmed hours</p>
              <dl className="mt-5 space-y-3 border-t border-white/20 pt-4 text-sm">
                <div>
                  <dt className="text-neel-100">Helps with</dt>
                  <dd className="font-medium">{volunteerProfile!.helpTypes.map((h) => HELP_LABEL[h] ?? h).join(', ')}</dd>
                </div>
                <div>
                  <dt className="text-neel-100">Free</dt>
                  <dd className="font-medium">{volunteerProfile!.freeSlots.map((s) => slotLabel(s)).join('; ')}</dd>
                </div>
                <div>
                  <dt className="text-neel-100">Area</dt>
                  <dd className="font-medium">{user.area}</dd>
                </div>
              </dl>
              <Button variant="onDark" size="sm" className="mt-5" onClick={() => setEditing(true)}>
                Edit profile
              </Button>
            </section>
          ) : (
            <EnrolmentForm
              onSaved={async () => {
                await refreshMe();
                setEditing(false);
              }}
              onCancel={isVolunteer ? () => setEditing(false) : undefined}
            />
          )}
          {user && <ActiveRequestsSection title={t('vol.deliveries')} />}
          {isVolunteer && <CertificatePanel />}
        </aside>

        <div className="min-w-0 space-y-12">
          {isVolunteer && <PooledRouteSection />}
          {isVolunteer && (
            <Section
              title={t('vol.pickups')}
              description="Reserved by verified homes, waiting for an ID-checked volunteer. Claiming reveals the donor's exact address to you only."
              actions={
                <label className="flex items-center gap-2 text-[15px] text-ink-700">
                  <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} className="h-4 w-4 accent-neel-600" />
                  Show all, not just my area and times
                </label>
              }
            >
              {message && <Notice tone={message.tone} className="mb-4">{message.text}</Notice>}
              {eligible && (
                <div className="mb-5">
                  <IdCheckPanel />
                </div>
              )}
              {!eligible && !loadingFeed ? (
                <EmptyState title="Deliveries are off for your profile">
                  Your profile says you help with time only. Edit your profile to add pickups and deliveries.
                </EmptyState>
              ) : loadingFeed ? (
                <Spinner label="Finding pickups…" />
              ) : feed.length === 0 ? (
                <EmptyState title="No pickups waiting right now">
                  {showAll ? 'Homes reserve items from the Matches page; new pickups appear here.' : 'Try "Show all" to see pickups outside your area or free times.'}
                </EmptyState>
              ) : (
                <ul className="space-y-3">
                  {feed.map((item) => (
                    <FeedCard key={item.request.id} item={item} claiming={claimingId === item.request.id} onClaim={() => setConsentFor(item)} />
                  ))}
                </ul>
              )}
            </Section>
          )}

          {isVolunteer && <SessionsSection onHoursChanged={() => void refreshMe()} />}

          <Section title="Volunteers in Hyderabad">
            {!user ? (
              <EmptyState title="Sign in to see the volunteer roster">The roster is only visible to signed-in members.</EmptyState>
            ) : volunteers.length === 0 ? (
              <EmptyState title="No volunteers yet" />
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {volunteers.map((v) => (
                  <li key={v.userId} className="rounded-[var(--radius-card)] bg-white p-5">
                    <div className="flex items-center gap-3">
                      <span className="type-heading flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-neel-50 text-neel-700">
                        {v.name.charAt(0)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{v.name}</p>
                        <p className="flex items-center gap-1 text-sm text-ink-500">
                          <MapPin className="h-3.5 w-3.5" aria-hidden />
                          {v.area}
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1.5">
                      {v.helpTypes.map((h) => (
                        <Badge key={h} tone="neel">
                          {HELP_LABEL[h] ?? h}
                        </Badge>
                      ))}
                      <Badge>{v.hours} hours given</Badge>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>
    </>
  );
}
