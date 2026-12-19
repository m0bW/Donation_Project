import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ImagePlus, ShieldCheck } from 'lucide-react';
import { useT } from '../i18n';
import {
  ALLOWED_CATEGORIES,
  ALLOWED_IMAGE_MIME_TYPES,
  CATEGORY_LABELS,
  CONDITION_LABELS,
  ITEM_CONDITIONS,
  MAX_IMAGE_BYTES,
  VOLUNTEER_TIME_SLOTS,
  type AllowedCategory,
  type ItemCondition,
} from '../../shared/constants';
import { listingDraftSchema } from '../../shared/schemas';
import type { ModerationReason } from '../../shared/safety';
import {
  Badge,
  Button,
  ButtonLink,
  Field,
  Notice,
  PageHeader,
  Panel,
  cx,
  inputClass,
} from '../components/ui';
import { AI_NOTE, ApiError, api, fileToDataUrl } from '../lib/api';
import { IS_DEMO, samplePhoto } from '../lib/demo';
import { useAuth } from '../lib/auth';

type Phase = 'photo' | 'checking' | 'drafting' | 'review' | 'published';

interface FormState {
  category: AllowedCategory;
  condition: ItemCondition;
  quantity: number;
  title: string;
  description: string;
  pickupSlot: string;
  deliveryPreference: 'volunteer' | 'donor';
  addressPrivate: string;
}

const EMPTY_FORM: FormState = {
  category: 'clothes',
  condition: 'good',
  quantity: 1,
  title: '',
  description: '',
  pickupSlot: 'sat_am',
  deliveryPreference: 'volunteer',
  addressPrivate: '',
};

const STEPS = ['Add a photo', 'Safety check and AI draft', 'Review and publish'];

function Stepper({ current }: { current: number }) {
  return (
    <ol className="mb-6 grid grid-cols-3 gap-2 sm:mb-8" aria-label="Progress">
      {STEPS.map((label, i) => {
        const state = i < current ? 'done' : i === current ? 'current' : 'todo';
        return (
          <li key={label} aria-current={state === 'current' ? 'step' : undefined}>
            <div className={cx('mb-2 h-1 rounded-[2px]', state === 'todo' ? 'bg-wash-200' : state === 'done' ? 'bg-neem-600' : 'bg-neel-600')} />
            <p className={cx('text-xs sm:text-sm', state === 'todo' ? 'text-ink-300' : 'font-semibold text-ink-800')}>
              <span className="sm:hidden">Step {i + 1}</span>
              <span className="hidden sm:inline">
                {i + 1}. {label}
              </span>
            </p>
          </li>
        );
      })}
    </ol>
  );
}

