import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import { createMemoryStore, type LocalStore } from '../local-server/store';
import { listingAiDraftSchema, needKitProposalSchema, parseStrictAiJson } from '../shared/ai';
import { ALLOWED_CATEGORIES } from '../shared/constants';
import { checkImageUpload, evaluateModeration, findGovernmentId } from '../shared/safety';
import { HOME_REGISTRATION, uploadCertificate } from './trustHelpers';

let baseUrl = '';
let store: LocalStore;
let closeServer: () => Promise<void>;

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

async function api(path: string, init: RequestInit & { token?: string } = {}) {
  const { token, ...rest } = init;
  const res = await fetch(`${baseUrl}${path}`, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(rest.headers || {}),
    },
  });
  const text = await res.text();
  let body: any = text;
  try {
    body = JSON.parse(text);
  } catch {
    // binary (media)
  }
  return { status: res.status, body, headers: res.headers };
}

async function tokenFor(userId: string): Promise<string> {
  const res = await api('/api/auth/demo-switch', { method: 'POST', body: JSON.stringify({ userId }) });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

function upload(token: string, fileName: string, bytes: Buffer = JPEG, mimeType = 'image/jpeg') {
  return api('/api/listings/photo', {
    method: 'POST',
    token,
    body: JSON.stringify({ fileName, mimeType, dataBase64: bytes.toString('base64') }),
  });
}

beforeAll(async () => {
  store = createMemoryStore();
  const app = createLocalApp(store, { enableDemoSwitch: true });
  const server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

afterAll(async () => {
  await closeServer();
});

describe('Shared safety + strict AI JSON', () => {
  it('blocks minors, unsafe labels and ID text; allows low-confidence labels', () => {
    expect(evaluateModeration({ faces: [{ ageLow: 9, ageHigh: 13 }] }).reasons[0].code).toBe('possible_minor');
    expect(evaluateModeration({ moderationLabels: [{ name: 'Weapons', confidence: 92 }] }).allowed).toBe(false);
    expect(evaluateModeration({ detectedText: ['ABCDE1234F'] }).reasons[0].code).toBe('government_id');
    expect(evaluateModeration({ moderationLabels: [{ name: 'Weapons', confidence: 40 }], faces: [{ ageLow: 25 }] }).allowed).toBe(true);
  });

  it('spots Aadhaar / PAN numbers but not pincodes or quantities', () => {
    expect(findGovernmentId('my aadhaar 2345 6789 0123')).toBeTruthy();
    expect(findGovernmentId('PAN abcde1234f')).toBeTruthy();
    expect(findGovernmentId('Road No. 12, Jubilee Hills, Hyderabad 500033, 15 plates')).toBeNull();
  });

  it('checks MIME allowlist, magic bytes and the 5 MB cap', () => {
    expect(checkImageUpload(JPEG, 'image/jpeg').ok).toBe(true);
    expect(checkImageUpload(JPEG, 'image/png').ok).toBe(false); // claimed type lies
    expect(checkImageUpload(Buffer.from('GIF89a'), 'image/gif').ok).toBe(false);
    expect(checkImageUpload(Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]), 'image/jpeg').ok).toBe(false);
  });

  it('parses fenced JSON and rejects extra keys, banned categories and banned words', () => {
    const good = parseStrictAiJson(
      '```json\n{"category":"books","condition":"good","quantity":4,"title":"Story books","description":"Four clean storybooks"}\n```',
      listingAiDraftSchema,
    );
    expect(good.ok).toBe(true);
    expect(
      parseStrictAiJson('{"category":"books","condition":"good","quantity":4,"title":"Story books","description":"Four clean storybooks","price":10}', listingAiDraftSchema).ok,
    ).toBe(false);
    expect(
      parseStrictAiJson('{"category":"medicine","condition":"new","quantity":1,"title":"Tablets","description":"Unused strips"}', listingAiDraftSchema).ok,
    ).toBe(false);
    expect(parseStrictAiJson('Sorry, I cannot help', needKitProposalSchema).ok).toBe(false);
  });
});

describe('Phase 2 — Flow 2: photo listing, moderation gate, AI draft with manual fallback', () => {
  it('only donors can upload, and bad files are rejected before moderation', async () => {
    const orgToken = await tokenFor('demo-org-owner-1');
    expect((await upload(orgToken, 'books.jpg')).status).toBe(403);

    const donor = await tokenFor('demo-donor-1');
    expect((await upload(donor, 'books.png', JPEG, 'image/png')).status).toBe(400);
    expect((await upload(donor, 'books.gif', Buffer.from('GIF89a......'), 'image/gif')).status).toBe(400);
  });

  it('blocks photos of children, ID documents and unsafe content, and stores nothing', async () => {
    const donor = await tokenFor('demo-donor-1');
    const before = store.getState().media.length;

    const child = await upload(donor, 'selfie-with-toys.jpg');
    expect(child.status).toBe(422);
    expect(child.body.blocked).toBe(true);
    expect(child.body.reasons[0].code).toBe('possible_minor');

    const id = await upload(donor, 'aadhaar-scan.jpg');
    expect(id.status).toBe(422);
    expect(id.body.reasons[0].code).toBe('government_id');

    const unsafe = await upload(donor, 'weapon.png', PNG, 'image/png');
    expect(unsafe.status).toBe(422);

    expect(store.getState().media.length).toBe(before);
  });

  it('drafts strict JSON from a safe photo, then publishes a privacy-safe listing with signed photo URLs', async () => {
    const donor = await tokenFor('demo-donor-1');
    const up = await upload(donor, 'IMG_2041.jpg');
    expect(up.status).toBe(201);
    const photoKey = up.body.photoKey as string;
    expect(photoKey).toMatch(/^listings\/demo-donor-1\//);

    const draft = await api('/api/ai/listing-draft', {
      method: 'POST',
      token: donor,
      body: JSON.stringify({ photoKey, hint: '3 unused winter sweaters' }),
    });
    expect(draft.status).toBe(200);
    expect(draft.body.ok).toBe(true);
    expect(draft.body.source).toBe('local-simulator');
    expect(listingAiDraftSchema.safeParse(draft.body.draft).success).toBe(true);
    expect(draft.body.draft).toMatchObject({ category: 'clothes', quantity: 3, condition: 'new' });

    const created = await api('/api/listings', {
      method: 'POST',
      token: donor,
      body: JSON.stringify({ ...draft.body.draft, photoKeys: [photoKey], pickupSlot: 'sat_am', aiAssisted: true }),
    });
    expect(created.status).toBe(201);
    const listingId = created.body.listing.id as string;

    // Another user sees it without the private address, but with a working short-lived photo URL.
    const other = await tokenFor('demo-vol-2');
    const feed = await api('/api/listings', { token: other });
    const seen = feed.body.listings.find((l: { id: string }) => l.id === listingId);
    expect(seen).toBeDefined();
    expect(seen.addressPrivate).toBeUndefined();
    expect(seen.lat).toBeUndefined();
    expect(seen.aiAssisted).toBe(true);
    expect(seen.photoUrls).toHaveLength(1);

    const photo = await fetch(`${baseUrl}${seen.photoUrls[0]}`);
    expect(photo.status).toBe(200);
    expect(photo.headers.get('content-type')).toBe('image/jpeg');

    const tampered = await fetch(`${baseUrl}${seen.photoUrls[0].replace(/sig=[^&]+/, 'sig=forged')}`);
    expect(tampered.status).toBe(403);
  });

  it('falls back to the manual form when the AI fails or cannot recognise the item', async () => {
    const donor = await tokenFor('demo-donor-1');
    const failing = await upload(donor, 'ai-fail-photo.jpg');
    const res = await api('/api/ai/listing-draft', {
      method: 'POST',
      token: donor,
      body: JSON.stringify({ photoKey: failing.body.photoKey }),
    });
    expect(res.body).toMatchObject({ ok: false, fallback: 'manual', reason: 'unavailable' });

    const unknown = await upload(donor, 'IMG_9999.jpg');
    const res2 = await api('/api/ai/listing-draft', {
      method: 'POST',
      token: donor,
      body: JSON.stringify({ photoKey: unknown.body.photoKey }),
    });
    expect(res2.body).toMatchObject({ ok: false, fallback: 'manual', reason: 'not_recognised' });
  });

  it("never lets a donor use someone else's photo, or list banned items or ID numbers", async () => {
    const owner = await tokenFor('demo-donor-1');
    const up = await upload(owner, 'books.jpg');
    const thief = await tokenFor('demo-donor-vol-1');

    const draft = await api('/api/ai/listing-draft', {
      method: 'POST',
      token: thief,
      body: JSON.stringify({ photoKey: up.body.photoKey }),
    });
    expect(draft.status).toBe(404);

    const base = { category: 'books', condition: 'good', quantity: 2, title: 'Two storybooks', description: 'Clean storybooks' };
    const stolen = await api('/api/listings', {
      method: 'POST',
      token: thief,
      body: JSON.stringify({ ...base, photoKeys: [up.body.photoKey] }),
    });
    expect(stolen.status).toBe(403);

    const meds = await api('/api/listings', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({ ...base, title: 'Paracetamol strips' }),
    });
    expect(meds.status).toBe(400);

    const withId = await api('/api/listings', {
      method: 'POST',
      token: owner,
      body: JSON.stringify({ ...base, description: 'Call me, Aadhaar 2345 6789 0123' }),
    });
    expect(withId.status).toBe(400);
  });
});

describe('Phase 3 — Flow 3: AI need kits, editing, progress', () => {
  it('blocks the kit builder for pending organisations and non-owners', async () => {
    const pending = await tokenFor('demo-org-owner-3');
    const res = await api('/api/ai/need-kit', {
      method: 'POST',
      token: pending,
      body: JSON.stringify({ orgId: 'demo-org-3', sentence: 'school kits for 15 children' }),
    });
    expect(res.status).toBe(403);

    const otherOrg = await tokenFor('demo-org-owner-2');
    const res2 = await api('/api/ai/need-kit', {
      method: 'POST',
      token: otherOrg,
      body: JSON.stringify({ orgId: 'demo-org-1', sentence: 'school kits for 15 children' }),
    });
    expect(res2.status).toBe(403);
  });

  it('turns one sentence into allowed-category items scaled to headcount', async () => {
    const org = await tokenFor('demo-org-owner-1');
    const res = await api('/api/ai/need-kit', {
      method: 'POST',
      token: org,
      body: JSON.stringify({ orgId: 'demo-org-1', sentence: 'school kits for 15 children' }),
    });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(needKitProposalSchema.safeParse(res.body.proposal).success).toBe(true);
    const items = res.body.proposal.items as { category: string; title: string; quantityWanted: number }[];
    expect(items.every((i) => (ALLOWED_CATEGORIES as readonly string[]).includes(i.category))).toBe(true);
    expect(items.find((i) => i.title === 'Ruled notebooks')?.quantityWanted).toBe(60);
  });

  it('refuses money/food/medicine sentences and falls back when nothing matches', async () => {
    const org = await tokenFor('demo-org-owner-1');
    const cash = await api('/api/ai/need-kit', {
      method: 'POST',
      token: org,
      body: JSON.stringify({ orgId: 'demo-org-1', sentence: 'cash support for 20 children' }),
    });
    expect(cash.status).toBe(400);

    const vague = await api('/api/ai/need-kit', {
      method: 'POST',
      token: org,
      body: JSON.stringify({ orgId: 'demo-org-1', sentence: 'help with our annual day' }),
    });
    expect(vague.body).toMatchObject({ ok: false, fallback: 'manual' });
  });

  it('publishes an edited kit and lets only the owner edit items, never below pledged', async () => {
    const org = await tokenFor('demo-org-owner-1');
    const published = await api('/api/needs', {
      method: 'POST',
      token: org,
      body: JSON.stringify({
        orgId: 'demo-org-1',
        title: 'Winter kits for 12 children',
        urgency: 'high',
        aiAssisted: true,
        items: [
          { category: 'blankets', title: 'Warm single-bed blankets', quantityWanted: 12 },
          { category: 'clothes', title: 'Winter sweaters', quantityWanted: 12 },
        ],
      }),
    });
    expect(published.status).toBe(201);
    expect(published.body.need.aiAssisted).toBe(true);
    expect(published.body.items).toHaveLength(2);
    const itemId = published.body.items[0].id as string;

    const intruder = await tokenFor('demo-org-owner-2');
    expect(
      (await api(`/api/need-items/${itemId}`, { method: 'PATCH', token: intruder, body: JSON.stringify({ quantityWanted: 1 }) })).status,
    ).toBe(403);

    // Seeded item demo-ni-1 already has 5 pledged.
    expect(
      (await api('/api/need-items/demo-ni-1', { method: 'PATCH', token: org, body: JSON.stringify({ quantityWanted: 2 }) })).status,
    ).toBe(400);

    const ok = await api(`/api/need-items/${itemId}`, {
      method: 'PATCH',
      token: org,
      body: JSON.stringify({ quantityWanted: 20, title: 'Thick single-bed blankets' }),
    });
    expect(ok.status).toBe(200);
    expect(ok.body.needItem).toMatchObject({ quantityWanted: 20, title: 'Thick single-bed blankets' });
  });
});

describe('Gap fixes', () => {
  it('rejects non-Hyderabad areas and a second organisation per staff account', async () => {
    const bad = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'far@example.com',
        password: 'Password123!',
        name: 'Far Away',
        area: 'Mumbai',
        roles: ['donor'],
        adultConfirmed: true,
      }),
    });
    expect(bad.status).toBe(400);

    const org = await tokenFor('demo-org-owner-1');
    const second = await api('/api/organisations', {
      method: 'POST',
      token: org,
      body: JSON.stringify({
        name: 'Second Home',
        description: 'Another home we would like to register.',
        area: 'Madhapur',
        address: 'Lane 9, Madhapur, Hyderabad',
        ...HOME_REGISTRATION,
        certificateKey: await uploadCertificate(baseUrl, org),
        adultStaffConfirmed: true,
      }),
    });
    expect(second.status).toBe(409);
  });

  it('hides the volunteer roster from anonymous users and slots/skills from donors', async () => {
    expect((await api('/api/volunteers')).status).toBe(401);
    const donor = await tokenFor('demo-donor-1');
    const res = await api('/api/volunteers', { token: donor });
    expect(res.status).toBe(200);
    expect(res.body.volunteers.every((v: { skills: string[]; freeSlots: string[] }) => v.skills.length === 0 && v.freeSlots.length === 0)).toBe(true);
  });
});
