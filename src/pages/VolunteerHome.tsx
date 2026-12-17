import { useEffect, useState } from 'react';
import { Award, Clock, MapPin, ShieldCheck } from 'lucide-react';
import { api, type VolunteerPublicSummary } from '../lib/api';
import { useAuth } from '../lib/auth';

export function VolunteerHome() {
  const { user, volunteerProfile } = useAuth();
  const [volunteers, setVolunteers] = useState<VolunteerPublicSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .listVolunteers()
      .then((res) => setVolunteers(res.volunteers))
      .finally(() => setLoading(false));
  }, []);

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

        {user && volunteerProfile ? (
          <div className="mt-3 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-900">
            <p className="font-semibold">
              Active Volunteer Profile • {volunteerProfile.adultConfirmed18Plus ? '18+ Attested' : 'Pending 18+'}
            </p>
            <p className="mt-1">
              Help types: <strong className="capitalize">{volunteerProfile.helpTypes.join(', ')}</strong> • Slots:{' '}
              {volunteerProfile.freeSlots.join(', ')} • Confirmed hours: <strong>{volunteerProfile.hours}h</strong>
            </p>
          </div>
        ) : (
          <p className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
            Sign in with a Volunteer (or Donor + Volunteer) account to claim delivery tasks in Flow 5 and book
            sessions.
          </p>
        )}
      </div>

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
