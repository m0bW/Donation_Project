/**
 * The website's API on AWS (Amplify Gen 2): Cognito for accounts, AppSync for data, S3 for photos.
 * Every method has the same name, arguments and result as the local version (api.local.ts), so no page
 * needs to know which backend it talks to. api.ts picks one at build time from VITE_RUNTIME_MODE.
 */
import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/api';
import {
  confirmResetPassword,
  confirmSignUp,
  fetchAuthSession,
  resendSignUpCode,
  resetPassword as startPasswordReset,
  signIn,
  signOut,
  signUp,
  updatePassword,
} from 'aws-amplify/auth';
import { getUrl, uploadData } from 'aws-amplify/storage';
import { VOICE_MAX_BYTES, type ListingAiDraft, type NeedKitProposal } from '../../shared/ai';
import type { SelfAssignableRole, VolunteerHelpType } from '../../shared/constants';
import type { ModerationReason } from '../../shared/safety';
import type {
  Certificate,
  Need,
  NeedItem,
  Organisation,
  PublicListing,
  RequestDetailView,
  TripView,
  User,
  VolunteerProfile,
} from '../../shared/types';
import { ApiError, type AuthResponse, type SearchParams, type localApi } from './api.local';

type Api = typeof localApi;
type Result<K extends keyof Api> = Awaited<ReturnType<Api[K]>>;

// --- Set-up -------------------------------------------------------------------------------------

let region = 'ap-south-1';

/** Load the addresses of this deployment (written by `ampx` into public/amplify_outputs.json). */
export async function configureAmplify() {
  const res = await fetch('/amplify_outputs.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('amplify_outputs.json is missing. Deploy the backend first (see docs/DEPLOYMENT.md).');
  const outputs = await res.json();
  region = outputs?.data?.aws_region ?? outputs?.auth?.aws_region ?? region;
  Amplify.configure(outputs);
}

type GraphQLClient = {
  graphql: (options: { query: string; variables?: Record<string, unknown>; authMode?: 'userPool' | 'apiKey' }) => unknown;
};
let dataClient: GraphQLClient | null = null;
/** Created on first use, so the local build carries no Amplify set-up code. */
function client(): GraphQLClient {
  return (dataClient ??= generateClient() as unknown as GraphQLClient);
}

// --- Session ------------------------------------------------------------------------------------

/** "signed-in", or "pending" between sign-up and entering the email code. Lets auth.tsx know to ask me(). */
const SESSION_KEY = 'capeofcare_aws_session';
const PENDING_KEY = 'capeofcare_pending_signup';
const RESET_EMAIL_KEY = 'capeofcare_reset_email';

type SignupPayload = Parameters<Api['signup']>[0];
type PendingSignup = { email: string; profile?: Omit<SignupPayload, 'password'> };

/** Held in memory only, so the account can sign in right after the email code. Never stored. */
let pendingPassword: string | null = null;

function storage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function getAwsSessionMarker(): string | null {
  return storage('local')?.getItem(SESSION_KEY) ?? null;
}

export function setAwsSessionMarker(value: string | null) {
  if (value) {
    storage('local')?.setItem(SESSION_KEY, value);
    return;
  }
  storage('local')?.removeItem(SESSION_KEY);
  storage('session')?.removeItem(PENDING_KEY);
  pendingPassword = null;
  void signOut().catch(() => undefined);
}

function readPending(): PendingSignup | null {
  try {
    return JSON.parse(storage('session')?.getItem(PENDING_KEY) ?? 'null');
  } catch {
    return null;
  }
}

function savePending(pending: PendingSignup, password: string | null) {
  storage('session')?.setItem(PENDING_KEY, JSON.stringify(pending));
  pendingPassword = password;
  storage('local')?.setItem(SESSION_KEY, 'pending');
}

function clearPending() {
  storage('session')?.removeItem(PENDING_KEY);
  pendingPassword = null;
}

function pendingUser(p: PendingSignup): User {
  return {
    id: 'pending',
    email: p.email,
    roles: p.profile?.roles ?? [],
    name: p.profile?.name ?? p.email.split('@')[0],
    area: p.profile?.area ?? 'Madhapur',
    adultConfirmed: true,
    createdAt: new Date().toISOString(),
  };
}

async function signedInIdentity(): Promise<{ sub: string; groups: string[] } | null> {
  try {
    const session = await fetchAuthSession();
    const payload = session.tokens?.idToken?.payload;
    if (!payload?.sub) return null;
    const groups = payload['cognito:groups'];
    return { sub: String(payload.sub), groups: Array.isArray(groups) ? groups.map(String) : [] };
  } catch {
    return null;
  }
}

/** New Cognito groups only show up in a fresh token. */
async function refreshTokens() {
  await fetchAuthSession({ forceRefresh: true }).catch(() => undefined);
}

// --- Errors -------------------------------------------------------------------------------------

const COGNITO_MESSAGES: Record<string, [number, string]> = {
  UsernameExistsException: [409, 'An account with this email already exists. Sign in instead.'],
  NotAuthorizedException: [401, 'The email or password is not right.'],
  UserNotFoundException: [401, 'The email or password is not right.'],
  CodeMismatchException: [400, 'That code is not right. Check the email and try again.'],
  ExpiredCodeException: [400, 'That code has expired. Ask for a new one.'],
  InvalidPasswordException: [400, 'Choose a password of at least 8 characters.'],
  LimitExceededException: [429, 'Too many tries. Wait a few minutes and try again.'],
  TooManyRequestsException: [429, 'Too many tries. Wait a few minutes and try again.'],
};

function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  const name = (err as { name?: string })?.name ?? '';
  if (COGNITO_MESSAGES[name]) {
    const [status, message] = COGNITO_MESSAGES[name];
    return new ApiError(message, status, { error: message });
  }
  const gqlErrors = (err as { errors?: { message?: string; errorType?: string }[] })?.errors;
  const raw = gqlErrors?.[0]?.message ?? (err instanceof Error ? err.message : 'Something went wrong. Try again.');
  if (/^Unauthorized:|Not Authorized to access|UnauthorizedException/i.test(raw)) {
    const message = raw.replace(/^Unauthorized:\s*/, '');
    return new ApiError(/Not Authorized/i.test(message) ? 'You are not allowed to do that.' : message, 403, { error: message });
  }
  if (/^Forbidden:/.test(raw)) {
    const message = raw.replace(/^Forbidden:\s*/, '');
    return new ApiError(message, 403, { error: message });
  }
  if (/not found\.?$/i.test(raw)) return new ApiError(raw, 404, { error: raw });
  return new ApiError(raw, 400, { error: raw });
}

