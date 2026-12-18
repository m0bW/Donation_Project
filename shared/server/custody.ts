import crypto from 'node:crypto';
import type { DeliveryMode } from '../types';

import { MAX_CUSTODY_ATTEMPTS } from '../constants';

export { MAX_CUSTODY_ATTEMPTS };
export const DELIVERY_HOURS_CREDIT = 1;

const DEV_FALLBACK_CUSTODY_SECRET = 'capeofcare-local-custody-secret-do-not-use-in-prod';

export function getCustodySecret(): string {
  if (process.env.NODE_ENV === 'production' && !process.env.CUSTODY_SECRET && !process.env.LOCAL_SESSION_SECRET) {
    throw new Error('CUSTODY_SECRET must be set in production.');
  }
  return process.env.CUSTODY_SECRET || process.env.LOCAL_SESSION_SECRET || DEV_FALLBACK_CUSTODY_SECRET;
}

export type CustodyPurpose = 'pickup' | 'delivery';

/**
 * Derive a deterministic 6-digit numeric code from (secret, requestId, codeSalt, purpose).
 * Plaintext codes are never persisted in the database; only salted SHA-256 hashes + codeSalt are stored.
 */
export function deriveCustodyCode(
  secret: string,
  requestId: string,
  codeSalt: string,
  purpose: CustodyPurpose,
): string {
  const digest = crypto
    .createHmac('sha256', secret)
    .update(`${requestId}:${codeSalt}:${purpose}`)
    .digest();
  const num = digest.readUInt32BE(0);
  return String(100000 + (num % 900000));
}

export function hashCustodyCode(codeSalt: string, purpose: CustodyPurpose, code: string): string {
  return crypto
    .createHash('sha256')
    .update(`${codeSalt}:${purpose}:${code}`)
    .digest('hex');
}

export function verifyCustodyCodeHash(
  codeSalt: string,
  purpose: CustodyPurpose,
  submittedCode: string,
  expectedHash: string,
): boolean {
  const candidateHash = hashCustodyCode(codeSalt, purpose, submittedCode);
  const a = Buffer.from(candidateHash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export interface InitializedCustody {
  codeSalt: string;
  pickupCodeHash?: string;
  deliveryCodeHash: string;
  attempts: number;
}

export function initCustodyHashes(
  requestId: string,
  delivery: DeliveryMode,
  secret = getCustodySecret(),
): InitializedCustody {
  const codeSalt = crypto.randomBytes(16).toString('hex');
  const deliveryCode = deriveCustodyCode(secret, requestId, codeSalt, 'delivery');
  const deliveryCodeHash = hashCustodyCode(codeSalt, 'delivery', deliveryCode);

  if (delivery === 'volunteer') {
    const pickupCode = deriveCustodyCode(secret, requestId, codeSalt, 'pickup');
    const pickupCodeHash = hashCustodyCode(codeSalt, 'pickup', pickupCode);
    return {
      codeSalt,
      pickupCodeHash,
      deliveryCodeHash,
      attempts: 0,
    };
  }

  return {
    codeSalt,
    deliveryCodeHash,
    attempts: 0,
  };
}
