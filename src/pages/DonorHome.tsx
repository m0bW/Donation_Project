import { useEffect, useState } from 'react';
import { Camera, MapPin, Package } from 'lucide-react';
import type { Need, NeedItem, Organisation, PublicListing } from '../../shared/types';
import { api } from '../lib/api';

export function DonorHome() {
  const [listings, setListings] = useState<PublicListing[]>([]);
  const [needs, setNeeds] = useState<Need[]>([]);
  const [needItems, setNeedItems] = useState<NeedItem[]>([]);
  const [orgs, setOrgs] = useState<Organisation[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([api.listListings(), api.listNeeds(), api.listOrganisations()])
      .then(([lRes, nRes, oRes]) => {
        setListings(lRes.listings);
        setNeeds(nRes.needs);
        setNeedItems(nRes.needItems);
        setOrgs(oRes.organisations);
      })
      .finally(() => setLoading(false));
  }, []);

  const orgNameById = new Map(orgs.map((o) => [o.id, o.name]));

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-700 p-4 text-white shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold">Give Unused Items in Hyderabad</h1>
            <p className="mt-1 text-xs text-emerald-50">
              Clothes, books, toys, stationery, blankets & utensils only. Verified orphanages & 18+ volunteers.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-xl bg-white/15 px-2.5 py-1.5 text-[11px] font-semibold">
            <Camera className="h-3.5 w-3.5" />
            AI Photo Listing (Flow 2)
          </span>
        </div>
      </div>

      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Available Donor Listings ({listings.length})</h2>
          <span className="text-[11px] text-slate-500">Exact addresses hidden</span>
        </div>

        {loading ? (
          <p className="text-xs text-slate-500">Loading Hyderabad listings…</p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {listings.map((item) => (
              <article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold capitalize text-emerald-700">
                    {item.category}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {item.isDemo && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        DEMO
                      </span>
                    )}
                    <span className="text-[11px] font-medium text-slate-500 capitalize">
                      {item.condition.replace('_', ' ')} • Qty {item.quantity}
                    </span>
                  </div>
                </div>
                <h3 className="mt-2 text-sm font-semibold text-slate-900">{item.title}</h3>
                <p className="mt-1 line-clamp-2 text-xs text-slate-600">{item.description}</p>
                <div className="mt-2.5 flex items-center gap-1 text-[11px] text-slate-500">
                  <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                  <span>{item.area}, Hyderabad</span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-2.5">
        <h2 className="text-sm font-bold text-slate-900">Verified Organisation Needs ({needs.length})</h2>
        <div className="space-y-2.5">
          {needs.map((need) => {
            const items = needItems.filter((ni) => ni.needId === need.id);
            return (
              <div key={need.id} className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-semibold text-emerald-700">
                      {orgNameById.get(need.orgId) ?? 'Verified Organisation'}
                    </p>
                    <h3 className="text-sm font-semibold text-slate-900">{need.title}</h3>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      need.urgency === 'high'
                        ? 'bg-red-100 text-red-700'
                        : need.urgency === 'medium'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {need.urgency}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {items.map((ni) => (
                    <span
                      key={ni.id}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[11px] text-slate-700"
                    >
                      <Package className="h-3 w-3 text-slate-500" />
                      {ni.title} ({ni.quantityReceived}/{ni.quantityWanted})
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