// --- GraphQL ------------------------------------------------------------------------------------

type ArgTypes = Record<string, string>;

/** Signed-in calls use the user pool; signed-out visitors use the public API key (read-only things). */
async function authModeFor(isPublic: boolean): Promise<'userPool' | 'apiKey'> {
  if (!isPublic) return 'userPool';
  return (await signedInIdentity()) ? 'userPool' : 'apiKey';
}

async function gql<T>(
  kind: 'query' | 'mutation',
  name: string,
  argTypes: ArgTypes = {},
  variables: Record<string, unknown> = {},
  opts: { selection?: string; isPublic?: boolean } = {},
): Promise<T> {
  const names = Object.keys(argTypes);
  const signature = names.length ? `(${names.map((k) => `$${k}: ${argTypes[k]}`).join(', ')})` : '';
  const args = names.length ? `(${names.map((k) => `${k}: $${k}`).join(', ')})` : '';
  const query = `${kind} Op${signature} { ${name}${args}${opts.selection ? ` ${opts.selection}` : ''} }`;
  const clean = Object.fromEntries(Object.entries(variables).filter(([, v]) => v !== undefined));
  try {
    const res = (await client().graphql({ query, variables: clean, authMode: await authModeFor(Boolean(opts.isPublic)) })) as {
      data?: Record<string, unknown>;
      errors?: { message: string }[];
    };
    if (res.errors?.length) throw { errors: res.errors };
    const value = res.data?.[name];
    return (typeof value === 'string' && !opts.selection ? parseJson(value) : value) as T;
  } catch (err) {
    throw toApiError(err);
  }
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** AWSJSON fields (verification, timeline, trip) can arrive as strings. */
function json<T>(value: unknown): T | undefined {
  if (value === null || value === undefined) return undefined;
  return (typeof value === 'string' ? parseJson(value) : value) as T;
}

const query = <T>(name: string, argTypes?: ArgTypes, variables?: Record<string, unknown>, opts?: { selection?: string; isPublic?: boolean }) =>
  gql<T>('query', name, argTypes, variables, opts);
const mutate = <T>(name: string, argTypes?: ArgTypes, variables?: Record<string, unknown>) => gql<T>('mutation', name, argTypes, variables);

const MODEL_FIELDS = {
  Organisation:
    'id ownerId name description area address lat lng status adultStaffConfirmed reviewedBy reviewedAt rejectionReason isDemo registrationType registrationNumber darpanId verification createdAt',
  Need: 'id orgId title urgency status aiAssisted isDemo createdAt',
  NeedItem: 'id needId orgId category title quantityWanted quantityPledged quantityReceived',
  Certificate: 'id userId volunteerName hours issuedAt',
  OrganisationPrivate: 'id orgId contactPhone certificateKey',
};

/** Every page of a model list (`listOrganisations`, `listNeeds`, ...). */
async function listModel<T>(model: keyof typeof MODEL_FIELDS, opts: { isPublic?: boolean } = {}): Promise<T[]> {
  const name = `list${model}s`;
  const all: T[] = [];
  let nextToken: string | null = null;
  do {
    const page: { items: T[]; nextToken?: string | null } = await query(
      name,
      { limit: 'Int', nextToken: 'String' },
      { limit: 500, nextToken },
      { selection: `{ items { ${MODEL_FIELDS[model]} } nextToken }`, isPublic: opts.isPublic },
    );
    all.push(...page.items.filter(Boolean));
    nextToken = page.nextToken ?? null;
  } while (nextToken);
  return all;
}

async function getModel<T>(model: 'NeedItem', id: string): Promise<T | null> {
  return query<T | null>(`get${model}`, { id: 'ID!' }, { id }, { selection: `{ ${MODEL_FIELDS[model]} }` });
}

// --- Shapes -------------------------------------------------------------------------------------

/** Drop GraphQL nulls so optional fields are undefined, as the local server sends them. */
function tidy<T>(row: T): T {
  if (!row || typeof row !== 'object') return row;
  return Object.fromEntries(Object.entries(row as Record<string, unknown>).filter(([, v]) => v !== null)) as T;
}

function toOrganisation(row: Record<string, unknown>): Organisation {
  return tidy({ ...row, verification: json(row.verification) }) as unknown as Organisation;
}

type MeResult = Result<'me'> & { needsProfile?: boolean };

// --- Files --------------------------------------------------------------------------------------

function toBlob(dataBase64: string, mimeType: string): Blob {
  const base64 = dataBase64.includes(',') ? dataBase64.split(',')[1] : dataBase64;
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: mimeType });
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
/** Recording formats browsers produce (Chrome, Edge, Firefox: WebM or Ogg; Safari: MP4). */
const AUDIO_EXT: Record<string, string> = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4', 'audio/x-m4a': 'm4a', 'audio/wav': 'wav' };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function newId(): string {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Upload into the caller's own folder (`<folder>/<identity id>/...`); returns the S3 key. */
async function uploadOwn(folder: 'listings' | 'handoffs' | 'certificates', prefix: string, dataBase64: string, mimeType: string) {
  const ext = EXT[mimeType];
  if (!ext) throw new ApiError('Use a JPG, PNG or WebP photo.', 400, {});
  const blob = toBlob(dataBase64, mimeType);
  try {
    const result = await uploadData({
      path: ({ identityId }) => `${folder}/${identityId}/${prefix}${newId()}.${ext}`,
      data: blob,
      options: { contentType: mimeType },
    }).result;
    return result.path;
  } catch (err) {
    throw toApiError(err);
  }
}

