import type { ListingAiDraft, NeedKitProposal, VoiceLanguage } from '../../shared/ai';
import type { AllowedCategory, ItemCondition, SelfAssignableRole, VolunteerHelpType } from '../../shared/constants';
import type { ImpactSummary } from '../../shared/impact';
import type { ModerationReason } from '../../shared/safety';
import type { PlannedRoute } from '../../shared/routing';
import type {
  GeoPin,
  TripFlag,
  TripPhase,
  TripPoint,
  TripView,
  AppNotification,
  Booking,
  HomeTask,
  Report,
  ReportTargetType,
  Certificate,
  CustodyCodesResponse,
  Message,
  Need,
  NeedItem,
  NeedUrgency,
  OrgRegistrationType,
  Organisation,
  TrustSummary,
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

const TOKEN_STORAGE_KEY = 'capeofcare_local_token';

export function getLocalToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setLocalToken(token: string | null) {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export class ApiError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(message: string, status: number, body: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** How requests leave the page. The demo answers them in the browser instead (src/demo/server.ts). */
export const transport = {
  fetch: (path: string, init: RequestInit): Promise<Response> => fetch(path, init),
  openStream: (path: string): EventSource => new EventSource(path),
};

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getLocalToken();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await transport.fetch(path, { ...init, headers });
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
  /** Local demo only (no email server): the code that would have been emailed. */
  devVerificationCode?: string;
}

/** What admins see: the home plus a short-lived link to its certificate. */
export type AdminOrganisation = Organisation & { certificateUrl?: string };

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
  offerToNeedItemId?: string;
}

export interface SearchParams {
  q?: string;
  category?: string;
  area?: string;
  urgency?: string;
}

function qs(params?: SearchParams): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  roles: string[];
  area: string;
  createdAt: string;
  isDemo?: boolean;
  suspended: boolean;
  listings: number;
  deliveries: number;
  hours: number;
  openReports: number;
}

export interface StuckHandoff {
  id: string;
  status: string;
  reason: string;
  attempts: number;
  listingTitle: string;
  orgName: string;
  donorName: string;
  volunteerName?: string;
  updatedAt: string;
}

