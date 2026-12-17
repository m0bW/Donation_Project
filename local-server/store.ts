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
} from '../shared/seedData';
import type {
  Booking,
  Certificate,
  Listing,
  Message,
  Need,
  NeedItem,
  Organisation,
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

  return {
    users: structuredClone(DEMO_USERS),
    passwords,
    volunteerProfiles: structuredClone(DEMO_VOLUNTEERS),
    organisations: structuredClone(DEMO_ORGANISATIONS),
    volunteerApprovals: [],
    needs: structuredClone(DEMO_NEEDS),
    needItems: structuredClone(DEMO_NEED_ITEMS),
    listings: structuredClone(DEMO_LISTINGS),
    requests: [],
    sessions: [],
    bookings: [],
    certificates: [],
    messages: [],
  };
}

export interface LocalStore {
  getState(): DatabaseState;
  save(): void;
  resetDemoData(): DatabaseState;
}

export function createMemoryStore(): LocalStore {
  let state = createInitialSeedState();
  return {
    getState: () => state,
    save: () => {
      // No-op in memory mode
    },
    resetDemoData: () => {
      state = createInitialSeedState();
      return state;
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
      state = JSON.parse(raw) as DatabaseState;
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

  return {
    getState: () => state,
    save,
    resetDemoData: () => {
      state = createInitialSeedState();
      save();
      return state;
    },
  };
}