/** Upload a recording to voice/<identity id>/...; returns the S3 key. */
async function uploadVoice(audio: Blob): Promise<string> {
  const type = audio.type.split(';')[0].trim();
  const ext = AUDIO_EXT[type];
  if (!ext) throw new ApiError('This browser records in a format we cannot read. Type the need instead.', 400, {});
  if (audio.size > VOICE_MAX_BYTES) throw new ApiError('The recording is too long. Keep it under a minute.', 400, {});
  try {
    const result = await uploadData({
      path: ({ identityId }) => `voice/${identityId}/${newId()}.${ext}`,
      data: audio,
      options: { contentType: type },
    }).result;
    return result.path;
  } catch (err) {
    throw toApiError(err);
  }
}

async function ownUrl(path: string): Promise<string> {
  const { url } = await getUrl({ path, options: { expiresIn: 900 } });
  return url.toString();
}

/** analyzeListingPhoto checks and drafts in one call; the draft waits here for draftListing. */
const draftCache = new Map<string, Record<string, unknown>>();

// --- Home task buttons --------------------------------------------------------------------------

async function runTask(path: string, body: Record<string, unknown>): Promise<unknown> {
  let m: RegExpMatchArray | null;
  if ((m = path.match(/^\/api\/requests\/([^/]+)\/release$/))) return awsApi.releasePickup(decodeURIComponent(m[1]));
  if ((m = path.match(/^\/api\/requests\/([^/]+)\/unlock$/))) return awsApi.unlockRequest(decodeURIComponent(m[1]));
  if ((m = path.match(/^\/api\/offers\/([^/]+)\/respond$/))) return awsApi.respondToOffer(decodeURIComponent(m[1]), Boolean(body.accept));
  if ((m = path.match(/^\/api\/approvals\/([^/]+)\/review$/))) {
    return awsApi.reviewApproval(decodeURIComponent(m[1]), body.status as 'approved' | 'rejected', Boolean(body.idSeen));
  }
  if (path === '/api/requests/reserve') {
    return awsApi.reserveListing({
      listingId: String(body.listingId),
      needItemId: String(body.needItemId),
      delivery: (body.delivery as 'donor' | 'volunteer') ?? 'volunteer',
    });
  }
  throw new ApiError('This button is not available yet. Open the page instead.', 400, {});
}

// --- Account helpers ----------------------------------------------------------------------------

/** The signed-in person; creates their profile the first time (from the sign-up form, if we still have it). */
async function loadMe(): Promise<MeResult> {
  let me = await query<MeResult>('getMe');
  if (me.user) return normaliseMe(me);

  const pending = readPending();
  const identity = await signedInIdentity();
  const profile = pending?.profile;
  const email = pending?.email ?? '';
  await mutate('assignSelfRoles', ASSIGN_ROLES_ARGS, {
    roles: profile?.roles?.length ? profile.roles : identity?.groups.filter((g) => g !== 'admin').length ? identity.groups.filter((g) => g !== 'admin') : ['donor'],
    adultConfirmed: true,
    name: profile?.name ?? (email.split('@')[0] || 'New member'),
    area: profile?.area ?? 'Madhapur',
    volunteerHelpTypes: profile?.volunteerHelpTypes,
    volunteerFreeSlots: profile?.volunteerFreeSlots,
    volunteerSkills: profile?.volunteerSkills,
  });
  await refreshTokens();
  if (profile?.addressPrivate) {
    await mutate('updateMyProfile', { addressPrivate: 'String' }, { addressPrivate: profile.addressPrivate });
  }
  clearPending();
  me = await query<MeResult>('getMe');
  return normaliseMe(me);
}

function normaliseMe(me: MeResult): MeResult {
  return {
    ...me,
    user: tidy(me.user),
    volunteerProfile: me.volunteerProfile ? tidy(me.volunteerProfile) : undefined,
    organisations: (me.organisations ?? []).map((o) => toOrganisation(o as unknown as Record<string, unknown>)),
  };
}

const ASSIGN_ROLES_ARGS: ArgTypes = {
  roles: '[String]!',
  adultConfirmed: 'Boolean!',
  name: 'String',
  area: 'String',
  volunteerHelpTypes: '[String]',
  volunteerFreeSlots: '[String]',
  volunteerSkills: '[String]',
};

async function signInAndLoad(email: string, password: string): Promise<AuthResponse> {
  try {
    let res = await signIn({ username: email, password }).catch(async (err) => {
      if ((err as { name?: string })?.name === 'UserAlreadyAuthenticatedException') {
        await signOut();
        return signIn({ username: email, password });
      }
      throw err;
    });
    if (res.nextStep.signInStep === 'CONFIRM_SIGN_UP') {
      await resendSignUpCode({ username: email });
      savePending({ ...(readPending() ?? {}), email }, password);
      return { token: 'pending', user: pendingUser(readPending() ?? { email }) };
    }
    if (!res.isSignedIn) {
      res = res as typeof res;
      throw new ApiError('Finish signing in from the email we sent you, then try again.', 400, {});
    }
  } catch (err) {
    throw toApiError(err);
  }
  storage('local')?.setItem(SESSION_KEY, 'signed-in');
  const me = await loadMe();
  return { token: 'signed-in', user: me.user, volunteerProfile: me.volunteerProfile, organisations: me.organisations };
}

