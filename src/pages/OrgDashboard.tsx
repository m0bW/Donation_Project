import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Building2, CheckCircle2, Clock, PlusCircle, XCircle } from 'lucide-react';
import { ALLOWED_CATEGORIES, HYDERABAD_AREA_NAMES, type AllowedCategory } from '../../shared/constants';
import type { Need, Organisation } from '../../shared/types';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function OrgDashboard() {
  const { user, organisations, refreshMe } = useAuth();
  const [allNeeds, setAllNeeds] = useState<Need[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Register org form
  const [orgName, setOrgName] = useState('');
  const [orgDesc, setOrgDesc] = useState('');
  const [orgArea, setOrgArea] = useState(HYDERABAD_AREA_NAMES[0]);
  const [orgAddress, setOrgAddress] = useState('');
  const [adultStaffConfirmed, setAdultStaffConfirmed] = useState(false);

  // Quick need form (enabled only if org is approved; Flow 3 adds Bedrock AI kit builder)
  const [needTitle, setNeedTitle] = useState('');
  const [needUrgency, setNeedUrgency] = useState<'low' | 'medium' | 'high'>('medium');
  const [itemCategory, setItemCategory] = useState<AllowedCategory>('stationery');
  const [itemTitle, setItemTitle] = useState('');
  const [itemQty, setItemQty] = useState(10);

  const loadNeeds = useCallback(async () => {
    const res = await api.listNeeds();
    setAllNeeds(res.needs);
  }, []);

  useEffect(() => {
    void loadNeeds();
  }, [loadNeeds]);

  const myOrg: Organisation | undefined = organisations[0];

  const handleRegisterOrg = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!adultStaffConfirmed) {
      setError('Only adult staff members may register an organisation.');
      return;
    }
    try {
      await api.registerOrganisation({
        name: orgName,
        description: orgDesc,
        area: orgArea,
        address: orgAddress,
        adultStaffConfirmed: true,
      });
      await refreshMe();
      setOrgName('');
      setOrgDesc('');
      setOrgAddress('');
      setSuccess('Organisation submitted! An admin must approve it before you can post needs.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register organisation');
    }
  };

  const handleCreateNeed = async (e: FormEvent) => {
    e.preventDefault();
    if (!myOrg) return;
    setError(null);
    setSuccess(null);
    try {
      await api.createNeed({
        orgId: myOrg.id,
        title: needTitle,
        urgency: needUrgency,
        items: [{ category: itemCategory, title: itemTitle, quantityWanted: itemQty }],
      });
      setNeedTitle('');
      setItemTitle('');
      await loadNeeds();
      setSuccess('Need published!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish need');
    }
  };

  if (!user) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
        Sign in with an <strong>organisation</strong> account (or switch to a demo org staff account in Local Switch)
        to register an orphanage/NGO and post needs.
      </div>
    );
  }

  if (!user.roles.includes('organisation')) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
        Your account does not have the <strong>organisation</strong> role. Enable it on the Account tab if you are an
        adult staff member of an orphanage or volunteer organisation.
      </div>
    );
  }

  const myNeeds = myOrg ? allNeeds.filter((n) => n.orgId === myOrg.id) : [];

  return (
    <div className="space-y-4">
      {!myOrg ? (
        <form onSubmit={handleRegisterOrg} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-emerald-600" />
            <h1 className="text-base font-bold text-slate-900">Register Organisation (Adult Staff Only)</h1>
          </div>
          <p className="text-xs text-slate-500">
            New organisations start as <strong>pending</strong> until verified and approved by an Admin.
          </p>

          <input
            type="text"
            required
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            placeholder="Organisation / Orphanage Name"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
          <textarea
            required
            rows={2}
            value={orgDesc}
            onChange={(e) => setOrgDesc(e.target.value)}
            placeholder="Short description of who you serve (no children's photos or ID numbers)"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <select
              value={orgArea}
              onChange={(e) => setOrgArea(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {HYDERABAD_AREA_NAMES.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              value={orgAddress}
              onChange={(e) => setOrgAddress(e.target.value)}
              placeholder="Verified Delivery Street Address"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <label className="flex items-start gap-2 rounded-xl bg-slate-50 p-2.5 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={adultStaffConfirmed}
              onChange={(e) => setAdultStaffConfirmed(e.target.checked)}
              className="mt-0.5"
            />
            <span>I confirm I am an authorised adult staff member of this organisation.</span>
          </label>

          <button
            type="submit"
            className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            Submit for Admin Approval
          </button>
        </form>
      ) : (
        <>
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h1 className="text-base font-bold text-slate-900">{myOrg.name}</h1>
                <p className="text-xs text-slate-500">
                  {myOrg.area} • {myOrg.address}
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${
                  myOrg.status === 'approved'
                    ? 'bg-emerald-100 text-emerald-800'
                    : myOrg.status === 'pending'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-red-100 text-red-700'
                }`}
              >
                {myOrg.status === 'approved' && <CheckCircle2 className="h-3.5 w-3.5" />}
                {myOrg.status === 'pending' && <Clock className="h-3.5 w-3.5" />}
                {myOrg.status === 'rejected' && <XCircle className="h-3.5 w-3.5" />}
                {myOrg.status}
              </span>
            </div>

            {myOrg.status !== 'approved' && (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <strong>Posting Locked:</strong> Unapproved organisations cannot post needs or request listings.
                {myOrg.rejectionReason ? ` Reason: ${myOrg.rejectionReason}` : ' Switch to Local Admin to approve.'}
              </div>
            )}
          </div>

          <form
            onSubmit={handleCreateNeed}
            className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Post a Need</h2>
              <span className="text-[11px] text-slate-500">AI Kit Builder lands in Flow 3</span>
            </div>
            <input
              type="text"
              required
              disabled={myOrg.status !== 'approved'}
              value={needTitle}
              onChange={(e) => setNeedTitle(e.target.value)}
              placeholder="e.g. School kits for 15 children"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                disabled={myOrg.status !== 'approved'}
                value={needUrgency}
                onChange={(e) => setNeedUrgency(e.target.value as 'low' | 'medium' | 'high')}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:bg-slate-100"
              >
                <option value="low">Low urgency</option>
                <option value="medium">Medium urgency</option>
                <option value="high">High urgency</option>
              </select>
              <select
                disabled={myOrg.status !== 'approved'}
                value={itemCategory}
                onChange={(e) => setItemCategory(e.target.value as AllowedCategory)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs capitalize disabled:bg-slate-100"
              >
                {ALLOWED_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                required
                disabled={myOrg.status !== 'approved'}
                value={itemTitle}
                onChange={(e) => setItemTitle(e.target.value)}
                placeholder="Item name (e.g. Notebooks)"
                className="col-span-2 rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-100"
              />
              <input
                type="number"
                min={1}
                max={500}
                required
                disabled={myOrg.status !== 'approved'}
                value={itemQty}
                onChange={(e) => setItemQty(Number(e.target.value))}
                className="rounded-xl border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={myOrg.status !== 'approved'}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <PlusCircle className="h-4 w-4" />
              Publish Need
            </button>
          </form>

          <section className="space-y-2">
            <h2 className="text-sm font-bold text-slate-900">Your Organisation Needs ({myNeeds.length})</h2>
            {myNeeds.map((n) => (
              <div key={n.id} className="rounded-2xl border border-slate-200 bg-white p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">{n.title}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] uppercase text-slate-700">
                    {n.urgency}
                  </span>
                </div>
              </div>
            ))}
          </section>
        </>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl bg-red-50 p-3 text-xs text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-700">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}
    </div>
  );
}
