import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Building2, Plus, Sparkles, Trash2 } from 'lucide-react';
import {
  ALLOWED_CATEGORIES,
  CATEGORY_LABELS,
  MAX_KIT_ITEMS,
  NEED_PRIORITIES,
  NEED_PRIORITY_RANK,
  type AllowedCategory,
} from '../../shared/constants';
import { Navigate } from 'react-router-dom';
import { createNeedSchema } from '../../shared/schemas';
import type { Need, NeedItem, NeedUrgency, Organisation } from '../../shared/types';
import { ActiveRequestsSection } from '../components/ActiveRequestsSection';
import { PinPicker } from '../components/PinPicker';
import { VoiceNeedInput } from '../components/VoiceNeedInput';
import { OrgSessionsSection, VolunteerRequestsPanel } from '../components/OrgPhase9';
import {
  Badge,
  Button,
  CategoryGlyph,
  Spinner,
  EmptyState,
  Field,
  Notice,
  PageHeader,
  Panel,
  SetuBar,
  TextLink,
  ToggleChip,
  UrgencyBadge,
  inputClass,
} from '../components/ui';
import { api, type OfferView, NEEDS_AWS_UPGRADE } from '../lib/api';
import { useT } from '../i18n';
import { useAuth } from '../lib/auth';

interface KitRow {
  key: string;
  category: AllowedCategory;
  title: string;
  quantityWanted: number;
}

const EXAMPLES = ['School kits for 15 children', 'Winter blankets for 20 kids', 'Dining plates and tumblers for 40 children'];
let rowSeq = 0;
const newRow = (r: Partial<KitRow> = {}): KitRow => ({
  key: `row-${++rowSeq}`,
  category: 'stationery',
  title: '',
  quantityWanted: 10,
  ...r,
});

function StatusBadge({ status }: { status: Organisation['status'] }) {
  if (status === 'approved') return <Badge tone="neem">Approved organisation</Badge>;
  if (status === 'pending') return <Badge tone="haldi">Waiting for admin approval</Badge>;
  return <Badge tone="manjistha">Rejected</Badge>;
}