async function myListing(id: string): Promise<PublicListing> {
  const listings = await query<PublicListing[]>('listListingsView', { scope: 'String' }, { scope: 'mine' });
  const found = listings.find((l) => l.id === id);
  if (!found) throw new ApiError('Item not found.', 404, {});
  return tidy(found);
}

async function visibleOrganisations(): Promise<Organisation[]> {
  const identity = await signedInIdentity();
  const isAdmin = Boolean(identity?.groups.includes('admin'));
  const rows = (await listModel<Record<string, unknown>>('Organisation', { isPublic: true })).map(toOrganisation);
  if (isAdmin) {
    const privates = await listModel<{ id: string; contactPhone: string; certificateKey: string }>('OrganisationPrivate');
    return Promise.all(
      rows.map(async (org) => {
        const priv = privates.find((p) => p.id === org.id);
        const certificateUrl = priv?.certificateKey ? await ownUrl(priv.certificateKey).catch(() => undefined) : undefined;
        return { ...org, contactPhone: priv?.contactPhone, certificateKey: priv?.certificateKey, certificateUrl };
      }),
    );
  }
  return rows
    .filter((o) => o.status === 'approved' || (identity && o.ownerId === identity.sub))
    .map((o) =>
      identity && o.ownerId === identity.sub
        ? o
        : { ...o, verification: o.verification ? { ...o.verification, checkedBy: '', note: undefined } : undefined },
    );
}

async function requestDetail(id: string): Promise<RequestDetailView> {
  const detail = await query<RequestDetailView>('getRequestDetail', { requestId: 'ID!' }, { requestId: id });
  return tidy(detail);
}

// --- The API ------------------------------------------------------------------------------------

