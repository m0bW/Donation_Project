import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, RotateCcw, ShieldCheck, Trash2, XCircle } from 'lucide-react';
import type { Organisation, PublicListing } from '../../shared/types';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function AdminPage() {
  const { user } = useAuth();
  const [orgs, setOrgs] = useState<Organisation[]>([]);
  const [listings, setListings] = useState<PublicListing[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const [oRes, lRes] = await Promise.all([api.listOrganisations(), api.listListings()]);
    setOrgs(oRes.organisations);
    setListings(lRes.listings);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!user?.roles.includes('admin')) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-800">
        <strong>Admin Only:</strong> You do not have admin privileges. Nobody can self-assign the admin role.
      </div>
    );
  }

  const handleReview = async (orgId: string, status: 'approved' | 'rejected') => {
    setError(null);
    setStatusMsg(null);
    try {
      await api.reviewOrganisation(orgId, {
        status,
        rejectionReason: status === 'rejected' ? 'Needs additional verification details' : undefined,
      });
      await loadData();
      setStatusMsg(`Organisation marked ${status}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review failed');
    }
  };

  const handleRemoveListing = async (listingId: string) => {
    setError(null);
    setStatusMsg(null);
    try {
      await api.removeListing(listingId);
      await loadData();
      setStatusMsg('Listing removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove listing');
    }
  };

  const handleResetSeed = async () => {
    setError(null);
    setStatusMsg(null);
    try {
      const res = await api.resetDemoSeed();
      await loadData();
      setStatusMsg(
        `Hyderabad demo seed restored: ${res.counts.organisations} orgs, ${res.counts.needs} needs, ${res.counts.listings} listings, ${res.counts.volunteers} volunteers.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-emerald-600" />
          <div>
            <h1 className="text-base font-bold text-slate-900">Admin Verification & Moderation</h1>
            <p className="text-[11px] text-slate-500">Approve organisations, remove unsafe listings, reset demo seed.</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleResetSeed()}
          className="inline-flex items-center gap-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Seed
        </button>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-xl bg-red-50 p-3 text-xs text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <section className="space-y-2.5">
        <h2 className="text-sm font-bold text-slate-900">Organisation Approvals ({orgs.length})</h2>
        {orgs.map((org) => (
          <div key={org.id} className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5">
                  <h3 className="text-sm font-semibold text-slate-900">{org.name}</h3>
                  {org.isDemo && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                      DEMO
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  {org.area} • {org.address}
                </p>
                {org.description && <p className="mt-1 text-xs text-slate-600">{org.description}</p>}
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                  org.status === 'approved'
                    ? 'bg-emerald-100 text-emerald-800'
                    : org.status === 'pending'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-red-100 text-red-700'
                }`}
              >
                {org.status}
              </span>
            </div>

            <div className="mt-3 flex gap-2">
              <button
                type="button"
                disabled={org.status === 'approved'}
                onClick={() => void handleReview(org.id, 'approved')}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Approve
              </button>
              <button
                type="button"
                disabled={org.status === 'rejected'}
                onClick={() => void handleReview(org.id, 'rejected')}
                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-40"
              >
                <XCircle className="h-3.5 w-3.5" />
                Reject
              </button>
            </div>
          </div>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-bold text-slate-900">Content Moderation — Listings ({listings.length})</h2>
        {listings.map((l) => (
          <div
            key={l.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs"
          >
            <div>
              <p className="font-semibold text-slate-900">
                {l.title}{' '}
                <span className="font-normal text-slate-500">
                  ({l.category} • {l.status})
                </span>
              </p>
              <p className="text-[11px] text-slate-500">{l.area}</p>
            </div>
            {l.status !== 'removed' && (
              <button
                type="button"
                onClick={() => void handleRemoveListing(l.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
              >
                <Trash2 className="h-3 w-3" />
                Remove
              </button>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
