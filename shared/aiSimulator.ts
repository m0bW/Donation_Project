import { CATEGORY_LABELS, MAX_KIT_ITEMS, type AllowedCategory, type ItemCondition } from './constants';
import {
  listingAiDraftSchema,
  needKitProposalSchema,
  type ListingAiDraft,
  type NeedKitProposal,
} from './ai';
import type { ModerationSignals } from './safety';

/**
 * Deterministic stand-ins for Rekognition + Bedrock, used by the local dev server
 * when no AWS credentials are configured. Same output contracts as the real calls,
 * so the UI and fallbacks behave identically.
 *
 * Demo triggers (put these words in the photo's file name):
 *   "selfie" / "child" / "face"     -> blocked as possible minor
 *   "aadhaar" / "pan-card" / "id-card" / "passport" / "voter" -> blocked as government ID
 *   "nsfw" / "weapon" / "alcohol"   -> blocked as unsafe content
 *   "ai-fail"                       -> AI extraction fails, manual form opens
 */

/** Devanagari and Telugu digits to 0-9, so "१५" and "౧౫" count as 15 (voice transcripts use them). */
function asciiDigits(text: string): string {
  return text.replace(/[\u0966-\u096F\u0C66-\u0C6F]/g, (d) => {
    const c = d.charCodeAt(0);
    return String(c >= 0x0c66 ? c - 0x0c66 : c - 0x0966);
  });
}

function normalise(text: string): string {
  return ` ${asciiDigits(text).toLowerCase().replace(/[_\-.]+/g, ' ')} `;
}

function hasWord(text: string, words: string[]): boolean {
  // \b only understands Latin letters; Telugu and Hindi words are matched as plain substrings.
  return words.some((w) => (/^[a-z]+$/.test(w) ? new RegExp(`\\b${w}(e?s)?\\b`).test(text) : text.includes(w)));
}

export function simulateModerationSignals(input: { fileName: string }): ModerationSignals {
  const name = normalise(input.fileName);
  const signals: ModerationSignals = { moderationLabels: [], faces: [], detectedText: [] };
  if (hasWord(name, ['selfie', 'child', 'face', 'portrait'])) {
    signals.faces = [{ ageLow: 8, ageHigh: 14, confidence: 99 }];
  }
  if (hasWord(name, ['aadhaar', 'aadhar', 'pan card', 'pancard', 'id card', 'idcard', 'passport', 'voter'])) {
    signals.detectedText = ['GOVERNMENT OF INDIA', '2345 6789 0123'];
  }
  if (hasWord(name, ['nsfw', 'weapon', 'gun', 'alcohol', 'cigarette', 'blood'])) {
    signals.moderationLabels = [{ name: 'Simulated unsafe content', confidence: 95 }];
  }
  return signals;
}

const CATEGORY_KEYWORDS: Record<AllowedCategory, string[]> = {
  stationery: [
    'notebook', 'pencil', 'pen', 'crayon', 'colour', 'color', 'geometry', 'eraser', 'sharpener',
    'stationery', 'drawing', 'sketch', 'marker', 'school bag', 'schoolbag', 'compass box',
  ],
  books: ['book', 'novel', 'textbook', 'ncert', 'guide', 'comic', 'storybook', 'dictionary', 'workbook'],
  toys: ['toy', 'lego', 'puzzle', 'doll', 'chess', 'carrom', 'ball', 'board game', 'teddy', 'jigsaw', 'blocks'],
  clothes: [
    'shirt', 'tshirt', 't shirt', 'kurta', 'saree', 'sari', 'dress', 'sweater', 'jacket', 'hoodie', 'jeans',
    'trouser', 'uniform', 'frock', 'clothes', 'cloth', 'shawl', 'sweatshirt', 'pyjama',
  ],
  blankets: ['blanket', 'quilt', 'razai', 'rajai', 'bedsheet', 'comforter', 'duvet'],
  utensils: [
    'plate', 'tumbler', 'glass', 'utensil', 'bowl', 'spoon', 'cooker', 'vessel', 'tiffin', 'lunchbox',
    'thali', 'steel', 'kadai', 'jug',
  ],
};

function detectCategory(text: string): AllowedCategory | null {
  let best: AllowedCategory | null = null;
  let bestScore = 0;
  for (const [cat, words] of Object.entries(CATEGORY_KEYWORDS) as [AllowedCategory, string[]][]) {
    const score = words.filter((w) => hasWord(text, [w])).length;
    if (score > bestScore) {
      best = cat;
      bestScore = score;
    }
  }
  return best;
}

function firstNumber(text: string, fallback: number, min: number, max: number): number {
  const m = text.match(/\b(\d{1,3})\b/);
  const n = m ? Number(m[1]) : fallback;
  return Math.min(max, Math.max(min, n));
}

function detectCondition(text: string): ItemCondition {
  if (hasWord(text, ['new', 'unused', 'sealed', 'unopened'])) return 'new';
  if (/\blike new\b/.test(text)) return 'like_new';
  if (hasWord(text, ['worn', 'faded', 'old'])) return 'fair';
  return 'good';
}