export function NewListingPage() {
  const { user } = useAuth();
  const fileInput = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>('photo');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [hint, setHint] = useState('');
  const [photoKey, setPhotoKey] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<ModerationReason[] | null>(null);
  const [aiNote, setAiNote] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);
  const [aiAssisted, setAiAssisted] = useState(false);
  const [form, setForm] = useState<FormState>({ ...EMPTY_FORM, addressPrivate: user?.addressPrivate ?? '' });
  const [error, setError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const t = useT();
  // Item 2: arrived from "I can give this" on a need.
  const [params] = useSearchParams();
  const offerItemId = params.get('offer');
  const [offer, setOffer] = useState<{ itemId: string; itemTitle: string; orgName: string; category: AllowedCategory } | null>(null);

  useEffect(() => {
    if (!offerItemId) return;
    Promise.all([api.listNeeds(), api.listOrganisations()])
      .then(([n, o]) => {
        const item = n.needItems.find((i) => i.id === offerItemId);
        const org = item && o.organisations.find((x) => x.id === item.orgId);
        if (!item || !org) return;
        setOffer({ itemId: item.id, itemTitle: item.title, orgName: org.name, category: item.category });
        setForm((f) => ({ ...f, category: item.category }));
        setHint((h) => h || item.title);
      })
      .catch(() => {});
  }, [offerItemId]);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  // The signed-in user loads asynchronously: pre-fill their saved private address once it arrives.
  useEffect(() => {
    if (user?.addressPrivate) {
      setForm((f) => (f.addressPrivate ? f : { ...f, addressPrivate: user.addressPrivate ?? '' }));
    }
  }, [user?.addressPrivate]);

  if (!user || !user.roles.includes('donor')) {
    return (
      <>
        <PageHeader title="Give an item" />
        <Notice tone="info" title="Sign in as a donor to list items">
          Use the Account page to sign in, or turn on the donor role for your account.
        </Notice>
        <div className="mt-4">
          <ButtonLink to="/auth">Go to account</ButtonLink>
        </div>
      </>
    );
  }

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  const chooseFile = (f: File | null) => {
    setError(null);
    setBlocked(null);
    setPhotoKey(null);
    setAiNote(null);
    if (!f) return;
    if (!(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(f.type)) {
      setError('Choose a JPEG, PNG or WebP photo.');
      return;
    }
    if (f.size > MAX_IMAGE_BYTES) {
      setError('This photo is larger than 5 MB. Choose a smaller one.');
      return;
    }
    setFile(f);
    setPreview(URL.createObjectURL(f));
  };

  const checkPhoto = async () => {
    if (!file) return;
    setError(null);
    setBlocked(null);
    setPhase('checking');
    try {
      const dataBase64 = await fileToDataUrl(file);
      const up = await api.uploadListingPhoto({ fileName: file.name, mimeType: file.type, dataBase64 });
      setPhotoKey(up.photoKey);
      setPhase('drafting');

      const draft = await api.draftListing({ photoKey: up.photoKey, hint: hint || undefined });
      if (draft.ok) {
        setForm((f) => ({ ...f, ...draft.draft }));
        setAiAssisted(true);
        setAiNote({ tone: 'success', text: 'Details drafted from your photo. Check every field before you publish.' });
      } else {
        setAiAssisted(false);
        setAiNote({ tone: 'warning', text: draft.message });
      }
      setPhase('review');
    } catch (err) {
      if (err instanceof ApiError && err.body.blocked) {
        setBlocked((err.body.reasons as ModerationReason[]) ?? []);
        setFile(null);
        setPreview(null);
      } else {
        setError(err instanceof Error ? err.message : 'Could not check the photo.');
      }
      setPhase('photo');
    }
  };

  const skipPhoto = () => {
    setPhotoKey(null);
    setAiAssisted(false);
    setAiNote(null);
    setPhase('review');
  };

  const publish = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const check = listingDraftSchema.safeParse({
      category: form.category,
      condition: form.condition,
      quantity: form.quantity,
      title: form.title,
      description: form.description,
    });
    if (!check.success) {
      setError(check.error.issues[0]?.message ?? 'Check the details.');
      return;
    }
    setPublishing(true);
    try {
      await api.createListing({
        ...check.data,
        photoKeys: photoKey ? [photoKey] : [],
        pickupSlot: form.pickupSlot,
        deliveryPreference: form.deliveryPreference,
        addressPrivate: form.addressPrivate || undefined,
        aiAssisted,
        offerToNeedItemId: offer && form.category === offer.category ? offer.itemId : undefined,
      });
      setPhase('published');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish the listing.');
    } finally {
      setPublishing(false);
    }
  };

  const restart = () => {
    setPhase('photo');
    setFile(null);
    setPreview(null);
    setHint('');
    setPhotoKey(null);
    setBlocked(null);
    setAiNote(null);
    setAiAssisted(false);
    setForm({ ...EMPTY_FORM, addressPrivate: user.addressPrivate ?? '' });
  };

  if (phase === 'published') {
    return (
      <div className="mx-auto max-w-xl py-6 text-center">
        <div className="ikat-band mx-auto max-w-xs rounded-[2px]" aria-hidden />
        <h1 className="type-display mt-6 text-[2.75rem]">{offer && form.category === offer.category ? 'Offer sent' : 'Listing published'}</h1>
        <p className="mt-2 text-ink-500">
          {offer && form.category === offer.category ? (
            t('give.offerSent', { org: offer.orgName })
          ) : (
            <>
              Verified homes in Hyderabad can now see <strong className="text-ink-900">{form.title}</strong>. Your exact address stays private
              until a volunteer is assigned.
            </>
          )}
        </p>
        <div className="mt-6 flex flex-col justify-center gap-2 sm:flex-row">
          <Button onClick={restart}>List another item</Button>
          <ButtonLink to="/donor" variant="secondary">
            Back to donating
          </ButtonLink>
        </div>
      </div>
    );
  }

  const stepIndex = phase === 'photo' ? 0 : phase === 'review' ? 2 : 1;
  const busy = phase === 'checking' || phase === 'drafting';

  return (
    <>
      <PageHeader
        title={offer ? t('give.thisButton') : 'Give an item'}
        description="One clear photo of the item is enough. The safety check runs before anything is saved."
      />
      {offer && (
        <Notice tone="info" className="mb-6">
          {t('give.offerBanner', { org: offer.orgName, item: offer.itemTitle })}
          {form.category !== offer.category && ' (Change the category back to match, or it will be listed for any home.)'}
        </Notice>
      )}
      {AI_NOTE && (
        <Notice tone="info" className="mb-6">
          {t(AI_NOTE)}
        </Notice>
      )}
      <Stepper current={stepIndex} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-8">
        {/* Photo column */}
        <div className="space-y-4">
          <Panel title="Photo">
            <input
              ref={fileInput}
              type="file"
              accept={ALLOWED_IMAGE_MIME_TYPES.join(',')}
              className="sr-only"
              id="listing-photo"
              onChange={(e) => {
                chooseFile(e.target.files?.[0] ?? null);
                e.target.value = ''; // allow re-choosing the same file after a refusal
              }}
              disabled={busy || phase === 'review'}
            />
            {preview ? (
              <div className="relative overflow-hidden rounded-[var(--radius-control)] bg-wash-100">
                <img src={preview} alt="Your item" className="aspect-[4/3] w-full object-cover" />
                {photoKey && (
                  <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-[var(--radius-control)] bg-white px-3 py-1.5 text-sm font-semibold text-neem-700">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
                    Passed safety check
                  </span>
                )}
              </div>
            ) : (
              <label
                htmlFor="listing-photo"
                className={cx(
                  'flex aspect-[4/3] cursor-pointer flex-col items-center justify-center gap-3 rounded-[var(--radius-control)] border-2 border-dashed border-wash-300 bg-wash-50 p-6 text-center transition-colors hover:border-neel-300 hover:bg-neel-50',
                  phase === 'review' && 'pointer-events-none opacity-60',
                )}
              >
                <ImagePlus className="h-10 w-10 text-neel-600" aria-hidden />
                <span className="font-semibold text-ink-900">Choose or take a photo</span>
                <span className="text-xs text-ink-500">JPEG, PNG or WebP, up to 5 MB</span>
              </label>
            )}

            {blocked && (
              <Notice tone="error" title="This photo can't be used" className="mt-4">
                <ul className="list-disc space-y-1 pl-4">
                  {blocked.map((r) => (
                    <li key={r.code}>{r.message}</li>
                  ))}
                </ul>
              </Notice>
            )}

            {phase !== 'review' && (
              <div className="mt-4 space-y-4">
                {IS_DEMO && !preview && (
                  <Button
                    variant="secondary"
                    className="w-full"
                    onClick={async () => {
                      chooseFile(await samplePhoto('blankets'));
                      setHint((h) => h || '3 warm blankets, like new');
                    }}
                  >
                    {t('demo.samplePhoto')}
                  </Button>
                )}
                <Field label="What is it? (optional)" htmlFor="hint" hint='Helps the AI. For example "3 winter sweaters, unused".'>
                  <input id="hint" className={inputClass} value={hint} onChange={(e) => setHint(e.target.value)} maxLength={200} disabled={busy} />
                </Field>
                <div className="flex flex-col gap-2 sm:flex-row">
                  {preview && (
                    <Button variant="secondary" onClick={() => fileInput.current?.click()} disabled={busy}>
                      Choose another
                    </Button>
                  )}
                  <Button onClick={checkPhoto} disabled={!file} loading={busy} className="sm:flex-1">
                    {phase === 'checking' ? 'Checking photo safety…' : phase === 'drafting' ? 'Reading your item…' : 'Check photo and draft details'}
                  </Button>
                </div>
                <p className="text-xs text-ink-500">
                  Only photograph the item. Photos with children, faces or ID documents are refused and deleted.
                </p>
              </div>
            )}
          </Panel>
        </div>

        {/* Details column */}
        <div className="space-y-4">
          {phase !== 'review' ? (
            <Panel tone="quiet" title="Details">
              <p className="text-sm text-ink-500">The details form opens after the photo check.</p>
              <Button variant="ghost" size="sm" onClick={skipPhoto} className="mt-3 -ml-2" disabled={busy}>
                List without a photo instead
              </Button>
            </Panel>
          ) : (
            <form onSubmit={publish}>
              <Panel
                title="Details"
                actions={
                  aiAssisted ? <Badge tone="haldi">AI drafted</Badge> : undefined
                }
              >
                <div className="space-y-4">
                  {aiNote && <Notice tone={aiNote.tone}>{aiNote.text}</Notice>}

                  <Field label="Title" htmlFor="title">
                    <input id="title" required className={inputClass} value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={100} />
                  </Field>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Category" htmlFor="category">
                      <select id="category" className={inputClass} value={form.category} onChange={(e) => set('category', e.target.value as AllowedCategory)}>
                        {ALLOWED_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {CATEGORY_LABELS[c]}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Condition" htmlFor="condition">
                      <select id="condition" className={inputClass} value={form.condition} onChange={(e) => set('condition', e.target.value as ItemCondition)}>
                        {ITEM_CONDITIONS.map((c) => (
                          <option key={c} value={c}>
                            {CONDITION_LABELS[c]}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Quantity" htmlFor="quantity">
                      <input
                        id="quantity"
                        type="number"
                        min={1}
                        max={200}
                        required
                        className={inputClass}
                        value={form.quantity}
                        onChange={(e) => set('quantity', Number(e.target.value))}
                      />
                    </Field>
                  </div>

                  <Field label="Description" htmlFor="description">
                    <textarea
                      id="description"
                      required
                      rows={3}
                      className={inputClass}
                      value={form.description}
                      onChange={(e) => set('description', e.target.value)}
                      maxLength={500}
                    />
                  </Field>

                  <fieldset>
                    <legend className="type-compact mb-2 text-[15px] text-ink-800">How will it reach the home?</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {(
                        [
                          ['volunteer', 'Send a volunteer', 'An 18+ volunteer collects it from you.'],
                          ['donor', "I'll drop it off", 'You take it to the home yourself.'],
                        ] as const
                      ).map(([value, label, body]) => (
                        <label
                          key={value}
                          className={`flex cursor-pointer gap-3 rounded-[var(--radius-control)] border p-3.5 ${form.deliveryPreference === value ? 'border-neel-600 bg-neel-50' : 'border-wash-300 bg-white hover:border-neel-300'}`}
                        >
                          <input
                            type="radio"
                            name="delivery"
                            value={value}
                            checked={form.deliveryPreference === value}
                            onChange={() => set('deliveryPreference', value)}
                            className="mt-1 h-4 w-4 accent-neel-600"
                          />
                          <span>
                            <span className="block font-semibold">{label}</span>
                            <span className="text-sm text-ink-500">{body}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Pickup time that suits you" htmlFor="slot">
                      <select id="slot" className={inputClass} value={form.pickupSlot} onChange={(e) => set('pickupSlot', e.target.value)}>
                        {VOLUNTEER_TIME_SLOTS.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Pickup address (private)" htmlFor="addr" hint="Shown only to the volunteer assigned to collect it.">
                      <input id="addr" className={inputClass} value={form.addressPrivate} onChange={(e) => set('addressPrivate', e.target.value)} maxLength={200} />
                    </Field>
                  </div>

                  <p className="text-sm text-ink-500">
                    Listed in <strong className="text-ink-800">{user.area}</strong>. Only the locality is shown to others.
                  </p>

                  {error && <Notice tone="error">{error}</Notice>}

                  <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                    <Button variant="ghost" onClick={restart}>
                      Start over
                    </Button>
                    <Button type="submit" size="lg" loading={publishing}>
                      Put it up for homes
                    </Button>
                  </div>
                </div>
              </Panel>
            </form>
          )}
          {phase !== 'review' && error && <Notice tone="error">{error}</Notice>}
        </div>
      </div>
    </>
  );
}
