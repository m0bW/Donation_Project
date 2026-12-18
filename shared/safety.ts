import { ALLOWED_IMAGE_MIME_TYPES, MAX_IMAGE_BYTES, MODERATION_MIN_CONFIDENCE, type AllowedImageMimeType } from './constants';

/**
 * Pure safety rules shared by the browser, the local dev server and the AWS Lambdas.
 * Nothing here talks to a network: callers pass in what Rekognition (or the local
 * simulator) found, and get back one decision.
 */

export type ModerationReasonCode = 'unsafe_content' | 'possible_minor' | 'government_id' | 'invalid_image';

export interface ModerationReason {
  code: ModerationReasonCode;
  message: string;
}

export interface ModerationDecision {
  allowed: boolean;
  reasons: ModerationReason[];
}

export interface ModerationLabelInput {
  name: string;
  parentName?: string;
  confidence: number;
}

export interface FaceInput {
  ageLow?: number;
  ageHigh?: number;
  confidence?: number;
}

export interface ModerationSignals {
  moderationLabels?: ModerationLabelInput[];
  faces?: FaceInput[];
  detectedText?: string[];
}

const GOVERNMENT_ID_PATTERNS: { label: string; pattern: RegExp }[] = [
  // Aadhaar: 12 digits, first digit 2-9, optionally grouped 4-4-4
  { label: 'Aadhaar number', pattern: /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/ },
  // PAN: AAAAA9999A
  { label: 'PAN number', pattern: /\b[A-Z]{5}\d{4}[A-Z]\b/ },
  // Voter ID (EPIC): AAA9999999
  { label: 'Voter ID number', pattern: /\b[A-Z]{3}\d{7}\b/ },
  // Indian passport: letter + 7 digits
  { label: 'Passport number', pattern: /\b[A-PR-WY][1-9]\d{6}\b/ },
];

const GOVERNMENT_ID_KEYWORDS = [
  'aadhaar',
  'aadhar',
  'unique identification authority',
  'income tax department',
  'permanent account number',
  'election commission',
  'republic of india passport',
  'government of india',
];

/** Returns a human label for the first government ID found in free text, or null. */
export function findGovernmentId(text: string): string | null {
  if (!text) return null;
  const upper = text.toUpperCase();
  for (const { label, pattern } of GOVERNMENT_ID_PATTERNS) {
    if (pattern.test(upper)) return label;
  }
  const lower = text.toLowerCase();
  for (const kw of GOVERNMENT_ID_KEYWORDS) {
    if (lower.includes(kw)) return 'government ID document';
  }
  return null;
}

/** Combine Rekognition-style signals into one allow/block decision. */
export function evaluateModeration(signals: ModerationSignals): ModerationDecision {
  const reasons: ModerationReason[] = [];

  const unsafe = (signals.moderationLabels ?? []).filter((l) => l.confidence >= MODERATION_MIN_CONFIDENCE);
  if (unsafe.length > 0) {
    const names = [...new Set(unsafe.map((l) => l.parentName || l.name))].slice(0, 3).join(', ');
    reasons.push({
      code: 'unsafe_content',
      message: `This photo was flagged as unsafe (${names}). Upload a plain photo of the item instead.`,
    });
  }

  const minor = (signals.faces ?? []).some((f) => typeof f.ageLow === 'number' && f.ageLow < 18);
  if (minor) {
    reasons.push({
      code: 'possible_minor',
      message: 'This photo seems to show a child. Photos of children are never allowed — photograph only the item.',
    });
  }

  const idLabel = findGovernmentId((signals.detectedText ?? []).join(' '));
  if (idLabel) {
    reasons.push({
      code: 'government_id',
      message: `This photo seems to contain a ${idLabel}. Remove any ID documents from the frame and try again.`,
    });
  }

  return { allowed: reasons.length === 0, reasons };
}

/** Sniff the real image type from the first bytes, ignoring what the client claimed. */
export function sniffImageMime(bytes: Uint8Array): AllowedImageMimeType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export interface ImageCheckResult {
  ok: boolean;
  mimeType?: AllowedImageMimeType;
  error?: string;
}

/** MIME allowlist + magic bytes + size cap. */
export function checkImageUpload(bytes: Uint8Array, claimedMime: string): ImageCheckResult {
  if (!(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(claimedMime)) {
    return { ok: false, error: 'Only JPEG, PNG or WebP photos are accepted.' };
  }
  if (bytes.length === 0) {
    return { ok: false, error: 'The photo is empty. Choose the file again.' };
  }
  if (bytes.length > MAX_IMAGE_BYTES) {
    return { ok: false, error: 'Photos must be 5 MB or smaller.' };
  }
  const sniffed = sniffImageMime(bytes);
  if (!sniffed) {
    return { ok: false, error: 'This file is not a valid JPEG, PNG or WebP image.' };
  }
  if (sniffed !== claimedMime) {
    return { ok: false, error: `The file says ${claimedMime} but is really ${sniffed}. Re-save it and try again.` };
  }
  return { ok: true, mimeType: sniffed };
}