function sentenceCase(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function simulateListingDraft(input: { fileName: string; hint?: string }): ListingAiDraft | null {
  const text = normalise(`${input.hint ?? ''} ${input.fileName}`);
  if (/\bai fail\b/.test(text)) {
    throw new Error('SIMULATED_AI_FAILURE');
  }
  const category = detectCategory(text);
  if (!category) return null;

  const quantity = firstNumber(text, 1, 1, 200);
  const condition = detectCondition(text);
  const hint = input.hint?.trim();
  const title = hint && hint.length >= 3 ? sentenceCase(hint).slice(0, 100) : `${CATEGORY_LABELS[category]} for donation`;
  const description = `${quantity} item${quantity === 1 ? '' : 's'} in ${condition.replace('_', ' ')} condition, clean and ready for pickup in Hyderabad.`;

  const parsed = listingAiDraftSchema.safeParse({ category, condition, quantity, title, description });
  return parsed.success ? parsed.data : null;
}

interface KitTemplate {
  match: string[];
  items: (n: number) => { category: AllowedCategory; title: string; quantityWanted: number }[];
}

const cap = (n: number) => Math.min(500, Math.max(1, Math.round(n)));

const KIT_TEMPLATES: KitTemplate[] = [
  {
    match: ['school', 'study', 'class', 'student', 'exam', 'tuition', 'स्कूल', 'पढ़ाई', 'స్కూల్', 'బడి', 'చదువు'],
    items: (n) => [
      { category: 'stationery', title: 'Ruled notebooks', quantityWanted: cap(n * 4) },
      { category: 'stationery', title: 'Pencil and pen pouches', quantityWanted: cap(n) },
      { category: 'stationery', title: 'Geometry boxes', quantityWanted: cap(n) },
      { category: 'books', title: 'Grade-level workbooks', quantityWanted: cap(n) },
    ],
  },
  {
    match: ['winter', 'cold', 'blanket', 'warm', 'कंबल', 'सर्दी', 'ठंड', 'దుప్పట్ల', 'దుప్పటి', 'చలి'],
    items: (n) => [
      { category: 'blankets', title: 'Warm single-bed blankets', quantityWanted: cap(n) },
      { category: 'clothes', title: 'Winter sweaters', quantityWanted: cap(n) },
    ],
  },
  {
    match: ['cloth', 'clothes', 'uniform', 'dress', 'wear', 'shirt', 'कपड़े', 'బట్టల', 'బట్టలు', 'యూనిఫాం'],
    items: (n) => [{ category: 'clothes', title: 'Clean everyday clothing sets', quantityWanted: cap(n * 2) }],
  },
  {
    match: ['book', 'read', 'reading', 'library', 'story', 'किताब', 'కథల', 'పుస్తక'],
    items: (n) => [{ category: 'books', title: 'Illustrated storybooks', quantityWanted: cap(n * 2) }],
  },
  {
    match: ['toy', 'play', 'game', 'recreation', 'sport', 'खिलौने', 'खेल', 'ఆట', 'బొమ్మల'],
    items: (n) => [
      { category: 'toys', title: 'Board games (chess, carrom, ludo)', quantityWanted: cap(n / 4) },
      { category: 'toys', title: 'Outdoor balls', quantityWanted: cap(n / 5) },
    ],
  },
  {
    match: ['kitchen', 'dining', 'plate', 'utensil', 'tumbler', 'mess', 'थाली', 'बर्तन', 'प्लेट', 'ప్లేట్', 'కంచాల', 'గిన్నెల'],
    items: (n) => [
      { category: 'utensils', title: 'Stainless steel plates', quantityWanted: cap(n) },
      { category: 'utensils', title: 'Steel tumblers', quantityWanted: cap(n) },
    ],
  },
  {
    match: ['art', 'craft', 'draw', 'drawing', 'colour', 'color', 'paint'],
    items: (n) => [
      { category: 'stationery', title: 'Colour pencil sets', quantityWanted: cap(n) },
      { category: 'stationery', title: 'Drawing books', quantityWanted: cap(n) },
    ],
  },
];

export function simulateNeedKit(sentence: string): NeedKitProposal | null {
  const text = normalise(sentence);
  if (/\bai fail\b/.test(text)) {
    throw new Error('SIMULATED_AI_FAILURE');
  }
  const people = firstNumber(text, 10, 1, 200);
  const items: NeedKitProposal['items'] = [];
  const seen = new Set<string>();
  for (const tpl of KIT_TEMPLATES) {
    if (!hasWord(text, tpl.match)) continue;
    for (const item of tpl.items(people)) {
      const key = `${item.category}:${item.title}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
  }
  if (items.length === 0) return null;

  const urgency = hasWord(text, ['urgent', 'urgently', 'asap', 'immediately', 'winter', 'cold', 'तुरंत', 'जल्दी', 'सर्दी', 'ठंड', 'అత్యవసర', 'వెంటనే', 'చలి'])
    ? 'high'
    : 'medium';

  const parsed = needKitProposalSchema.safeParse({
    title: sentenceCase(sentence).slice(0, 140),
    urgency,
    items: items.slice(0, MAX_KIT_ITEMS),
  });
  return parsed.success ? parsed.data : null;
}