export const awsApi: Api = {
  health: async () => ({ ok: true, mode: 'aws', region, demo: false }),

  // Accounts ------------------------------------------------------------------------------------
  signup: async (payload) => {
    const { password, ...profile } = payload;
    try {
      await signUp({ username: payload.email, password, options: { userAttributes: { email: payload.email } } });
    } catch (err) {
      throw toApiError(err);
    }
    const pending = { email: payload.email, profile };
    savePending(pending, password);
    return { token: 'pending', user: pendingUser(pending) };
  },

  login: async ({ email, password }) => signInAndLoad(email, password),

  me: async () => {
    if (!(await signedInIdentity())) {
      const pending = readPending();
      if (getAwsSessionMarker() === 'pending' && pending) return { user: pendingUser(pending), organisations: [] };
      throw new ApiError('Sign in first.', 401, {});
    }
    const me = await loadMe();
    return { user: me.user, volunteerProfile: me.volunteerProfile, organisations: me.organisations, trust: me.trust };
  },

  verifyEmail: async (code) => {
    const pending = readPending();
    if (!pending) {
      if (await signedInIdentity()) return { user: (await loadMe()).user };
      throw new ApiError('Sign in again to confirm your email.', 401, {});
    }
    try {
      await confirmSignUp({ username: pending.email, confirmationCode: code });
    } catch (err) {
      throw toApiError(err);
    }
    if (!pendingPassword) {
      clearPending();
      storage('local')?.removeItem(SESSION_KEY);
      throw new ApiError('Email confirmed. Sign in with your password to continue.', 401, {});
    }
    const res = await signInAndLoad(pending.email, pendingPassword);
    return { user: res.user };
  },

  resendEmailCode: async () => {
    const pending = readPending();
    if (!pending) return { message: 'Your email is already confirmed.' };
    try {
      await resendSignUpCode({ username: pending.email });
    } catch (err) {
      throw toApiError(err);
    }
    return { message: `We sent a new code to ${pending.email}.` };
  },

  uploadCertificate: async ({ fileName, mimeType, dataBase64 }) => ({
    certificateKey: await uploadOwn('certificates', '', dataBase64, mimeType),
    fileName,
  }),

  updateRoles: async (payload) => {
    await mutate('assignSelfRoles', ASSIGN_ROLES_ARGS, { ...payload, adultConfirmed: payload.adultConfirmed ?? true });
    await refreshTokens();
    const me = await loadMe();
    return { user: me.user, volunteerProfile: me.volunteerProfile };
  },

  // Demo-only features of the local app.
  listDemoPersonas: async () => ({ personas: [] }),
  switchDemoPersona: async () => {
    throw new ApiError('Demo accounts exist only in the local app.', 400, {});
  },
  resetDemoSeed: async () => {
    throw new ApiError('Demo data exists only in the local app.', 400, {});
  },
  simulateTrip: async () => {
    throw new ApiError('The demo drive exists only in the local app.', 400, {});
  },

  // Homes ---------------------------------------------------------------------------------------
  listOrganisations: async () => ({ organisations: await visibleOrganisations() }),

  registerOrganisation: async (payload) => {
    const row = await mutate<Record<string, unknown>>(
      'registerOrganisation',
      {
        name: 'String!',
        description: 'String!',
        area: 'String!',
        address: 'String!',
        registrationType: 'String!',
        registrationNumber: 'String!',
        darpanId: 'String',
        contactPhone: 'String!',
        certificateKey: 'String!',
        adultStaffConfirmed: 'Boolean!',
      },
      payload,
    );
    return { organisation: toOrganisation(row) };
  },

  reviewOrganisation: async (orgId, payload) => {
    const row = await mutate<Record<string, unknown>>(
      'reviewOrganisation',
      {
        orgId: 'ID!',
        status: 'String!',
        rejectionReason: 'String',
        certificateChecked: 'Boolean',
        registrationChecked: 'Boolean',
        phoneChecked: 'Boolean',
        note: 'String',
      },
      { orgId, ...payload },
    );
    return { organisation: toOrganisation(row) };
  },

  setOrgPin: async (orgId, pin) =>
    mutate<Result<'setOrgPin'>>('setOrganisationPin', { orgId: 'ID!', lat: 'Float!', lng: 'Float!', source: 'String' }, { orgId, ...pin }),
  setMyPin: async (pin) => mutate<Result<'setMyPin'>>('setMyPin', { lat: 'Float!', lng: 'Float!', source: 'String' }, pin),
  geocode: async (address) => query<Result<'geocode'>>('geocodeAddress', { address: 'String!' }, { address }),

  // Needs ---------------------------------------------------------------------------------------
  listNeeds: async (params?: SearchParams) => {
    const [orgs, needs, items] = await Promise.all([
      visibleOrganisations(),
      listModel<Need>('Need', { isPublic: true }),
      listModel<NeedItem>('NeedItem', { isPublic: true }),
    ]);
    const visibleOrgIds = new Set(orgs.map((o) => o.id));
    const q = (params?.q ?? '').trim().toLowerCase();
    const itemsOf = (id: string) => items.filter((i) => i.needId === id);
    const filtered = needs
      .map(tidy)
      .filter((n) => visibleOrgIds.has(n.orgId))
      .filter((n) => !q || `${n.title} ${itemsOf(n.id).map((i) => i.title).join(' ')}`.toLowerCase().includes(q))
      .filter((n) => !params?.category || itemsOf(n.id).some((i) => i.category === params.category))
      .filter((n) => !params?.area || orgs.find((o) => o.id === n.orgId)?.area === params.area)
      .filter((n) => !params?.urgency || n.urgency === params.urgency);
    const ids = new Set(filtered.map((n) => n.id));
    return { needs: filtered, needItems: items.filter((i) => ids.has(i.needId)) };
  },

  createNeed: async (payload) =>
    mutate<Result<'createNeed'>>(
      'createNeedSecure',
      { orgId: 'ID!', title: 'String!', urgency: 'String!', items: 'AWSJSON!', aiAssisted: 'Boolean' },
      { ...payload, items: JSON.stringify(payload.items) },
    ),

  proposeNeedKit: async (payload) =>
    mutate<{ ok: true; proposal: NeedKitProposal; source: string }>('proposeNeedKit', { orgId: 'ID!', sentence: 'String!' }, payload),

  transcribeNeedVoice: async ({ orgId, language, audio }) => {
    const audioKey = await uploadVoice(audio);
    const { jobId } = await mutate<{ jobId: string }>(
      'startVoiceTranscription',
      { orgId: 'ID!', audioKey: 'String!', language: 'String!' },
      { orgId, audioKey, language },
    );
    // A short clip usually takes 10 to 30 seconds.
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      await sleep(2500);
      const res = await query<{ status: 'working' | 'done' | 'failed'; text?: string; message?: string }>(
        'getVoiceTranscription',
        { jobId: 'String!' },
        { jobId },
      );
      if (res.status === 'done') return { text: res.text ?? '' };
      if (res.status === 'failed') throw new ApiError(res.message ?? 'Could not write down the recording. Type the need instead.', 400, {});
    }
    throw new ApiError('Writing down the recording took too long. Type the need instead.', 400, {});
  },

  updateNeedItem: async (id, payload) => ({
    needItem: await mutate<NeedItem>('updateNeedItemSecure', { id: 'ID!', title: 'String', quantityWanted: 'Int' }, { id, ...payload }),
  }),

  setNeedPriority: async (id, urgency) => {
    const res = await mutate<{ need: Need; alerted: number }>('setNeedPriority', { needId: 'ID!', urgency: 'String!' }, { needId: id, urgency });
    return { need: tidy(res.need), alerted: res.alerted };
  },
  closeNeed: async (id) => ({ need: tidy(await mutate<Need>('setNeedStatus', { needId: 'ID!', open: 'Boolean!' }, { needId: id, open: false })) }),
  reopenNeed: async (id) => ({ need: tidy(await mutate<Need>('setNeedStatus', { needId: 'ID!', open: 'Boolean!' }, { needId: id, open: true })) }),

  // Home screen and notifications -------------------------------------------------------------
  homeTasks: async () => ({ tasks: await query<Result<'homeTasks'>['tasks']>('getHomeTasks') }),
  runTaskAction: async (_method, path, body) => runTask(path, (body ?? {}) as Record<string, unknown>),
  notifications: async () => {
    const res = await query<Result<'notifications'>>('listMyNotifications');
    return { notifications: res.notifications.map(tidy), unreadCount: res.unreadCount };
  },
  markNotificationRead: async (id) => mutate('markNotificationsRead', { id: 'ID' }, { id }),
  markAllNotificationsRead: async () => mutate('markNotificationsRead'),

  // Account -------------------------------------------------------------------------------------
  updateProfile: async (payload) => {
    await mutate('updateMyProfile', { name: 'String', area: 'String', addressPrivate: 'String' }, payload);
    return { user: (await loadMe()).user };
  },

  changePassword: async ({ currentPassword, newPassword }) => {
    try {
      await updatePassword({ oldPassword: currentPassword, newPassword });
    } catch (err) {
      const e = toApiError(err);
      if ((err as { name?: string })?.name === 'NotAuthorizedException') throw new ApiError('Your current password is not right.', 400, {});
      throw e;
    }
    return { token: 'signed-in' };
  },

  forgotPassword: async (email) => {
    try {
      await startPasswordReset({ username: email });
    } catch (err) {
      // Same reply whether or not the account exists.
      if ((err as { name?: string })?.name !== 'UserNotFoundException') throw toApiError(err);
    }
    storage('session')?.setItem(RESET_EMAIL_KEY, email);
    return { message: 'If an account uses this email, we have sent it a 6-digit code. Enter it on the next page.' };
  },

  resetPassword: async (code, newPassword) => {
    const email = storage('session')?.getItem(RESET_EMAIL_KEY);
    if (!email) throw new ApiError('Start again from "Forgot your password?".', 400, {});
    try {
      await confirmResetPassword({ username: email, confirmationCode: code, newPassword });
    } catch (err) {
      throw toApiError(err);
    }
    storage('session')?.removeItem(RESET_EMAIL_KEY);
    const res = await signInAndLoad(email, newPassword);
    return { token: res.token, user: res.user };
  },

  // Items ---------------------------------------------------------------------------------------
  listListings: async (params?: SearchParams) => {
    const listings = (await query<PublicListing[]>('listListingsView', { scope: 'String' }, {}, { isPublic: true })).map(tidy);
    const q = (params?.q ?? '').trim().toLowerCase();
    return {
      listings: listings
        .filter((l) => !q || `${l.title} ${l.description}`.toLowerCase().includes(q))
        .filter((l) => !params?.category || l.category === params.category)
        .filter((l) => !params?.area || l.area === params.area),
    };
  },

  myListings: async () => ({
    listings: (await query<PublicListing[]>('listListingsView', { scope: 'String' }, { scope: 'mine' })).map(tidy),
  }),

  uploadListingPhoto: async ({ mimeType, dataBase64 }) => {
    const photoKey = await uploadOwn('listings', '', dataBase64, mimeType);
    const res = await mutate<Record<string, unknown>>('analyzeListingPhoto', { photoKey: 'String!', hint: 'String' }, { photoKey });
    if (res.blocked) {
      const reasons = (res.reasons ?? []) as ModerationReason[];
      throw new ApiError(reasons[0]?.message ?? 'This photo cannot be used.', 422, { blocked: true, reasons });
    }
    draftCache.set(photoKey, res);
    return { photoKey, photoUrl: await ownUrl(photoKey), moderation: { allowed: true as const, checkedBy: 'rekognition' } };
  },

  draftListing: async ({ photoKey, hint }) => {
    let res = draftCache.get(photoKey);
    if (!res || hint) res = await mutate<Record<string, unknown>>('analyzeListingPhoto', { photoKey: 'String!', hint: 'String' }, { photoKey, hint });
    draftCache.delete(photoKey);
    if (res.blocked) {
      const reasons = (res.reasons ?? []) as ModerationReason[];
      throw new ApiError(reasons[0]?.message ?? 'This photo cannot be used.', 422, { blocked: true, reasons });
    }
    if (res.ok) return { ok: true as const, draft: res.draft as ListingAiDraft, source: String(res.source ?? 'bedrock') };
    return {
      ok: false as const,
      fallback: 'manual' as const,
      reason: String(res.reason ?? 'unavailable'),
      message: String(res.message ?? 'Fill in the details yourself.'),
      source: String(res.source ?? 'bedrock'),
    };
  },

  createListing: async (payload) => {
    const row = await mutate<{ id: string }>(
      'createListingSecure',
      {
        photoKeys: '[String]',
        offerToNeedItemId: 'ID',
        deliveryPreference: 'String',
        category: 'String!',
        condition: 'String!',
        quantity: 'Int!',
        title: 'String!',
        description: 'String!',
        pickupSlot: 'String',
        addressPrivate: 'String',
        aiAssisted: 'Boolean',
      },
      { ...payload },
    );
    return { listing: await myListing(row.id) };
  },

  updateListing: async (id, payload) => {
    await mutate(
      'updateListingSecure',
      {
        id: 'ID!',
        title: 'String',
        description: 'String',
        quantity: 'Int',
        category: 'String',
        condition: 'String',
        pickupSlot: 'String',
        deliveryPreference: 'String',
      },
      {
        id,
        title: payload.title,
        description: payload.description,
        quantity: payload.quantity,
        category: payload.category,
        condition: payload.condition,
        pickupSlot: payload.pickupSlot,
        deliveryPreference: payload.deliveryPreference,
      },
    );
    return { listing: await myListing(id) };
  },

  withdrawListing: async (id) => {
    await mutate('withdrawListing', { id: 'ID!' }, { id });
    return { listing: await myListing(id) };
  },

  removeListing: async (listingId) => ({
    listing: tidy(await mutate<PublicListing>('removeListing', { listingId: 'ID!' }, { listingId })),
  }),

  listOffers: async () => ({ offers: await query<Result<'listOffers'>['offers']>('listOffers') }),
  respondToOffer: async (listingId, accept) => mutate('respondToOffer', { listingId: 'ID!', accept: 'Boolean!' }, { listingId, accept }),

  matchListingsForNeedItem: async (needItemId, opts) =>
    query<Result<'matchListingsForNeedItem'>>(
      'matchListingsForNeedItem',
      { needItemId: 'ID!', radiusKm: 'Float', mode: 'String' },
      { needItemId, radiusKm: opts?.radiusKm, mode: opts?.mode },
    ),
  matchNeedsForListing: async (listingId, opts) =>
    query<Result<'matchNeedsForListing'>>(
      'matchNeedsForListing',
      { listingId: 'ID!', radiusKm: 'Float', mode: 'String' },
      { listingId, radiusKm: opts?.radiusKm, mode: opts?.mode },
    ),

  reserveListing: async (payload) => {
    const res = await mutate<{ requestId: string; delivery: 'donor' | 'volunteer' }>(
      'reserveListing',
      { listingId: 'ID!', needItemId: 'ID!', delivery: 'String', meetingPlace: 'String', meetingTime: 'String' },
      payload,
    );
    const [detail, needItem] = await Promise.all([requestDetail(res.requestId), getModel<NeedItem>('NeedItem', payload.needItemId)]);
    const { listingTitle: _t, ...request } = detail;
    return {
      request: request as unknown as Result<'reserveListing'>['request'],
      listing: { id: payload.listingId } as PublicListing,
      needItem: needItem ?? detail.needItem,
    };
  },

  // Reports and admin ---------------------------------------------------------------------------
  report: async (targetType, targetId, reason) =>
    mutate<{ message: string }>('createReportSecure', { targetType: 'String!', targetId: 'ID!', reason: 'String!' }, { targetType, targetId, reason }),
  adminReports: async () => ({ reports: (await query<Result<'adminReports'>['reports']>('listReportsView')).map(tidy) }),
  resolveReport: async (id, action) => mutate('resolveReport', { id: 'ID!', action: 'String!' }, { id, action }),
  adminUsers: async (q) => ({ users: await query<Result<'adminUsers'>['users']>('listUsersAdmin', { q: 'String' }, { q }) }),
  suspendUser: async (id, suspended) => mutate('suspendUser', { id: 'ID!', suspended: 'Boolean!' }, { id, suspended }),
  stuckHandoffs: async () => ({ handoffs: await query<Result<'stuckHandoffs'>['handoffs']>('listStuckDeliveries') }),
  adminLive: async () => ({ trips: await query<Result<'adminLive'>['trips']>('listLiveTrips') }),
  resolveTripFlag: async (id, flagId, resolution) => {
    await mutate('resolveTripFlag', { requestId: 'ID!', flagId: 'String!', resolution: 'String!' }, { requestId: id, flagId, resolution });
    return { flag: { id: flagId } as Result<'resolveTripFlag'>['flag'] };
  },

  // Volunteering --------------------------------------------------------------------------------
  updateVolunteerProfile: async (payload) => {
    const res = await mutate<{ refreshTokens?: boolean }>(
      'saveVolunteerProfile',
      {
        area: 'String!',
        helpTypes: '[String]!',
        freeSlots: '[String]!',
        skills: '[String]',
        urgentEmailAlerts: 'Boolean',
        adultConfirmed18Plus: 'Boolean!',
      },
      payload,
    );
    if (res?.refreshTokens) await refreshTokens();
    const me = await loadMe();
    return { user: me.user, volunteerProfile: me.volunteerProfile as VolunteerProfile };
  },

  listVolunteers: async () => ({ volunteers: [] }),

  listSessions: async (scope) => ({ sessions: (await query<Result<'listSessions'>['sessions']>('listSessionsView', { scope: 'String' }, { scope })).map(tidy) }),
  createSession: async (payload) => ({
    session: await mutate<Result<'createSession'>['session']>(
      'createSessionSecure',
      { orgId: 'ID!', title: 'String!', description: 'String', skills: '[String]', startsAt: 'String!', hours: 'Float!', seats: 'Int!' },
      payload,
    ),
  }),
  requestApproval: async (orgId) => ({ approval: await mutate<Result<'requestApproval'>['approval']>('requestVolunteerApproval', { orgId: 'ID!' }, { orgId }) }),
  listApprovals: async () => ({ approvals: (await query<Result<'listApprovals'>['approvals']>('listVolunteerApprovalsView')).map(tidy) }),
  reviewApproval: async (id, status, idSeen = false) => ({
    approval: await mutate<Result<'reviewApproval'>['approval']>('reviewVolunteerApproval', { id: 'ID!', status: 'String!', idSeen: 'Boolean' }, { id, status, idSeen }),
  }),
  bookSession: async (id) => {
    const res = await mutate<{ bookingId: string }>('bookSession', { sessionId: 'ID!' }, { sessionId: id });
    return { booking: { id: res.bookingId, sessionId: id, status: 'booked' } as Result<'bookSession'>['booking'] };
  },
  cancelBooking: async (id) => {
    await mutate('cancelBooking', { bookingId: 'ID!' }, { bookingId: id });
    return { booking: { id, status: 'cancelled' } as Result<'cancelBooking'>['booking'] };
  },
  sessionBookings: async (id) => ({ bookings: (await query<Result<'sessionBookings'>['bookings']>('listSessionBookings', { sessionId: 'ID!' }, { sessionId: id })).map(tidy) }),
  confirmBooking: async (id, payload) => {
    const res = await mutate<{ status: string; hoursConfirmed: number }>(
      'confirmBooking',
      { bookingId: 'ID!', attended: 'Boolean!', hours: 'Float' },
      { bookingId: id, ...payload },
    );
    return { booking: { id, status: res.status, hoursConfirmed: res.hoursConfirmed } as Result<'confirmBooking'>['booking'] };
  },
  issueCertificate: async () => ({ certificate: tidy(await mutate<Certificate>('issueCertificate')) }),
  myCertificates: async () => ({ certificates: (await listModel<Certificate>('Certificate')).map(tidy) }),
  verifyCertificate: async (id) => {
    const res = await query<Result<'verifyCertificate'> | null>(
      'verifyCertificate',
      { id: 'ID!' },
      { id },
      { selection: '{ volunteerName hours issuedAt }', isPublic: true },
    );
    if (!res) throw new ApiError('Certificate not found.', 404, {});
    return res;
  },
  pooledRoute: async () => query<Result<'pooledRoute'>>('getPooledRoute'),

  // Deliveries ----------------------------------------------------------------------------------
  getDeliveryFeed: async (opts) => {
    const res = await query<Result<'getDeliveryFeed'>>('listDeliveryFeed', { showAll: 'Boolean' }, { showAll: opts?.showAll });
    return { ...res, volunteerArea: res.volunteerArea ?? '', freeSlots: res.freeSlots ?? [] };
  },

  acceptDeliveryRequest: async (requestId, locationConsent) => {
    await mutate('acceptDeliveryRequest', { requestId: 'ID!', locationConsent: 'Boolean' }, { requestId, locationConsent });
    const detail = await requestDetail(requestId);
    return { request: detail as unknown as Result<'acceptDeliveryRequest'>['request'], listing: { id: detail.listingId } as PublicListing };
  },

  listRequests: async () => ({ requests: (await query<RequestDetailView[]>('listMyRequests')).map(tidy) }),
  getMyRequests: async () => ({
    requests: (await query<RequestDetailView[]>('listMyRequests')).map((d) => ({
      request: tidy(d) as unknown as Result<'getMyRequests'>['requests'][number]['request'],
      listing: { id: d.listingId, title: d.listingTitle, photoUrls: d.listingPhotoUrls } as unknown as PublicListing,
      needItem: d.needItem,
      donorPickupAddress: d.donorAddressPrivate,
      donorCoords: d.donorLat !== undefined && d.donorLng !== undefined ? { lat: d.donorLat, lng: d.donorLng } : undefined,
    })),
  }),
  getRequest: async (id) => ({ request: await requestDetail(id) }),
  getRequestCodes: async (id) => query<Result<'getRequestCodes'>>('getRequestCodes', { requestId: 'ID!' }, { requestId: id }),

  verifyPickupCode: async (id, code, position) => {
    await mutate(
      'verifyPickupCode',
      { requestId: 'ID!', code: 'String!', lat: 'Float', lng: 'Float', accuracy: 'Float' },
      { requestId: id, code, ...position },
    );
    return { request: await requestDetail(id) };
  },
  verifyDeliveryCode: async (id, code, position) => {
    await mutate(
      'verifyDeliveryCode',
      { requestId: 'ID!', code: 'String!', lat: 'Float', lng: 'Float', accuracy: 'Float' },
      { requestId: id, code, ...position },
    );
    return { request: await requestDetail(id) };
  },

  cancelRequest: async (id, reason) => mutate('cancelDelivery', { requestId: 'ID!', reason: 'String' }, { requestId: id, reason }),
  releasePickup: async (id) => mutate('releasePickup', { requestId: 'ID!' }, { requestId: id }),
  unlockRequest: async (id) => mutate('unlockDelivery', { requestId: 'ID!' }, { requestId: id }),

  // Live tracking -------------------------------------------------------------------------------
  sendLocation: async (id, points) =>
    mutate<Result<'sendLocation'>>('updateTripLocation', { requestId: 'ID!', points: 'AWSJSON!' }, { requestId: id, points: JSON.stringify(points) }),
  getTrip: async (id) => query<{ trip: TripView }>('getTrip', { requestId: 'ID!' }, { requestId: id }),
  getTrail: async (id) => query<Result<'getTrail'>>('getTripTrail', { requestId: 'ID!' }, { requestId: id }),
  uploadHandoffPhoto: async (id, { stage, mimeType, dataBase64 }) => {
    const photoKey = await uploadOwn('handoffs', `${stage}-`, dataBase64, mimeType);
    const res = await mutate<Record<string, unknown>>(
      'attachHandoffPhoto',
      { requestId: 'ID!', stage: 'String!', photoKey: 'String!' },
      { requestId: id, stage, photoKey },
    );
    if (res.blocked) {
      const reasons = (res.reasons ?? []) as ModerationReason[];
      throw new ApiError(reasons[0]?.message ?? 'This photo cannot be used.', 422, { blocked: true, reasons });
    }
    return { photoUrl: await ownUrl(photoKey), stage };
  },

  // Chat ----------------------------------------------------------------------------------------
  listMessages: async (id) => ({ messages: await query<Result<'listMessages'>['messages']>('listRequestMessages', { requestId: 'ID!' }, { requestId: id }) }),
  sendMessage: async (id, text) => ({
    message: await mutate<Result<'sendMessage'>['message']>('sendRequestMessage', { requestId: 'ID!', text: 'String!' }, { requestId: id, text }),
  }),
  // The delivery page falls back to polling plus the trip subscription below.
  getStreamToken: async () => {
    throw new ApiError('Live stream is not used on AWS.', 400, {});
  },

  // Impact --------------------------------------------------------------------------------------
  getImpact: async (includeDemo = true) =>
    query<Result<'getImpact'>>('getImpactSummary', { includeDemo: 'Boolean' }, { includeDemo }, { isPublic: true }),
};

/** Calls `onSignal` whenever this delivery's trip changes. Returns a function that stops listening. */
export function subscribeToTripSignals(requestId: string, onSignal: () => void): () => void {
  const observable = client().graphql({
    query: 'subscription OnTripSignal($requestId: ID!) { onTripSignal(requestId: $requestId) { requestId phase at } }',
    variables: { requestId },
  }) as unknown as { subscribe: (o: { next: () => void; error: () => void }) => { unsubscribe: () => void } };
  const sub = observable.subscribe({ next: () => onSignal(), error: () => undefined });
  return () => sub.unsubscribe();
}

export type { SelfAssignableRole, VolunteerHelpType };
