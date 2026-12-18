import type { Need, NeedItem, Organisation, PublicListing, User, VolunteerProfile } from '../../shared/types';
import type { SelfAssignableRole, VolunteerHelpType } from '../../shared/constants';
import type {
  MatchOrganisationSummary,
  MatchSource,
  RankedListingMatch,
  RankedNeedMatch,
} from '../../shared/matching';
import type {
  DeliveryFeedItem,
  MyRequestDetail,
  SafeRequestView,
} from '../../shared/requests';

const TOKEN_STORAGE_KEY = 'sevasetu_local_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null) {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export const RUNTIME_MODE = (import.meta.env.VITE_RUNTIME_MODE as string) || 'local';

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export interface AuthResponse {
  token: string;
  user: User;
  volunteerProfile?: VolunteerProfile;
  organisations?: Organisation[];
}

export interface DemoPersona {
  id: string;
  name: string;
  email: string;
  roles: string[];
  area: string;
  orgStatus?: string;
  orgName?: string;
}

export interface VolunteerPublicSummary extends VolunteerProfile {
  name: string;
  area: string;
}

export interface NeedItemMatchesResponse {
  needItem: NeedItem;
  need: Need;
  organisation: MatchOrganisationSummary;
  remainingNeeded: number;
  radiusKm: number;
  candidateCount: number;
  maxCandidates: number;
  source: MatchSource;
  fallbackReason?: string;
  matches: RankedListingMatch[];
}

export interface ListingMatchesResponse {
  listing: PublicListing;
  radiusKm: number;
  candidateCount: number;
  maxCandidates: number;
  source: MatchSource;
  fallbackReason?: string;
  matches: RankedNeedMatch[];
}

export interface DeliveryFeedResponse {
  eligibleForDelivery: boolean;
  volunteerArea: string;
  freeSlots: string[];
  items: DeliveryFeedItem[];
}

export interface ReserveListingResponse {
  request: SafeRequestView;
  listing: PublicListing;
  needItem: NeedItem;
}

export const api = {
  health: () => apiRequest<{ ok: boolean; mode: string; region: string }>('/api/health'),

  signup: (payload: {
    email: string;
    password: string;
    name: string;
    area: string;
    addressPrivate?: string;
    roles: SelfAssignableRole[];
    adultConfirmed: true;
    volunteerHelpTypes?: VolunteerHelpType[];
    volunteerFreeSlots?: string[];
    volunteerSkills?: string[];
  }) => apiRequest<AuthResponse>('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) }),

  login: (payload: { email: string; password: string }) =>
    apiRequest<AuthResponse>('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) }),

  me: () =>
    apiRequest<{ user: User; volunteerProfile?: VolunteerProfile; organisations: Organisation[] }>('/api/auth/me'),

  updateRoles: (payload: {
    roles: SelfAssignableRole[];
    adultConfirmed?: boolean;
    volunteerHelpTypes?: VolunteerHelpType[];
    volunteerFreeSlots?: string[];
    volunteerSkills?: string[];
  }) => apiRequest<{ user: User; volunteerProfile?: VolunteerProfile }>('/api/auth/roles', {
    method: 'POST',
    body: JSON.stringify(payload),
  }),

  listDemoPersonas: () => apiRequest<{ personas: DemoPersona[] }>('/api/auth/demo-personas'),

  switchDemoPersona: (userId: string) =>
    apiRequest<AuthResponse>('/api/auth/demo-switch', { method: 'POST', body: JSON.stringify({ userId }) }),

  listOrganisations: () => apiRequest<{ organisations: Organisation[] }>('/api/organisations'),

  registerOrganisation: (payload: {
    name: string;
    description: string;
    area: string;
    address: string;
    adultStaffConfirmed: true;
  }) => apiRequest<{ organisation: Organisation }>('/api/organisations', { method: 'POST', body: JSON.stringify(payload) }),

  reviewOrganisation: (orgId: string, payload: { status: 'approved' | 'rejected'; rejectionReason?: string }) =>
    apiRequest<{ organisation: Organisation }>(`/api/admin/organisations/${orgId}/review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  removeListing: (listingId: string) =>
    apiRequest<{ listing: PublicListing }>(`/api/admin/listings/${listingId}/remove`, { method: 'POST' }),

  resetDemoSeed: () =>
    apiRequest<{ message: string; counts: Record<string, number> }>('/api/admin/seed', { method: 'POST' }),

  listNeeds: () => apiRequest<{ needs: Need[]; needItems: NeedItem[] }>('/api/needs'),

  createNeed: (payload: {
    orgId: string;
    title: string;
    urgency: 'low' | 'medium' | 'high';
    items: { category: string; title: string; quantityWanted: number }[];
  }) => apiRequest<{ need: Need; items: NeedItem[] }>('/api/needs', { method: 'POST', body: JSON.stringify(payload) }),

  listListings: () => apiRequest<{ listings: PublicListing[] }>('/api/listings'),

  listVolunteers: () => apiRequest<{ volunteers: VolunteerPublicSummary[] }>('/api/volunteers'),

  matchListingsForNeedItem: (needItemId: string, opts?: { radiusKm?: number; mode?: 'ai' | 'fallback' }) => {
    const params = new URLSearchParams();
    if (opts?.radiusKm !== undefined) params.set('radiusKm', String(opts.radiusKm));
    if (opts?.mode === 'fallback') params.set('mode', 'fallback');
    const qs = params.toString();
    return apiRequest<NeedItemMatchesResponse>(
      `/api/matches/need-item/${encodeURIComponent(needItemId)}${qs ? `?${qs}` : ''}`,
    );
  },

  matchNeedsForListing: (listingId: string, opts?: { radiusKm?: number; mode?: 'ai' | 'fallback' }) => {
    const params = new URLSearchParams();
    if (opts?.radiusKm !== undefined) params.set('radiusKm', String(opts.radiusKm));
    if (opts?.mode === 'fallback') params.set('mode', 'fallback');
    const qs = params.toString();
    return apiRequest<ListingMatchesResponse>(
      `/api/matches/listing/${encodeURIComponent(listingId)}${qs ? `?${qs}` : ''}`,
    );
  },

  updateVolunteerProfile: (payload: {
    area: string;
    helpTypes: VolunteerHelpType[];
    freeSlots: string[];
    skills: string[];
    adultConfirmed18Plus: true;
  }) =>
    apiRequest<{ user: User; volunteerProfile: VolunteerProfile }>('/api/volunteers/me', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  reserveListing: (payload: {
    listingId: string;
    needItemId: string;
    delivery: 'donor' | 'volunteer';
    meetingPlace?: string;
    meetingTime?: string;
  }) =>
    apiRequest<ReserveListingResponse>('/api/requests/reserve', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getDeliveryFeed: (opts?: { showAll?: boolean; radiusKm?: number }) => {
    const params = new URLSearchParams();
    if (opts?.showAll) params.set('showAll', 'true');
    if (opts?.radiusKm !== undefined) params.set('radiusKm', String(opts.radiusKm));
    const qs = params.toString();
    return apiRequest<DeliveryFeedResponse>(`/api/requests/delivery-feed${qs ? `?${qs}` : ''}`);
  },

  acceptDeliveryRequest: (requestId: string) =>
    apiRequest<MyRequestDetail>(`/api/requests/${encodeURIComponent(requestId)}/accept`, {
      method: 'POST',
    }),

  getMyRequests: () => apiRequest<{ requests: MyRequestDetail[] }>('/api/requests/mine'),
};