export interface OfferView {
  listing: PublicListing;
  needItem: NeedItem;
  donorName: string;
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

export type HandoffPosition = { lat: number; lng: number; accuracy?: number };

export interface AdminLiveTrip {
  requestId: string;
  status: string;
  itemTitle: string;
  volunteerName: string;
  donorName: string;
  orgName: string;
  trip: TripView;
}

/** The local Express server (npm run dev). The AWS version is in api.aws.ts; api.ts picks one. */
export const localApi = {
  health: () => apiRequest<{ ok: boolean; mode: string; region: string; demo?: boolean }>('/api/health'),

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
    apiRequest<{ user: User; volunteerProfile?: VolunteerProfile; organisations: Organisation[]; trust?: TrustSummary }>('/api/auth/me'),

  verifyEmail: (code: string) =>
    apiRequest<{ user: User }>('/api/auth/verify-email', { method: 'POST', body: JSON.stringify({ code }) }),
  resendEmailCode: () =>
    apiRequest<{ message: string; devVerificationCode?: string }>('/api/auth/verify-email/resend', { method: 'POST' }),
  uploadCertificate: (payload: { fileName: string; mimeType: string; dataBase64: string }) =>
    apiRequest<{ certificateKey: string; fileName: string }>('/api/organisations/certificate', { method: 'POST', body: JSON.stringify(payload) }),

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
    registrationType: OrgRegistrationType;
    registrationNumber: string;
    darpanId?: string;
    contactPhone: string;
    certificateKey: string;
    adultStaffConfirmed: true;
  }) => apiRequest<{ organisation: Organisation }>('/api/organisations', { method: 'POST', body: JSON.stringify(payload) }),

  reviewOrganisation: (
    orgId: string,
    payload: {
      status: 'approved' | 'rejected';
      rejectionReason?: string;
      certificateChecked?: boolean;
      registrationChecked?: boolean;
      phoneChecked?: boolean;
      note?: string;
    },
  ) =>
    apiRequest<{ organisation: Organisation }>(`/api/admin/organisations/${orgId}/review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  removeListing: (listingId: string) =>
    apiRequest<{ listing: PublicListing }>(`/api/admin/listings/${listingId}/remove`, { method: 'POST' }),

  resetDemoSeed: () =>
    apiRequest<{ message: string; counts: Record<string, number> }>('/api/admin/seed', { method: 'POST' }),

  listNeeds: (params?: SearchParams) => apiRequest<{ needs: Need[]; needItems: NeedItem[] }>(`/api/needs${qs(params)}`),

  // Item 1: what to do next
  homeTasks: () => apiRequest<{ tasks: HomeTask[] }>('/api/home/tasks'),
  runTaskAction: (method: 'POST' | 'PATCH', path: string, body?: unknown) =>
    apiRequest<unknown>(path, { method, body: JSON.stringify(body ?? {}) }),

  // Item 4: notifications
  notifications: () => apiRequest<{ notifications: AppNotification[]; unreadCount: number }>('/api/notifications'),
  markNotificationRead: (id: string) => apiRequest<unknown>(`/api/notifications/${id}/read`, { method: 'POST' }),
  markAllNotificationsRead: () => apiRequest<unknown>('/api/notifications/read-all', { method: 'POST' }),

  // Item 5: account
  updateProfile: (payload: { name?: string; area?: string; addressPrivate?: string }) =>
    apiRequest<{ user: User }>('/api/auth/me', { method: 'PATCH', body: JSON.stringify(payload) }),
  changePassword: (payload: { currentPassword: string; newPassword: string }) =>
    apiRequest<{ token: string }>('/api/auth/password', { method: 'POST', body: JSON.stringify(payload) }),
  forgotPassword: (email: string) =>
    apiRequest<{ message: string; devResetLink?: string }>('/api/auth/forgot', { method: 'POST', body: JSON.stringify({ email }) }),
  resetPassword: (token: string, newPassword: string) =>
    apiRequest<{ token: string; user: User }>('/api/auth/reset', { method: 'POST', body: JSON.stringify({ token, newPassword }) }),

  // Items 2 & 3: offers and undo
  updateListing: (id: string, payload: Partial<ListingInput>) =>
    apiRequest<{ listing: PublicListing }>(`/api/listings/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  withdrawListing: (id: string) => apiRequest<{ listing: PublicListing }>(`/api/listings/${id}/withdraw`, { method: 'POST' }),
  cancelRequest: (id: string, reason?: string) =>
    apiRequest<unknown>(`/api/requests/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  releasePickup: (id: string) => apiRequest<unknown>(`/api/requests/${id}/release`, { method: 'POST' }),
  unlockRequest: (id: string) => apiRequest<unknown>(`/api/requests/${id}/unlock`, { method: 'POST' }),
  /** Change a posted need's priority. `alerted`: how many nearby volunteers were told it is urgent. */
  setNeedPriority: (id: string, urgency: NeedUrgency) =>
    apiRequest<{ need: Need; alerted: number }>(`/api/needs/${id}/priority`, { method: 'PATCH', body: JSON.stringify({ urgency }) }),
  closeNeed: (id: string) => apiRequest<{ need: Need }>(`/api/needs/${id}/close`, { method: 'POST' }),
  reopenNeed: (id: string) => apiRequest<{ need: Need }>(`/api/needs/${id}/reopen`, { method: 'POST' }),
  listOffers: () => apiRequest<{ offers: OfferView[] }>('/api/offers'),
  respondToOffer: (listingId: string, accept: boolean) =>
    apiRequest<unknown>(`/api/offers/${listingId}/respond`, { method: 'POST', body: JSON.stringify({ accept }) }),

  // Item 10: reports and admin
  report: (targetType: ReportTargetType, targetId: string, reason: string) =>
    apiRequest<{ message: string }>('/api/reports', { method: 'POST', body: JSON.stringify({ targetType, targetId, reason }) }),
  adminReports: () => apiRequest<{ reports: (Report & { target: string; reporterName?: string })[] }>('/api/admin/reports'),
  resolveReport: (id: string, action: 'remove' | 'dismiss') =>
    apiRequest<unknown>(`/api/admin/reports/${id}/resolve`, { method: 'POST', body: JSON.stringify({ action }) }),
  adminUsers: (q?: string) => apiRequest<{ users: AdminUserRow[] }>(`/api/admin/users${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  suspendUser: (id: string, suspended: boolean) =>
    apiRequest<unknown>(`/api/admin/users/${id}/suspend`, { method: 'POST', body: JSON.stringify({ suspended }) }),
  stuckHandoffs: () => apiRequest<{ handoffs: StuckHandoff[] }>('/api/admin/handoffs'),

  createNeed: (payload: {
    orgId: string;
    title: string;
    urgency: 'low' | 'medium' | 'high';
    items: { category: string; title: string; quantityWanted: number }[];
    aiAssisted?: boolean;
  }) => apiRequest<{ need: Need; items: NeedItem[]; alerted?: number }>('/api/needs', { method: 'POST', body: JSON.stringify(payload) }),

  listListings: (params?: SearchParams) => apiRequest<{ listings: PublicListing[] }>(`/api/listings${qs(params)}`),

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

  /**
   * Phase 10: a recorded need -> text (Amazon Transcribe). AWS only: in the local app the voice button
   * uses the browser's own speech recognition instead, so this is never called there.
   */
  transcribeNeedVoice: async (_payload: { orgId: string; language: VoiceLanguage; audio: Blob }): Promise<{ text: string }> => {
    throw new ApiError('Amazon Transcribe runs in the AWS version. Here the browser writes down your words.', 400, {});
  },

  updateNeedItem: (id: string, payload: { title?: string; quantityWanted?: number }) =>
    apiRequest<{ needItem: NeedItem }>(`/api/need-items/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  listSessions: (scope?: 'mine') => apiRequest<{ sessions: SessionView[] }>(`/api/sessions${scope ? '?scope=mine' : ''}`),
  createSession: (payload: { orgId: string; title: string; description?: string; skills: string[]; startsAt: string; hours: number; seats: number }) =>
    apiRequest<{ session: SessionView }>('/api/sessions', { method: 'POST', body: JSON.stringify(payload) }),
  requestApproval: (orgId: string) =>
    apiRequest<{ approval: VolunteerApproval }>(`/api/organisations/${encodeURIComponent(orgId)}/approvals`, { method: 'POST' }),
  listApprovals: () => apiRequest<{ approvals: ApprovalView[] }>('/api/approvals'),
  reviewApproval: (id: string, status: 'approved' | 'rejected', idSeen = false) =>
    apiRequest<{ approval: VolunteerApproval }>(`/api/approvals/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      body: JSON.stringify({ status, idSeen }),
    }),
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

  verifyPickupCode: (id: string, code: string, position?: HandoffPosition) =>
    apiRequest<{ request: RequestDetailView }>(`/api/requests/${id}/verify-pickup`, {
      method: 'POST',
      body: JSON.stringify({ code, position }),
    }),

  verifyDeliveryCode: (id: string, code: string, position?: HandoffPosition) =>
    apiRequest<{ request: RequestDetailView }>(`/api/requests/${id}/verify-delivery`, {
      method: 'POST',
      body: JSON.stringify({ code, position }),
    }),

  // Live delivery tracking
  sendLocation: (id: string, points: TripPoint[]) =>
    apiRequest<{ accepted: number; rejected: number; phase: TripPhase; trip?: TripView }>(`/api/requests/${id}/location`, {
      method: 'POST',
      body: JSON.stringify({ points }),
    }),
  getTrip: (id: string) => apiRequest<{ trip: TripView }>(`/api/requests/${id}/trip`),
  getTrail: (id: string) => apiRequest<{ points: TripPoint[] }>(`/api/requests/${id}/trail`),
  uploadHandoffPhoto: (id: string, payload: { stage: 'pickup' | 'delivery'; fileName: string; mimeType: string; dataBase64: string }) =>
    apiRequest<{ photoUrl: string; stage: string }>(`/api/requests/${id}/handoff-photo`, { method: 'POST', body: JSON.stringify(payload) }),
  simulateTrip: (id: string) => apiRequest<{ steps: number; everyMs: number }>(`/api/requests/${id}/simulate-trip`, { method: 'POST' }),
  adminLive: () => apiRequest<{ trips: AdminLiveTrip[] }>('/api/admin/live'),
  resolveTripFlag: (id: string, flagId: string, resolution: string) =>
    apiRequest<{ flag: TripFlag }>(`/api/requests/${id}/trip-flags/${encodeURIComponent(flagId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ resolution }),
    }),
  geocode: (address: string) =>
    apiRequest<{ lat: number; lng: number; precise: boolean }>('/api/geocode', { method: 'POST', body: JSON.stringify({ address }) }),
  setMyPin: (pin: { lat: number; lng: number; source: 'geocode' | 'manual' }) =>
    apiRequest<{ pin: GeoPin }>('/api/account/pin', { method: 'POST', body: JSON.stringify(pin) }),
  setOrgPin: (orgId: string, pin: { lat: number; lng: number; source: 'geocode' | 'manual' }) =>
    apiRequest<{ pin: GeoPin }>(`/api/organisations/${orgId}/pin`, { method: 'POST', body: JSON.stringify(pin) }),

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
    urgentEmailAlerts?: boolean;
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

  acceptDeliveryRequest: (requestId: string, locationConsent: boolean) =>
    apiRequest<MyRequestDetail>(`/api/requests/${encodeURIComponent(requestId)}/accept`, {
      method: 'POST',
      body: JSON.stringify({ locationConsent }),
    }),

  getMyRequests: () => apiRequest<{ requests: MyRequestDetail[] }>('/api/requests/mine'),
};
