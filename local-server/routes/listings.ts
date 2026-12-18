import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { listingDraftRequestSchema } from '../../shared/ai';
import { MAX_IMAGE_BYTES } from '../../shared/constants';
import { certificateUploadSchema, createListingSchema, photoUploadSchema } from '../../shared/schemas';
import { authorize } from '../../shared/server/policy';
import { checkImageUpload } from '../../shared/safety';
import type { Listing, MediaAsset, PublicListing } from '../../shared/types';
import type { AiProvider } from '../aiProvider';
import { type AuthenticatedRequest, hmac, requireAuth, requireRole, safeEqual } from '../auth';
import type { LocalStore } from '../store';
import { attachOffer } from './manage';

const MEDIA_URL_TTL_SECONDS = 15 * 60;
const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Local equivalent of an S3 presigned GET URL. */
export function signMediaUrl(key: string, ttlSeconds = MEDIA_URL_TTL_SECONDS): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = hmac(`media:${key}:${exp}`);
  return `/api/media?key=${encodeURIComponent(key)}&exp=${exp}&sig=${sig}`;
}

function verifyMediaSignature(key: string, exp: string, sig: string): boolean {
  const expNum = Number(exp);
  if (!Number.isFinite(expNum) || expNum < Math.floor(Date.now() / 1000)) return false;
  return safeEqual(sig, hmac(`media:${key}:${expNum}`));
}

/** Strip exact location unless the viewer is the donor; attach short-lived photo URLs. */
export function presentListing(listing: Listing, viewerId?: string, isAdmin = false): PublicListing | (Listing & { photoUrls: string[] }) {
  const photoUrls = listing.status === 'removed' && !isAdmin ? [] : listing.photoKeys.map((k) => signMediaUrl(k));
  if (viewerId && listing.donorId === viewerId) {
    return { ...listing, photoUrls };
  }
  const { addressPrivate: _addr, lat: _lat, lng: _lng, ...safe } = listing;
  return { ...safe, photoUrls };
}

function decodeBase64(data: string): Buffer {
  const comma = data.startsWith('data:') ? data.indexOf(',') : -1;
  return Buffer.from(comma >= 0 ? data.slice(comma + 1) : data, 'base64');
}

function fail(res: Response, status: number, error: string, extra: Record<string, unknown> = {}) {
  res.status(status).json({ error, ...extra });
}

