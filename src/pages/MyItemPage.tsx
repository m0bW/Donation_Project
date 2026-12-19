import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ALLOWED_CATEGORIES, CONDITION_LABELS, ITEM_CONDITIONS, VOLUNTEER_TIME_SLOTS, type AllowedCategory, type ItemCondition } from '../../shared/constants';
import type { PublicListing, RequestDetailView } from '../../shared/types';
import { ListingCard } from '../components/cards';
import { Button, ButtonLink, Field, Notice, PageHeader, Panel, Spinner, TextLink, inputClass } from '../components/ui';
import { useT } from '../i18n';
import { api } from '../lib/api';

/** Item 3: a donor's own item: edit it before anyone reserves it, withdraw it before pickup. */
export function MyItemPage() {
  const { id = '' } = useParams();
  const t = useT();
  const navigate = useNavigate();
  const [listing, setListing] = useState<(PublicListing & { addressPrivate?: string }) | null | undefined>(undefined);
  const [request, setRequest] = useState<RequestDetailView | null>(null);
  const [form, setForm] = useState<Record<string, string | number>>({});
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState<'save' | 'withdraw' | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    Promise.all([api.myListings(), api.listRequests().catch(() => ({ requests: [] as RequestDetailView[] }))]).then(([l, r]) => {
      const found = l.listings.find((x) => x.id === id) as (PublicListing & { addressPrivate?: string }) | undefined;
      setListing(found ?? null);
      if (found) {
        setForm({
          title: found.title,
          description: found.description,
          quantity: found.quantity,
          category: found.category,
          condition: found.condition,
          pickupSlot: found.pickupSlot ?? 'sat_am',
          deliveryPreference: found.deliveryPreference ?? 'volunteer',
        });
      }
      setRequest(r.requests.find((x) => x.listingId === id && !['cancelled'].includes(x.status)) ?? null);
    });
  }, [id]);

  if (listing === undefined) return <Spinner label="…" />;
  if (listing === null) {
    return (
      <>
        <PageHeader title="Item not found" />
        <ButtonLink to="/donor">Back to giving</ButtonLink>
      </>
    );
  }

  const set = (k: string, v: string | number) => setForm((f) => ({ ...f, [k]: v }));
  const editable = listing.status === 'available';
  const withdrawable = listing.status === 'available' || (listing.status === 'reserved' && request?.status !== 'picked_up');

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('save');
    setMsg(null);
    try {
      const res = await api.updateListing(listing.id, {
        title: String(form.title),
        description: String(form.description),
        quantity: Number(form.quantity),
        category: form.category as AllowedCategory,
        condition: form.condition as ItemCondition,
        pickupSlot: String(form.pickupSlot),
        deliveryPreference: form.deliveryPreference as 'donor' | 'volunteer',
      });
      setListing(res.listing);
      setMsg({ tone: 'success', text: 'Saved.' });
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Could not save.' });
    } finally {
      setBusy(null);
    }
  };

  const withdraw = async () => {
    setBusy('withdraw');
    try {
      await api.withdrawListing(listing.id);
      navigate('/donor');
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : 'Could not withdraw.' });
      setBusy(null);
    }
  };

  const STATUS_TEXT: Record<string, string> = {
    available: 'Listed. Homes nearby can see it and reserve it.',
    reserved: 'A home reserved it. See the delivery for the next step.',
    donated: 'Delivered. Thank you!',
    removed: listing.removedReason === 'withdrawn' ? 'You withdrew this item.' : 'The Cape of Care team removed this item.',
    draft: 'Not listed yet.',
  };

  return (
    <>
      <PageHeader title={listing.title} description={STATUS_TEXT[listing.status]} />
      <div className="grid grid-cols-1 gap-x-12 gap-y-8 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className="space-y-4">
          <ListingCard listing={listing} showStatus />
          {request && (
            <ButtonLink to={`/requests/${request.id}`} className="w-full">
              Open the delivery
            </ButtonLink>
          )}
          {listing.status === 'available' && (
            <p className="text-[15px]">
              <TextLink to={`/matches?listing=${listing.id}`}>Homes that need it</TextLink>
            </p>
          )}
        </aside>

        <div className="min-w-0 space-y-6">
          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
          {editable ? (
            <form onSubmit={save}>
              <Panel title={t('action.edit')}>
                <div className="space-y-4">
                  <Field label="Title" htmlFor="it-title">
                    <input id="it-title" required minLength={3} maxLength={100} className={inputClass} value={String(form.title)} onChange={(e) => set('title', e.target.value)} />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Category" htmlFor="it-cat">
                      <select id="it-cat" className={inputClass} value={String(form.category)} onChange={(e) => set('category', e.target.value)}>
                        {ALLOWED_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {t(`cat.${c}`)}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Condition" htmlFor="it-cond">
                      <select id="it-cond" className={inputClass} value={String(form.condition)} onChange={(e) => set('condition', e.target.value)}>
                        {ITEM_CONDITIONS.map((c) => (
                          <option key={c} value={c}>
                            {CONDITION_LABELS[c]}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="How many" htmlFor="it-qty">
                      <input id="it-qty" type="number" min={1} max={200} required className={inputClass} value={Number(form.quantity)} onChange={(e) => set('quantity', Number(e.target.value))} />
                    </Field>
                  </div>
                  <Field label="Description" htmlFor="it-desc">
                    <textarea id="it-desc" rows={3} required minLength={5} maxLength={500} className={inputClass} value={String(form.description)} onChange={(e) => set('description', e.target.value)} />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="How will it reach the home?" htmlFor="it-del">
                      <select id="it-del" className={inputClass} value={String(form.deliveryPreference)} onChange={(e) => set('deliveryPreference', e.target.value)}>
                        <option value="volunteer">Send a volunteer to collect it</option>
                        <option value="donor">I'll drop it off myself</option>
                      </select>
                    </Field>
                    <Field label="Good time to collect" htmlFor="it-slot">
                      <select id="it-slot" className={inputClass} value={String(form.pickupSlot)} onChange={(e) => set('pickupSlot', e.target.value)}>
                        {VOLUNTEER_TIME_SLOTS.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <Button type="submit" loading={busy === 'save'}>
                    {t('action.save')}
                  </Button>
                </div>
              </Panel>
            </form>
          ) : (
            listing.status === 'reserved' && <Notice tone="info">A home has reserved this item, so it can't be edited. You can still withdraw it until it is collected.</Notice>
          )}

          {withdrawable && (
            <Panel tone="quiet" title={t('action.withdraw')}>
              <p className="mb-3 text-[15px] text-ink-700">
                {listing.status === 'reserved'
                  ? 'The home and any volunteer will be told, and the delivery is cancelled.'
                  : 'It disappears from Cape of Care. You can list it again later.'}
              </p>
              {confirming ? (
                <div className="flex flex-wrap gap-2">
                  <Button variant="danger" loading={busy === 'withdraw'} onClick={withdraw}>
                    Yes, withdraw it
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirming(false)}>
                    {t('action.cancel')}
                  </Button>
                </div>
              ) : (
                <Button variant="danger" onClick={() => setConfirming(true)}>
                  {t('action.withdraw')}
                </Button>
              )}
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
