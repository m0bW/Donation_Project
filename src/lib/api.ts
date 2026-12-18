import type { ListingAiDraft, NeedKitProposal } from '../../shared/ai';
import type { AllowedCategory, ItemCondition, SelfAssignableRole, VolunteerHelpType } from '../../shared/constants';
import type { ImpactSummary } from '../../shared/impact';
import type { ModerationReason } from '../../shared/safety';
import type { PlannedRoute } from '../../shared/routing';
import type {
  Booking,
  Certificate,
  CustodyCodesResponse,
  Message,
  Need,
  NeedItem,
  Organisation,
  PublicListing,
  RequestDetailView,
  Session,
  User,
  VolunteerApproval,
  VolunteerProfile,
} from '../../shared/types';
import type {
  MatchOrganisationSummary,
  MatchSource,
  RankedListingMatch,
  RankedNeedMatch,
} from '../../shared/matching';
import type { DeliveryFeedItem, MyRequestDetail, SafeRequestView } from '../../shared/requests';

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

export class ApiError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(message: string, status: number, body: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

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
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data ?? {});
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

export type AiFallback = { ok: false; fallback: 'manual'; reason: string; message: string; source: string };

export interface PhotoUploadBlocked {
  blocked: true;
  reasons: ModerationReason[];
}

export interface ListingInput {
  photoKeys: string[];
  category: AllowedCategory;
  condition: ItemCondition;
  quantity: number;
  title: string;
  description: string;
  pickupSlot?: string;
  deliveryPreference?: 'volunteer' | 'donor';
  addressPrivate?: string;
  aiAssisted?: boolean;
}

/** Read a File as a data URL (base64) for the JSON upload endpoint. */
export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the file. Choose it again.'));
    reader.readAsDataURL(file);
  });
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

// --- Flow 9 -----------------------------------------------------------------------------
export interface SessionView extends Session {
  orgName: string;
  orgArea: string;
  seatsLeft: number;
  started: boolean;
  myBooking: Booking | null;
  myApprovalStatus: 'pending' | 'approved' | 'rejected' | null;
}
export interface ApprovalView extends VolunteerApproval {
  orgName?: string;
  volunteerName?: string;
  volunteerArea?: string;
  volunteerSkills: string[];
  volunteerHours: number;
}
export interface PooledRouteResponse {
  requestCount: number;
  pooled: boolean;
  start: { lat: number; lng: number };
  route: PlannedRoute;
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
    aiAssisted?: boolean;
  }) => apiRequest<{ need: Need; items: NeedItem[] }>('/api/needs', { method: 'POST', body: JSON.stringify(payload) }),

  listListings: () => apiRequest<{ listings: PublicListing[] }>('/api/listings'),

  myListings: () => apiRequest<{ listings: PublicListing[] }>('/api/listings/mine'),

  // Flow 2
  uploadListingPhoto: (payload: { fileName: string; mimeType: string; dataBase64: string }) =>
    apiRequest<{ photoKey: string; photoUrl: string; moderation: { allowed: true; checkedBy: string } }>(
      '/api/listings/photo',
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  draftListing: (payload: { photoKey: string; hint?: string }) =>
    apiRequest<{ ok: true; draft: ListingAiDraft; source: string } | AiFallback>('/api/ai/listing-draft', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createListing: (payload: ListingInput) =>
    apiRequest<{ listing: PublicListing }>('/api/listings', { method: 'POST', body: JSON.stringify(payload) }),

  // Flow 3
  proposeNeedKit: (payload: { orgId: string; sentence: string }) =>
    apiRequest<{ ok: true; proposal: NeedKitProposal; source: string } | AiFallback>('/api/ai/need-kit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateNeedItem: (id: string, payload: { title?: string; quantityWanted?: number }) =>
    apiRequest<{ needItem: NeedItem }>(`/api/need-items/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  listSessions: (scope?: 'mine') => apiRequest<{ sessions: SessionView[] }>(`/api/sessions${scope ? '?scope=mine' : ''}`),
  createSession: (payload: { orgId: string; title: string; description?: string; skills: string[]; startsAt: string; hours: number; seats: number }) =>
    apiRequest<{ session: SessionView }>('/api/sessions', { method: 'POST', body: JSON.stringify(payload) }),
  requestApproval: (orgId: string) =>
    apiRequest<{ approval: VolunteerApproval }>(`/api/organisations/${encodeURIComponent(orgId)}/approvals`, { method: 'POST' }),
  listApprovals: () => apiRequest<{ approvals: ApprovalView[] }>('/api/approvals'),
  reviewApproval: (id: string, status: 'approved' | 'rejected') =>
    apiRequest<{ approval: VolunteerApproval }>(`/api/approvals/${encodeURIComponent(id)}/review`, { method: 'POST', body: JSON.stringify({ status }) }),
  bookSession: (id: string) => apiRequest<{ booking: Booking }>(`/api/sessions/${id}/book`, { method: 'POST' }),
  cancelBooking: (id: string) => apiRequest<{ booking: Booking }>(`/api/bookings/${id}/cancel`, { method: 'POST' }),
  sessionBookings: (id: string) => apiRequest<{ bookings: (Booking & { volunteerName: string })[] }>(`/api/sessions/${id}/bookings`),
  confirmBooking: (id: string, payload: { attended: boolean; hours?: number }) =>
    apiRequest<{ booking: Booking }>(`/api/bookings/${id}/confirm`, { method: 'POST', body: JSON.stringify(payload) }),
  issueCertificate: () => apiRequest<{ certificate: Certificate }>('/api/certificates', { method: 'POST' }),
  myCertificates: () => apiRequest<{ certificates: Certificate[] }>('/api/certificates/mine'),
  verifyCertificate: (id: string) =>
    apiRequest<{ volunteerName: string; hours: number; issuedAt: string }>(`/api/verify/${encodeURIComponent(id)}`),
  pooledRoute: () => apiRequest<PooledRouteResponse>('/api/routes/pooled'),

  listVolunteers: () => apiRequest<{ volunteers: VolunteerPublicSummary[] }>('/api/volunteers'),

  // Flows 6 & 7: Chain of custody, participant chat & conditional address reveal
  listRequests: () => apiRequest<{ requests: RequestDetailView[] }>('/api/requests'),

  getRequest: (id: string) => apiRequest<{ request: RequestDetailView }>(`/api/requests/${id}`),

  getRequestCodes: (id: string) => apiRequest<CustodyCodesResponse>(`/api/requests/${id}/codes`),

  verifyPickupCode: (id: string, code: string) =>
    apiRequest<{ request: RequestDetailView }>(`/api/requests/${id}/verify-pickup`, {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  verifyDeliveryCode: (id: string, code: string) =>
    apiRequest<{ request: RequestDetailView }>(`/api/requests/${id}/verify-delivery`, {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  listMessages: (id: string) => apiRequest<{ messages: Message[] }>(`/api/requests/${id}/messages`),

  sendMessage: (id: string, text: string) =>
    apiRequest<{ message: Message }>(`/api/requests/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),

  getStreamToken: (id: string) =>
    apiRequest<{ streamToken: string }>(`/api/requests/${id}/stream-token`, { method: 'POST' }),


  // Flow 8
  getImpact: (includeDemo = true) =>
    apiRequest<ImpactSummary>(`/api/impact?includeDemo=${includeDemo ? 'true' : 'false'}`),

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