export function registerListingRoutes(app: Express, store: LocalStore, ai: AiProvider) {
  // Trust: a home's registration certificate. Private; only the home's staff and admins can open it.
  app.post('/api/organisations/certificate', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.currentUser!;
    const allowed = authorize(store.getState(), user, 'RegisterHome');
    if (!allowed.allowed) return fail(res, 403, allowed.message, { rule: allowed.rule });
    const parsed = certificateUploadSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid file');
    const bytes = decodeBase64(parsed.data.dataBase64);
    let mimeType: string;
    if (parsed.data.mimeType === 'application/pdf') {
      // Check the real file, not the name: a PDF starts with "%PDF-".
      if (bytes.length > MAX_IMAGE_BYTES) return fail(res, 400, 'The file is larger than 5 MB.');
      if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') return fail(res, 400, 'This file is not a real PDF.');
      mimeType = 'application/pdf';
    } else {
      const check = checkImageUpload(bytes, parsed.data.mimeType);
      if (!check.ok || !check.mimeType) return fail(res, 400, check.error ?? 'Invalid image');
      mimeType = check.mimeType;
    }
    const ext = mimeType === 'application/pdf' ? 'pdf' : EXTENSIONS[mimeType];
    const key = `certificates/${user.id}/${crypto.randomUUID()}.${ext}`;
    store.putMedia(key, bytes);
    store.getState().media.push({
      key,
      ownerId: user.id,
      mimeType: mimeType as MediaAsset['mimeType'],
      sizeBytes: bytes.length,
      originalName: parsed.data.fileName,
      createdAt: new Date().toISOString(),
    });
    store.save();
    res.status(201).json({ certificateKey: key, fileName: parsed.data.fileName });
  });

  // Step 1: upload a photo -> MIME/size/magic-byte check -> moderation gate -> private store.
  app.post('/api/listings/photo', requireRole('donor'), async (req: AuthenticatedRequest, res) => {
    const gate = authorize(store.getState(), req.currentUser!, 'CreateListing');
    if (!gate.allowed) return fail(res, 403, gate.message, { rule: gate.rule });
    const parsed = photoUploadSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid photo upload');

    const bytes = decodeBase64(parsed.data.dataBase64);
    const check = checkImageUpload(bytes, parsed.data.mimeType);
    if (!check.ok || !check.mimeType) return fail(res, 400, check.error ?? 'Invalid image');

    let decision;
    try {
      decision = await ai.moderate({ bytes, mimeType: check.mimeType, fileName: parsed.data.fileName });
    } catch {
      // Fail closed: never store a photo we could not check.
      return fail(res, 503, 'The photo safety check is unavailable. Try again in a minute, or list the item without a photo.');
    }
    if (!decision.allowed) {
      return fail(res, 422, decision.reasons[0]?.message ?? 'This photo is not allowed.', {
        blocked: true,
        reasons: decision.reasons,
      });
    }

    const user = req.currentUser!;
    const key = `listings/${user.id}/${crypto.randomUUID()}.${EXTENSIONS[check.mimeType]}`;
    store.putMedia(key, bytes);
    const asset: MediaAsset = {
      key,
      ownerId: user.id,
      mimeType: check.mimeType,
      sizeBytes: bytes.length,
      originalName: parsed.data.fileName,
      createdAt: new Date().toISOString(),
    };
    store.getState().media.push(asset);
    store.save();
    res.status(201).json({ photoKey: key, photoUrl: signMediaUrl(key), moderation: { allowed: true, checkedBy: ai.name } });
  });

  // Step 2: AI reads the photo -> strict JSON draft, or a manual-form fallback.
  app.post('/api/ai/listing-draft', requireRole('donor'), async (req: AuthenticatedRequest, res) => {
    const parsed = listingDraftRequestSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid request');

    const asset = store.getState().media.find((m) => m.key === parsed.data.photoKey);
    if (!asset || asset.ownerId !== req.currentUser!.id) return fail(res, 404, 'Photo not found.');
    const bytes = store.getMedia(asset.key);
    if (!bytes) return fail(res, 404, 'Photo not found.');

    const result = await ai.draftListing({
      bytes,
      mimeType: asset.mimeType,
      fileName: asset.originalName,
      hint: parsed.data.hint,
    });
    if (result.ok) {
      res.json({ ok: true, draft: result.data, source: result.source });
    } else {
      res.json({ ok: false, fallback: 'manual', reason: result.reason, message: result.message, source: result.source });
    }
  });

  // Step 3: donor reviews/edits and publishes.
  app.post('/api/listings', requireRole('donor'), (req: AuthenticatedRequest, res) => {
    const allowed = authorize(store.getState(), req.currentUser!, 'CreateListing');
    if (!allowed.allowed) return fail(res, 403, allowed.message, { rule: allowed.rule });
    const parsed = createListingSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid listing');

    const user = req.currentUser!;
    const state = store.getState();
    for (const key of parsed.data.photoKeys) {
      const asset = state.media.find((m) => m.key === key);
      if (!asset || asset.ownerId !== user.id) return fail(res, 403, 'You can only attach photos you uploaded.');
    }

    const listing: Listing = {
      id: `lst-${crypto.randomUUID()}`,
      donorId: user.id,
      photoKeys: parsed.data.photoKeys,
      category: parsed.data.category,
      condition: parsed.data.condition,
      quantity: parsed.data.quantity,
      title: parsed.data.title,
      description: parsed.data.description,
      area: user.area,
      pickupSlot: parsed.data.pickupSlot,
      deliveryPreference: parsed.data.deliveryPreference,
      addressPrivate: parsed.data.addressPrivate || user.addressPrivate,
      lat: user.lat,
      lng: user.lng,
      status: 'available',
      aiAssisted: parsed.data.aiAssisted ?? false,
      isDemo: false,
      createdAt: new Date().toISOString(),
    };
    state.listings.unshift(listing);
    store.save();
    if (parsed.data.offerToNeedItemId) {
      const problem = attachOffer(store, listing.id, parsed.data.offerToNeedItemId);
      if (problem) {
        state.listings.splice(state.listings.indexOf(listing), 1);
        store.save();
        return fail(res, 400, problem);
      }
    }
    res.status(201).json({ listing: presentListing(listing, user.id) });
  });

  app.get('/api/listings', (req: AuthenticatedRequest, res) => {
    const viewerId = req.currentUser?.id;
    const isAdmin = Boolean(req.currentUser?.roles.includes('admin'));
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const category = String(req.query.category ?? '');
    const area = String(req.query.area ?? '');
    const visible = store
      .getState()
      .listings.filter((l) => isAdmin || (l.status !== 'removed' && (l.status !== 'draft' || l.donorId === viewerId)))
      // Item 8: optional search and filters
      .filter((l) => !q || `${l.title} ${l.description}`.toLowerCase().includes(q))
      .filter((l) => !category || l.category === category)
      .filter((l) => !area || l.area === area)
      .map((l) => presentListing(l, viewerId, isAdmin));
    res.json({ listings: visible });
  });

  app.get('/api/listings/mine', requireRole('donor'), (req: AuthenticatedRequest, res) => {
    const user = req.currentUser!;
    const mine = store
      .getState()
      .listings.filter((l) => l.donorId === user.id)
      .map((l) => presentListing(l, user.id));
    res.json({ listings: mine });
  });

  app.post('/api/admin/listings/:id/remove', requireRole('admin'), (req: AuthenticatedRequest, res) => {
    const listing = store.getState().listings.find((l) => l.id === req.params.id);
    if (!listing) return fail(res, 404, 'Listing not found');
    listing.status = 'removed';
    store.save();
    res.json({ listing: presentListing(listing, req.currentUser?.id, true) });
  });

  // Signed, short-lived photo URLs (local stand-in for S3 presigned GETs).
  app.get('/api/media', (req, res) => {
    const key = String(req.query.key ?? '');
    const exp = String(req.query.exp ?? '');
    const sig = String(req.query.sig ?? '');
    if (!key || !verifyMediaSignature(key, exp, sig)) return fail(res, 403, 'This photo link has expired.');
    const asset = store.getState().media.find((m) => m.key === key);
    const bytes = asset ? store.getMedia(key) : undefined;
    if (!asset || !bytes) return fail(res, 404, 'Photo not found.');
    res.setHeader('Content-Type', asset.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(bytes);
  });
}
