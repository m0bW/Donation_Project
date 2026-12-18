import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Clock,
  MapPin,
  Package,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
} from 'lucide-react';
import {
  HYDERABAD_AREA_NAMES,
  VOLUNTEER_HELP_TYPES,
  VOLUNTEER_TIME_SLOTS,
  type VolunteerHelpType,
} from '../../shared/constants';
import type { DeliveryFeedItem, MyRequestDetail } from '../../shared/requests';
import { api, type VolunteerPublicSummary } from '../lib/api';
import { useAuth } from '../lib/auth';

export function VolunteerHome() {
  const { user, volunteerProfile, refreshMe } = useAuth();

  const [volunteers, setVolunteers] = useState<VolunteerPublicSummary[]>([]);
  const [feedItems, setFeedItems] = useState<DeliveryFeedItem[]>([]);
  const [eligibleForDelivery, setEligibleForDelivery] = useState(false);
  const [myAcceptedDeliveries, setMyAcceptedDeliveries] = useState<MyRequestDetail[]>([]);
  const [showAllFeed, setShowAllFeed] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [editingProfile, setEditingProfile] = useState(false);

  // Volunteer profile form state
  const [area, setArea] = useState<string>(HYDERABAD_AREA_NAMES[0]);
  const [helpTypes, setHelpTypes] = useState<VolunteerHelpType[]>(['delivery']);
  const [freeSlots, setFreeSlots] = useState<string[]>(['sat_am']);
  const [skillsText, setSkillsText] = useState('');
  const [adultConfirmed18Plus, setAdultConfirmed18Plus] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setArea(user.area || HYDERABAD_AREA_NAMES[0]);
      setAdultConfirmed18Plus(Boolean(volunteerProfile?.adultConfirmed18Plus ?? user.adultConfirmed));
    }
    if (volunteerProfile) {
      setHelpTypes(volunteerProfile.helpTypes.length ? volunteerProfile.helpTypes : ['delivery']);
      setFreeSlots(volunteerProfile.freeSlots.length ? volunteerProfile.freeSlots : ['sat_am']);
      setSkillsText(volunteerProfile.skills.join(', '));
    }
  }, [user, volunteerProfile]);

  const loadRoster = useCallback(async () => {
    const res = await api.listVolunteers();
    setVolunteers(res.volunteers);
  }, []);

  const loadVolunteerWork = useCallback(async () => {
    if (!user || !user.roles.includes('volunteer') || !volunteerProfile?.adultConfirmed18Plus) {
      setFeedItems([]);
      setMyAcceptedDeliveries([]);
      setEligibleForDelivery(false);
      return;
    }
    setLoadingFeed(true);
    try {
      const [feedRes, mineRes] = await Promise.all([
        api.getDeliveryFeed({ showAll: showAllFeed }),
        api.getMyRequests(),
      ]);
      setEligibleForDelivery(feedRes.eligibleForDelivery);
      setFeedItems(feedRes.items);
      setMyAcceptedDeliveries(
        mineRes.requests.filter((r) => r.request.volunteerId === user.id),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load volunteer delivery feed');
    } finally {
      setLoadingFeed(false);
    }
  }, [showAllFeed, user, volunteerProfile]);

  useEffect(() => {
    loadRoster().finally(() => setLoading(false));
  }, [loadRoster]);

  useEffect(() => {
    void loadVolunteerWork();
  }, [loadVolunteerWork]);

  const toggleSlot = (slotId: string) => {
    setFreeSlots((prev) =>
      prev.includes(slotId) ? prev.filter((s) => s !== slotId) : [...prev, slotId],
    );
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);
    if (!adultConfirmed18Plus) {
      setError('You must confirm you are 18 years or older to volunteer.');
      return;
    }
    if (freeSlots.length === 0) {
      setError('Select at least one free time slot.');
      return;
    }

    setSavingProfile(true);
    try {
      await api.updateVolunteerProfile({
        area,
        helpTypes,
        freeSlots,
        skills: skillsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        adultConfirmed18Plus: true,
      });
      await Promise.all([refreshMe(), loadRoster()]);
      setEditingProfile(false);
      setStatusMsg('Volunteer profile saved. Delivery feed updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save volunteer profile');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleClaimDelivery = async (requestId: string) => {
    setClaimingId(requestId);
    setError(null);
    setStatusMsg(null);
    try {
      const detail = await api.acceptDeliveryRequest(requestId);
      setStatusMsg(
        `Pickup claimed! Donor pickup address unlocked for "${detail.listing.title}".`,
      );
      await loadVolunteerWork();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not claim delivery');
      await loadVolunteerWork();
    } finally {
      setClaimingId(null);
    }
  };

  const isEnrolledVolunteer = Boolean(user?.roles.includes('volunteer') && volunteerProfile?.adultConfirmed18Plus);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">Volunteer Hub (18+ Only)</h1>
            <p className="mt-0.5 text-xs text-slate-600">
              Help via item pickup deliveries or in-person sessions. Partner organisations verify ID in person.
            </p>
          </div>
          <ShieldCheck className="h-6 w-6 shrink-0 text-emerald-600" />
        </div>

        {user && isEnrolledVolunteer && volunteerProfile ? (
          <div className="mt-3 space-y-2 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-900">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold">
                Active Volunteer Profile • 18+ Attested • {user.area}
              </p>
              <button
                type="button"
                onClick={() => setEditingProfile((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <SlidersHorizontal className="h-3 w-3" />
                {editingProfile ? 'Close' : 'Edit Area & Slots'}
              </button>
            </div>
            <p>
              Help types: <strong className="capitalize">{volunteerProfile.helpTypes.join(', ')}</strong> • Slots:{' '}
              {volunteerProfile.freeSlots.join(', ')} • Confirmed hours: <strong>{volunteerProfile.hours}h</strong>
            </p>
          </div>
        ) : user && !user.roles.includes('admin') ? (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
            <span>Enable your 18+ Volunteer profile to claim local Hyderabad deliveries.</span>
            <button
              type="button"
              onClick={() => setEditingProfile(true)}
              className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              Enrol (18+)
            </button>
          </div>
        ) : (
          <p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
            Sign in with a Volunteer (or Donor + Volunteer) account to claim delivery tasks and book sessions.
          </p>
        )}

        {editingProfile && user && !user.roles.includes('admin') && (
          <form onSubmit={handleSaveProfile} className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Hyderabad Locality</label>
                <select
                  value={area}
                  onChange={(e) => setArea(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {HYDERABAD_AREA_NAMES.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Help Type</label>
                <div className="flex gap-1.5">
                  {VOLUNTEER_HELP_TYPES.map((ht) => (
                    <button
                      key={ht}
                      type="button"
                      onClick={() => setHelpTypes([ht])}
                      className={`flex-1 rounded-xl border py-2 text-xs font-semibold capitalize ${
                        helpTypes.includes(ht)
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-300 bg-white text-slate-700'
                      }`}
                    >
                      {ht}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <span className="mb-1 block text-xs font-semibold text-slate-700">Free Time Slots</span>
              <div className="flex flex-wrap gap-1.5">
                {VOLUNTEER_TIME_SLOTS.map((slot) => (
                  <button
                    key={slot.id}
                    type="button"
                    onClick={() => toggleSlot(slot.id)}
                    className={`rounded-lg border px-2 py-1 text-[11px] ${
                      freeSlots.includes(slot.id)
                        ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    {slot.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Skills (comma-separated)</label>
              <input
                type="text"
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
                placeholder="two_wheeler, sorting, teaching"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={adultConfirmed18Plus}
                onChange={(e) => setAdultConfirmed18Plus(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-emerald-600"
              />
              <span>I confirm I am 18 years or older.</span>
            </label>

            <button
              type="submit"
              disabled={savingProfile}
              className="w-full rounded-xl bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {savingProfile ? 'Saving…' : 'Save Volunteer Profile'}
            </button>
          </form>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl bg-red-50 p-3 text-xs text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {statusMsg && (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {isEnrolledVolunteer && (
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Truck className="h-4 w-4 text-emerald-600" />
              <h2 className="text-sm font-bold text-slate-900">
                Open Delivery Feed ({feedItems.length})
              </h2>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600">
              <input
                type="checkbox"
                checked={showAllFeed}
                onChange={(e) => setShowAllFeed(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600"
              />
              <span>Show all Hyderabad pickups</span>
            </label>
          </div>

          {!eligibleForDelivery ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
              Your profile is set to <strong>time</strong>-only volunteering. Switch help type to{' '}
              <strong>delivery</strong> or <strong>both</strong> above to claim pickup tasks.
            </div>
          ) : loadingFeed ? (
            <p className="text-xs text-slate-500">Checking open delivery tasks…</p>
          ) : feedItems.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-center text-xs text-slate-500">
              No pending volunteer pickups currently match <strong>{user?.area}</strong> and your free slots.
              Reserve a listing from the <strong>Matches</strong> tab as an approved Org, or toggle &ldquo;Show all
              Hyderabad pickups&rdquo;.
            </div>
          ) : (
            <div className="space-y-2.5">
              {feedItems.map((item) => (
                <article
                  key={item.request.id}
                  className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold capitalize text-emerald-700">
                          {item.listing.category} • Qty {item.listing.quantity}
                        </span>
                        {item.areaMatch && (
                          <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800">
                            Area match ({item.distanceKm.toFixed(1)} km)
                          </span>
                        )}
                        {item.slotMatch && (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            Slot match
                          </span>
                        )}
                      </div>
                      <h3 className="mt-1.5 text-sm font-semibold text-slate-900">{item.listing.title}</h3>
                      <p className="mt-0.5 text-xs text-slate-600">
                        Pickup: <strong>{item.listing.area}</strong>
                        {item.listing.pickupSlot ? ` (${item.listing.pickupSlot})` : ''} → Deliver to{' '}
                        <strong>{item.organisation.name}</strong> ({item.organisation.area})
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        Exact donor street address stays hidden until you claim this pickup.
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={claimingId === item.request.id}
                      onClick={() => void handleClaimDelivery(item.request.id)}
                      className="shrink-0 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {claimingId === item.request.id ? 'Claiming…' : 'Claim Pickup'}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {myAcceptedDeliveries.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="text-sm font-bold text-slate-900">
            My Claimed Deliveries ({myAcceptedDeliveries.length})
          </h2>
          <div className="space-y-2.5">
            {myAcceptedDeliveries.map((d) => (
              <div key={d.request.id} className="rounded-2xl border border-emerald-200 bg-white p-3.5 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800">
                    <Package className="h-3.5 w-3.5" />
                    {d.listing.title}
                  </span>
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-800">
                    {d.request.status}
                  </span>
                </div>
                {d.donorPickupAddress && (
                  <p className="mt-2 rounded-lg bg-emerald-50 p-2 text-xs text-emerald-900">
                    <strong>Unlocked Donor Pickup Address:</strong> {d.donorPickupAddress}
                  </p>
                )}
                {d.organisation && (
                  <p className="mt-1.5 text-xs text-slate-600">
                    <strong>Drop-off:</strong> {d.organisation.name} — {d.organisation.address}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-2.5">
        <h2 className="text-sm font-bold text-slate-900">Hyderabad Volunteer Roster ({volunteers.length})</h2>
        {loading ? (
          <p className="text-xs text-slate-500">Loading volunteers…</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {volunteers.map((v) => (
              <div key={v.userId} className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">{v.name}</h3>
                  {v.isDemo && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                      DEMO
                    </span>
                  )}
                </div>
                <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                    {v.area}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Award className="h-3.5 w-3.5 text-amber-600" />
                    {v.hours}h
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-700">
                  Mode: <span className="font-medium capitalize">{v.helpTypes.join(', ')}</span>
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {v.freeSlots.map((s) => (
                    <span
                      key={s}
                      className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700"
                    >
                      <Clock className="h-2.5 w-2.5" />
                      {s}
                    </span>
                  ))}
                </div>
                {v.skills.length > 0 && (
                  <p className="mt-1.5 text-[11px] text-slate-500">Skills: {v.skills.join(', ')}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