function KitBuilder({ org, onPublished }: { org: Organisation; onPublished: () => Promise<void> }) {
  const t = useT();
  const approved = org.status === 'approved';
  const [sentence, setSentence] = useState('');
  const [rows, setRows] = useState<KitRow[] | null>(null);
  const [title, setTitle] = useState('');
  const [urgency, setUrgency] = useState<NeedUrgency>('medium');
  // Once the home picks a priority itself, the AI's suggestion no longer replaces it.
  const [priorityPicked, setPriorityPicked] = useState(false);
  const [aiAssisted, setAiAssisted] = useState(false);
  const [note, setNote] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const draft = async (e?: FormEvent) => {
    e?.preventDefault();
    setError(null);
    setNote(null);
    setDrafting(true);
    try {
      const res = await api.proposeNeedKit({ orgId: org.id, sentence });
      if (res.ok) {
        setRows(res.proposal.items.map((i) => newRow(i)));
        setTitle(res.proposal.title);
        if (!priorityPicked) setUrgency(res.proposal.urgency);
        setAiAssisted(true);
        setNote({ tone: 'success', text: `${res.proposal.items.length} items proposed. Change anything before publishing.` });
      } else {
        setRows([newRow()]);
        setTitle(sentence);
        setAiAssisted(false);
        setNote({ tone: 'warning', text: res.message });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not draft items.');
    } finally {
      setDrafting(false);
    }
  };

  const updateRow = (key: string, patch: Partial<KitRow>) =>
    setRows((rs) => rs?.map((r) => (r.key === key ? { ...r, ...patch } : r)) ?? null);

  const publish = async () => {
    if (!rows) return;
    setError(null);
    const payload = {
      orgId: org.id,
      title,
      urgency,
      aiAssisted,
      items: rows.map(({ category, title: t, quantityWanted }) => ({ category, title: t, quantityWanted })),
    };
    const check = createNeedSchema.safeParse(payload);
    if (!check.success) {
      setError(check.error.issues[0]?.message ?? 'Check the items.');
      return;
    }
    setPublishing(true);
    try {
      const res = await api.createNeed(payload);
      setRows(null);
      setSentence('');
      setTitle('');
      setUrgency('medium');
      setPriorityPicked(false);
      setNote({
        tone: 'success',
        text: res.alerted ? t('org.alerted', { n: res.alerted }) : 'Need published. Donors can see it now.',
      });
      await onPublished();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish the need.');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <Panel
      title={t('org.postNeed')}
      description="Describe it in one sentence. The app proposes items from the six allowed categories."
    >
      {!approved && (
        <Notice tone="warning" title="Posting is locked" className="mb-4">
          {org.status === 'rejected'
            ? `This organisation was rejected${org.rejectionReason ? `: ${org.rejectionReason}` : '.'}`
            : 'An admin must approve your organisation before you can post needs.'}
        </Notice>
      )}

      <form onSubmit={draft} className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="kit-sentence" className="sr-only">
          Describe the need
        </label>
        <input
          id="kit-sentence"
          className={inputClass}
          placeholder="e.g. School kits for 15 children"
          value={sentence}
          onChange={(e) => setSentence(e.target.value)}
          disabled={!approved || drafting}
          maxLength={240}
        />
        <Button type="submit" disabled={!approved || sentence.trim().length < 6} loading={drafting}>
          <Sparkles className="h-4 w-4" aria-hidden />
          Propose items
        </Button>
      </form>
      {approved && NEEDS_AWS_UPGRADE && <p className="mt-2 text-sm text-ink-600">{t('upgrade.ai')}</p>}
      {approved && (
        <div className="mt-3">
          <VoiceNeedInput orgId={org.id} disabled={drafting} onText={(text) => setSentence(text.slice(0, 240))} />
        </div>
      )}
      {approved && (
        <fieldset className="mt-5">
          <legend className="type-compact mb-2 text-[15px] text-ink-800">{t('priority.ask')}</legend>
          <div className="flex flex-wrap gap-2">
            {NEED_PRIORITIES.map((p) => (
              <ToggleChip key={p} active={urgency === p} onClick={() => { setUrgency(p); setPriorityPicked(true); }}>
                {t(`urgency.${p}`)}
              </ToggleChip>
            ))}
          </div>
          <p className="mt-2 text-sm text-ink-500">{t(`priority.hint.${urgency}`)}</p>
        </fieldset>
      )}
      {approved && !rows && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-ink-500">Try:</span>
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => setSentence(ex)}
              className="rounded-[var(--radius-control)] border border-wash-300 bg-white px-3 py-1.5 text-ink-700 hover:border-neel-300"
            >
              {ex}
            </button>
          ))}
          <button type="button" onClick={() => { setRows([newRow()]); setAiAssisted(false); }} className="text-neel-700 underline-offset-2 hover:underline">
            or add items yourself
          </button>
        </div>
      )}

      {note && <Notice tone={note.tone} className="mt-4">{note.text}</Notice>}

      {rows && (
        <div className="mt-5 space-y-4 border-t border-wash-200 pt-5">
          <Field label="Need title" htmlFor="need-title">
            <input id="need-title" className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} />
          </Field>

          <div>
            <div className="mb-2 hidden grid-cols-[10rem_minmax(0,1fr)_6rem_2.75rem] gap-2 px-1 text-xs font-semibold text-ink-500 md:grid">
              <span>Category</span>
              <span>Item</span>
              <span>Wanted</span>
              <span className="sr-only">Remove</span>
            </div>
            <ul className="space-y-3 md:space-y-2">
              {rows.map((r, i) => (
                <li
                  key={r.key}
                  className="grid grid-cols-[minmax(0,1fr)_6rem] gap-2 rounded-[var(--radius-control)] bg-wash-50 p-3 md:grid-cols-[10rem_minmax(0,1fr)_6rem_2.75rem] md:items-center md:rounded-none md:bg-transparent md:p-0"
                >
                  <select
                    aria-label={`Category for item ${i + 1}`}
                    className={inputClass}
                    value={r.category}
                    onChange={(e) => updateRow(r.key, { category: e.target.value as AllowedCategory })}
                  >
                    {ALLOWED_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {CATEGORY_LABELS[c]}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label={`Item ${i + 1}`}
                    className={`${inputClass} col-span-2 row-start-2 md:col-span-1 md:row-start-auto`}
                    value={r.title}
                    placeholder="Item name"
                    onChange={(e) => updateRow(r.key, { title: e.target.value })}
                  />
                  <input
                    aria-label={`Quantity wanted for item ${i + 1}`}
                    type="number"
                    min={1}
                    max={500}
                    className={`${inputClass} row-start-1 col-start-2 md:col-start-auto md:row-start-auto`}
                    value={r.quantityWanted}
                    onChange={(e) => updateRow(r.key, { quantityWanted: Number(e.target.value) })}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove item ${i + 1}`}
                    className="col-span-2 justify-self-end md:col-span-1"
                    onClick={() => setRows((rs) => (rs && rs.length > 1 ? rs.filter((x) => x.key !== r.key) : rs))}
                    disabled={rows.length === 1}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                    <span className="md:sr-only">Remove</span>
                  </Button>
                </li>
              ))}
            </ul>
            <Button
              variant="ghost"
              size="sm"
              className="mt-2 -ml-2"
              onClick={() => setRows((rs) => [...(rs ?? []), newRow()])}
              disabled={rows.length >= MAX_KIT_ITEMS + 4}
            >
              <Plus className="h-4 w-4" aria-hidden />
              Add item
            </Button>
          </div>

          {error && <Notice tone="error">{error}</Notice>}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={() => { setRows(null); setNote(null); }}>
              Discard
            </Button>
            <Button size="lg" onClick={publish} loading={publishing}>
              Publish need
            </Button>
          </div>
        </div>
      )}
      {!rows && error && <Notice tone="error" className="mt-4">{error}</Notice>}
    </Panel>
  );
}

function EditableItem({ item, canEdit, onSaved }: { item: NeedItem; canEdit: boolean; onSaved: (i: NeedItem) => void }) {
  const [qty, setQty] = useState(item.quantityWanted);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = qty !== item.quantityWanted;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.updateNeedItem(item.id, { quantityWanted: qty });
      onSaved(res.needItem);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-ink-800">
          <CategoryGlyph category={item.category} className="h-4 w-4 shrink-0 text-ink-500" />
          <span className="truncate">{item.title}</span>
        </span>
        {canEdit && (
          <span className="flex items-center gap-2">
            <label className="type-compact text-sm text-ink-500" htmlFor={`qty-${item.id}`}>
              Wanted<span className="sr-only"> for {item.title}</span>
            </label>
            <input
              id={`qty-${item.id}`}
              type="number"
              min={1}
              max={500}
              value={qty}
              onChange={(e) => setQty(Number(e.target.value))}
              className="h-9 w-20 rounded-[var(--radius-control)] border border-wash-300 bg-white px-2 text-[15px] focus:border-neel-600 focus:outline-none"
            />
            {dirty && (
              <Button size="sm" onClick={save} loading={busy}>
                Save
              </Button>
            )}
          </span>
        )}
      </div>
      <SetuBar item={item} />
      {canEdit && item.quantityWanted > Math.max(item.quantityPledged, item.quantityReceived) && (
        <TextLink to={`/matches?needItem=${item.id}`} className="inline-block text-[15px]">
          Find items for this
        </TextLink>
      )}
      {error && <p className="text-xs text-manjistha-700">{error}</p>}
    </li>
  );
}

/** Change the priority of a need that is already posted. */
function NeedPrioritySelect({ need, onChanged }: { need: Need; onChanged: () => Promise<void> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const change = async (urgency: NeedUrgency) => {
    setBusy(true);
    setNote(null);
    try {
      const res = await api.setNeedPriority(need.id, urgency);
      setNote({ tone: 'success', text: res.alerted ? t('priority.alerted', { n: res.alerted }) : t('priority.saved') });
      await onChanged();
    } catch (err) {
      setNote({ tone: 'error', text: err instanceof Error ? err.message : 'Could not change the priority.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="type-compact text-sm text-ink-500" htmlFor={`priority-${need.id}`}>
        {t('priority.label')}
        <span className="sr-only"> for {need.title}</span>
      </label>
      <select
        id={`priority-${need.id}`}
        className="h-9 rounded-[var(--radius-control)] border border-wash-300 bg-white px-2 text-[15px] focus:border-neel-600 focus:outline-none"
        value={need.urgency}
        disabled={busy}
        onChange={(e) => void change(e.target.value as NeedUrgency)}
      >
        {NEED_PRIORITIES.map((p) => (
          <option key={p} value={p}>
            {t(`urgency.${p}`)}
          </option>
        ))}
      </select>
      {note && (
        <span role={note.tone === 'error' ? 'alert' : 'status'} className={`text-sm ${note.tone === 'error' ? 'text-manjistha-700' : 'text-ink-700'}`}>
          {note.text}
        </span>
      )}
    </div>
  );
}

export function OrgDashboard() {
  const t = useT();
  const { user, organisations, loading: authLoading } = useAuth();
  const [needs, setNeeds] = useState<Need[]>([]);
  const [items, setItems] = useState<NeedItem[]>([]);

  const load = useCallback(async () => {
    const res = await api.listNeeds();
    setNeeds(res.needs);
    setItems(res.needItems);
  }, []);

  useEffect(() => {
    void load();
  }, [load, user?.id]);

  // No home on this account yet: the one-form registration page handles every case
  // (signed out, signed in without the role, or role on but no home).
  const org = organisations[0];
  if (authLoading) return <Spinner label="…" />;
  if (!user || !user.roles.includes('organisation') || !org) return <Navigate to="/register-home" replace />;

  // Open needs first, most urgent at the top.
  const myNeeds = needs
    .filter((n) => n.orgId === org.id)
    .sort(
      (a, b) =>
        Number(a.status !== 'open') - Number(b.status !== 'open') || NEED_PRIORITY_RANK[a.urgency] - NEED_PRIORITY_RANK[b.urgency],
    );

  return (
    <>
      <PageHeader
        eyebrow={<StatusBadge status={org.status} />}
        title={org.name}
        description={`${org.area}, Hyderabad. ${org.description ?? ''}`}
      />

      <div className="grid grid-cols-1 gap-6 lg:gap-8 2xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="space-y-6">
          <OffersPanel onChanged={load} />
          <KitBuilder org={org} onPublished={load} />
          <PinPicker kind="home" orgId={org.id} pin={org.pin} address={org.address} fallback={{ lat: org.lat, lng: org.lng }} />
        </div>

        <Panel title={t('org.yourNeeds')} description={myNeeds.length ? `${myNeeds.length} posted` : undefined}>
          {myNeeds.length === 0 ? (
            <EmptyState title="No needs posted yet">
              {org.status === 'approved' ? 'Describe your first need on the left.' : 'You can post once an admin approves you.'}
            </EmptyState>
          ) : (
            <ul className="grid gap-x-10 gap-y-6 lg:grid-cols-2 2xl:grid-cols-1">
              {myNeeds.map((n) => (
                <li key={n.id} className="border-t border-wash-200 pt-5 first:border-0 first:pt-0 lg:[&:nth-child(2)]:border-0 lg:[&:nth-child(2)]:pt-0 2xl:[&:nth-child(2)]:border-t 2xl:[&:nth-child(2)]:pt-5">
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <h3 className="type-heading text-lg leading-snug">{n.title}</h3>
                    <span className="flex shrink-0 gap-1">
                      {n.aiAssisted && (
                        <Badge tone="haldi">Kit drafted with AI</Badge>
                      )}
                      <UrgencyBadge urgency={n.urgency} />
                    </span>
                  </div>
                  <ul className="space-y-4">
                    {items
                      .filter((i) => i.needId === n.id)
                      .map((i) => (
                        <EditableItem
                          key={i.id}
                          item={i}
                          canEdit={org.status === 'approved'}
                          onSaved={(updated) => setItems((all) => all.map((x) => (x.id === updated.id ? updated : x)))}
                        />
                      ))}
                  </ul>
                  {org.status === 'approved' && n.status !== 'fulfilled' && (
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      {n.status === 'open' && <NeedPrioritySelect need={n} onChanged={load} />}
                      {n.status === 'closed' && <Badge>Closed: hidden from donors</Badge>}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          await (n.status === 'closed' ? api.reopenNeed(n.id) : api.closeNeed(n.id));
                          await load();
                        }}
                      >
                        {n.status === 'closed' ? 'Reopen this need' : "Close this need (we don't need it now)"}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div className="mt-12 grid grid-cols-1 gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0">
          <OrgSessionsSection org={org} />
        </div>
        <aside className="space-y-8">
          <ActiveRequestsSection title="Items on their way" />
          <div id="volunteers" className="scroll-mt-24">
            <VolunteerRequestsPanel org={org} />
          </div>
        </aside>
      </div>

      <p className="mt-6 flex items-center gap-2 text-xs text-ink-500">
        <Building2 className="h-4 w-4" aria-hidden />
        Delivery address on file: {org.address}
      </p>
    </>
  );
}

/** Item 2: items donors offered with "I can give this", waiting for this home to accept. */
function OffersPanel({ onChanged }: { onChanged: () => Promise<void> }) {
  const t = useT();
  const [offers, setOffers] = useState<OfferView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    api
      .listOffers()
      .then((r) => setOffers(r.offers))
      .catch(() => setOffers([]));
  }, []);
  useEffect(reload, [reload]);
  if (offers.length === 0) return null;

  const respond = async (listingId: string, accept: boolean) => {
    setBusy(listingId);
    setError(null);
    try {
      await api.respondToOffer(listingId, accept);
      reload();
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel title={t('org.offers')} description="Donors chose your home for these items.">
      {error && <Notice tone="error" className="mb-3">{error}</Notice>}
      <ul className="space-y-3">
        {offers.map((o) => (
          <li key={o.listing.id} className="flex flex-col gap-3 rounded-[var(--radius-control)] bg-wash-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-semibold">
                {o.donorName}: {o.listing.quantity} × {o.listing.title}
              </p>
              <p className="text-sm text-ink-500">
                For "{o.needItem.title}". {o.listing.deliveryPreference === 'donor' ? 'They will bring it.' : 'A volunteer will collect it.'}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button size="sm" loading={busy === o.listing.id} onClick={() => respond(o.listing.id, true)}>
                Accept
              </Button>
              <Button size="sm" variant="secondary" disabled={busy === o.listing.id} onClick={() => respond(o.listing.id, false)}>
                Decline
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
