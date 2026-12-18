import { z } from 'zod';
import { ALLOWED_CATEGORIES, ITEM_CONDITIONS, MAX_KIT_ITEMS } from './constants';
import { allowedCategorySchema, containsProhibitedContent, listingDraftSchema } from './schemas';
import { findGovernmentId } from './safety';

/**
 * Strict JSON contracts for every model call. The model's reply is never trusted:
 * it is parsed, validated with Zod (unknown keys rejected), and on any failure the
 * caller falls back to the manual form.
 */

export const listingAiDraftSchema = listingDraftSchema.strict();
export type ListingAiDraft = z.infer<typeof listingAiDraftSchema>;

const safeText = (max: number) =>
  z
    .string()
    .trim()
    .min(2)
    .max(max)
    .refine((t) => !containsProhibitedContent(t), { message: 'Needs cannot include money, cooked food, or medicines.' })
    .refine((t) => !findGovernmentId(t), { message: 'Remove ID numbers from the text.' });

export const needKitItemSchema = z
  .object({
    category: allowedCategorySchema,
    title: safeText(100),
    quantityWanted: z.number().int().min(1).max(500),
  })
  .strict();

export const needKitProposalSchema = z
  .object({
    title: safeText(140),
    urgency: z.enum(['low', 'medium', 'high']),
    items: z.array(needKitItemSchema).min(1).max(MAX_KIT_ITEMS),
  })
  .strict();
export type NeedKitProposal = z.infer<typeof needKitProposalSchema>;

/** Phase 10: voice need posting. Amazon Transcribe language codes (batch) the app offers. */
export const VOICE_LANGUAGES = [
  { code: 'en-IN', label: 'English' },
  { code: 'te-IN', label: 'తెలుగు' },
  { code: 'hi-IN', label: 'हिन्दी' },
] as const;
export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number]['code'];
export const VOICE_LANGUAGE_CODES = VOICE_LANGUAGES.map((l) => l.code) as [VoiceLanguage, ...VoiceLanguage[]];
/** Longest recording the app accepts. */
export const VOICE_MAX_SECONDS = 60;
export const VOICE_MAX_BYTES = 5 * 1024 * 1024;
/** S3 key the browser uploads a recording to: voice/<identity id>/<file>. */
export const VOICE_AUDIO_KEY = /^voice\/[^/]+\/[A-Za-z0-9._-]+\.(webm|mp4|m4a|ogg|wav)$/;

export const startVoiceTranscriptionSchema = z.object({
  orgId: z.string().min(1),
  audioKey: z.string().regex(VOICE_AUDIO_KEY, 'Upload the recording first.'),
  language: z.enum(VOICE_LANGUAGE_CODES, { errorMap: () => ({ message: 'Choose English, Telugu or Hindi.' }) }),
});

export const needKitRequestSchema = z.object({
  orgId: z.string().min(1),
  sentence: z
    .string()
    .trim()
    .min(6, 'Describe the need in one sentence, e.g. "school kits for 15 children".')
    .max(240, 'Keep it to one sentence (240 characters max).'),
});

export const listingDraftRequestSchema = z.object({
  photoKey: z.string().min(1),
  hint: z.string().trim().max(200).optional(),
});

/** Pull the first JSON object out of a model reply (handles ```json fences and chatter). */
export function extractJsonObject(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new Error('No JSON object in model reply');
  }
  return JSON.parse(body.slice(start, end + 1));
}

export type StrictParseResult<T> = { ok: true; data: T } | { ok: false; error: string };

export function parseStrictAiJson<T>(text: string, schema: z.ZodType<T>): StrictParseResult<T> {
  let raw: unknown;
  try {
    raw = extractJsonObject(text);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON' };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Model reply did not match the schema' };
  }
  return { ok: true, data: parsed.data };
}

/** Race a promise against a timeout; rejects with `AI_TIMEOUT` on expiry. */
export async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('AI_TIMEOUT')), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Prompts (Bedrock Converse, model from BEDROCK_MODEL_ID)
// ---------------------------------------------------------------------------

export const LISTING_SYSTEM_PROMPT = [
  'You help donors in Hyderabad list unused household items for verified orphanages.',
  `Allowed categories: ${ALLOWED_CATEGORIES.join(', ')}. Never money, cooked food or medicines.`,
  'Look at the photo and reply with ONLY one JSON object, no prose, exactly these keys:',
  `{"category": one of [${ALLOWED_CATEGORIES.join(', ')}], "condition": one of [${ITEM_CONDITIONS.join(', ')}],`,
  '"quantity": integer 1-200, "title": 3-100 chars, "description": 5-500 chars}.',
  'Describe only the item. Never mention people, faces or ID numbers.',
  'If the item is not in an allowed category, reply {"error":"not_allowed"}.',
].join('\n');

export function buildListingUserPrompt(hint?: string): string {
  return hint?.trim()
    ? `Donor's note about the item: "${hint.trim().slice(0, 200)}". Produce the JSON.`
    : 'Produce the JSON for the item in this photo.';
}

export const NEED_KIT_SYSTEM_PROMPT = [
  'You help verified orphanages in Hyderabad turn a one-sentence need into a list of donatable items.',
  `Only these categories exist: ${ALLOWED_CATEGORIES.join(', ')}. Never money, cooked food, medicines or services.`,
  `Reply with ONLY one JSON object: {"title": short need title, "urgency": "low"|"medium"|"high",`,
  `"items": [{"category": one of the categories, "title": concrete item name, "quantityWanted": integer}]}.`,
  `Use 1 to ${MAX_KIT_ITEMS} items. Scale quantities to the number of people mentioned. No other keys.`,
  'The need may be written or spoken in English, Telugu or Hindi, or a mix. Always write the title and item names in English.',
].join('\n');

export function buildNeedKitUserPrompt(sentence: string): string {
  return `Need: "${sentence.trim().slice(0, 240)}"`;
}
