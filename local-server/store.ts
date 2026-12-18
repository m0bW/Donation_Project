import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEMO_LISTINGS,
  DEMO_NEED_ITEMS,
  DEMO_NEEDS,
  DEMO_ORGANISATIONS,
  DEMO_USERS,
  DEMO_VOLUNTEERS,
  buildDemoSessionData,
} from '../shared/seedData';
import type {
  AppNotification,
  LocationPoint,
  Booking,
  Certificate,
  Listing,
  MediaAsset,
  Message,
  Need,
  NeedItem,
  Organisation,
  EmailVerification,
  PasswordReset,
  Report,
  Request as DonationRequest,
  Session,
  User,
  VolunteerApproval,
  VolunteerProfile,
} from '../shared/types';

export interface DatabaseState {
  users: User[];
  passwords: Record<string, string>;
  volunteerProfiles: VolunteerProfile[];
  organisations: Organisation[];
  volunteerApprovals: VolunteerApproval[];
  needs: Need[];
  needItems: NeedItem[];
  listings: Listing[];
  requests: DonationRequest[];
  sessions: Session[];
  bookings: Booking[];
  certificates: Certificate[];
  messages: Message[];
  media: MediaAsset[];
  notifications: AppNotification[];
  passwordResets: PasswordReset[];
  emailVerifications: EmailVerification[];
  /** Raw live-tracking positions, deleted after 30 days. */
  locationPoints: LocationPoint[];
  reports: Report[];
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, originalHex] = storedHash.split(':');
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function createInitialSeedState(): DatabaseState {
  const demoPasswordHash = hashPassword('DemoPass123!');
  const passwords: Record<string, string> = {};
  for (const user of DEMO_USERS) {
    passwords[user.id] = demoPasswordHash;
  }

  const sessionData = buildDemoSessionData();
  return {
    users: structuredClone(DEMO_USERS),
    passwords,
    volunteerProfiles: structuredClone(DEMO_VOLUNTEERS),
    organisations: structuredClone(DEMO_ORGANISATIONS),
    volunteerApprovals: sessionData.volunteerApprovals,
    needs: structuredClone(DEMO_NEEDS),
    needItems: structuredClone(DEMO_NEED_ITEMS),
    listings: structuredClone(DEMO_LISTINGS),
    requests: [],
    sessions: sessionData.sessions,
    bookings: sessionData.bookings,
    certificates: [],
    messages: [],
    media: [],
    notifications: [],
    passwordResets: [],
    emailVerifications: [],
    locationPoints: [],
    reports: [],
  };
}

/** Fill collections added in later phases so an older db.json keeps loading. */
function withAllCollections(parsed: Partial<DatabaseState>): DatabaseState {
  const empty = createInitialSeedState();
  const state = { ...empty, ...parsed } as DatabaseState;
  for (const key of Object.keys(empty) as (keyof DatabaseState)[]) {
    if (state[key] === undefined || state[key] === null) {
      (state as unknown as Record<string, unknown>)[key] = empty[key];
    }
  }
  return state;
}

const SAFE_MEDIA_KEY = /^((listings|handoffs)\/[A-Za-z0-9-]+\/[A-Za-z0-9-]+\.(jpg|png|webp)|certificates\/[A-Za-z0-9-]+\/[A-Za-z0-9-]+\.(jpg|png|webp|pdf))$/;

export function isSafeMediaKey(key: string): boolean {
  return SAFE_MEDIA_KEY.test(key);
}

export interface LocalStore {
  getState(): DatabaseState;
  save(): void;
  resetDemoData(): DatabaseState;
  /** Private media (local mirror of the S3 bucket). Keys are validated by isSafeMediaKey. */
  putMedia(key: string, bytes: Uint8Array): void;
  getMedia(key: string): Buffer | undefined;
  deleteMedia(key: string): void;
}

export function createMemoryStore(): LocalStore {
  let state = createInitialSeedState();
  const media = new Map<string, Buffer>();
  return {
    getState: () => state,
    save: () => {
      // No-op in memory mode
    },
    resetDemoData: () => {
      state = createInitialSeedState();
      return state;
    },
    putMedia: (key, bytes) => {
      if (!isSafeMediaKey(key)) throw new Error('Unsafe media key');
      media.set(key, Buffer.from(bytes));
    },
    getMedia: (key) => (isSafeMediaKey(key) ? media.get(key) : undefined),
    deleteMedia: (key) => {
      media.delete(key);
    },
  };
}

export function createFileStore(filePath = path.resolve(process.cwd(), 'local-server/.data/db.json')): LocalStore {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  let state: DatabaseState;
  if (fs.existsSync(filePath)) {
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      state = withAllCollections(JSON.parse(raw) as Partial<DatabaseState>);
    } catch {
      state = createInitialSeedState();
      fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf-8');
    }
  } else {
    state = createInitialSeedState();
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf-8');
  }

  const save = () => {
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf-8');
  };

  const mediaRoot = path.join(dir, 'media');
  const mediaPath = (key: string) => {
    if (!isSafeMediaKey(key)) throw new Error('Unsafe media key');
    return path.join(mediaRoot, ...key.split('/'));
  };

  return {
    getState: () => state,
    save,
    resetDemoData: () => {
      state = createInitialSeedState();
      save();
      return state;
    },
    putMedia: (key, bytes) => {
      const target = mediaPath(key);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes);
    },
    getMedia: (key) => {
      if (!isSafeMediaKey(key)) return undefined;
      const target = mediaPath(key);
      return fs.existsSync(target) ? fs.readFileSync(target) : undefined;
    },
    deleteMedia: (key) => {
      if (!isSafeMediaKey(key)) return;
      fs.rmSync(mediaPath(key), { force: true });
    },
  };
}
