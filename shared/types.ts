import type { AllowedCategory, ItemCondition, UserRole, VolunteerHelpType } from './constants';

export type OrgStatus = 'pending' | 'approved' | 'rejected';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
export type NeedUrgency = 'low' | 'medium' | 'high';
export type NeedStatus = 'draft' | 'open' | 'fulfilled' | 'closed';
export type ListingStatus = 'draft' | 'available' | 'reserved' | 'donated' | 'removed';
export type DeliveryMode = 'donor' | 'volunteer';
export type RequestStatus = 'pending' | 'accepted' | 'picked_up' | 'delivered' | 'cancelled';
export type BookingStatus = 'booked' | 'attended' | 'cancelled';

export interface User {
  id: string;
  email: string;
  roles: UserRole[];
  name: string;
  area: string;
  addressPrivate?: string;
  lat?: number;
  lng?: number;
  adultConfirmed: boolean;
  isDemo?: boolean;
  createdAt: string;
  /** Sessions issued before this time are rejected (set when the password changes). */
  passwordChangedAt?: string;
  /** Set by an admin: the account can't sign in or act. */
  suspended?: boolean;
  /** Set when the person enters the 6-digit code sent to their email. */
  emailVerifiedAt?: string;
  /** Exact pickup spot, confirmed on a map. Private: used only for trips. */
  pin?: GeoPin;
}

export type PublicUserView = Omit<User, 'addressPrivate' | 'lat' | 'lng'>;

export interface VolunteerProfile {
  userId: string;
  helpTypes: VolunteerHelpType[];
  freeSlots: string[];
  skills: string[];
  hours: number;
  adultConfirmed18Plus: boolean;
  /** Opted in to emails about urgent needs near them (Phase 10). In-app alerts need no opt-in. */
  urgentEmailAlerts?: boolean;
  isDemo?: boolean;
}

export interface Organisation {
  id: string;
  ownerId: string;
  name: string;
  description?: string;
  area: string;
  address: string;
  lat: number;
  lng: number;
  status: OrgStatus;
  adultStaffConfirmed: boolean;
  reviewedBy?: string;
  reviewedAt?: string;
  rejectionReason?: string;
  /** Legal registration, checked by an admin before approval. */
  registrationType?: OrgRegistrationType;
  registrationNumber?: string;
  /** NGO Darpan unique ID (NITI Aayog), when the home has one. */
  darpanId?: string;
  contactPhone?: string;
  /** Private media key of the uploaded registration certificate (admin and owner only). */
  certificateKey?: string;
  verification?: OrgVerification;
  /** Exact drop-off spot (the gate), confirmed on a map. Private: used only for trips. */
  pin?: GeoPin;
  isDemo?: boolean;
  createdAt: string;
}

export type OrgRegistrationType = 'cci' | 'trust' | 'society' | 'section8';

/** What the admin actually checked before approving a home. All three are required. */
export interface OrgVerification {
  certificateChecked: boolean;
  registrationChecked: boolean;
  phoneChecked: boolean;
  note?: string;
  checkedBy: string;
  checkedAt: string;
}

/** What other people can see about how far a person has been verified. */
export interface TrustSummary {
  emailVerified: boolean;
  /** Names of homes whose staff saw this volunteer's photo ID in person. */
  idCheckedBy: string[];
  completedDeliveries: number;
  /** Volunteer hours confirmed by homes (sessions and deliveries). */
  confirmedHours: number;
  activePickups: number;
  /** Trip warnings no admin has resolved yet. Three pause new claims. */
  openTripFlags: number;
}

export interface EmailVerification {
  userId: string;
  codeHash: string;
  expiresAt: string;
  attempts: number;
}

export interface VolunteerApproval {
  id: string;
  orgId: string;
  userId: string;
  status: ApprovalStatus;
  /** Staff confirmed they saw the volunteer's original photo ID in person and the name matched. */
  idChecked?: boolean;
  idCheckedBy?: string;
  reviewedAt?: string;
  createdAt?: string;
  isDemo?: boolean;
}

export interface Need {
  id: string;
  orgId: string;
  title: string;
  /** The home's priority for this need: high = Urgent, medium = Soon, low = When possible. */
  urgency: NeedUrgency;
  /** When volunteers were alerted that this need is urgent. They are alerted once per need. */
  urgentAlertedAt?: string;
  status: NeedStatus;
  aiAssisted?: boolean;
  isDemo?: boolean;
  createdAt: string;
}

export interface NeedItem {
  id: string;
  needId: string;
  orgId: string;
  category: AllowedCategory;
  title: string;
  quantityWanted: number;
  /** Cumulative: everything promised so far, INCLUDING what has already been received. */
  quantityPledged: number;
  quantityReceived: number;
}

export interface Listing {
  id: string;
  donorId: string;
  photoKeys: string[];
  category: AllowedCategory;
  condition: ItemCondition;
  quantity: number;
  title: string;
  description: string;
  area: string;
  pickupSlot?: string;
  /** Donor's choice: drop it off themselves, or have an 18+ volunteer collect it. */
  deliveryPreference?: DeliveryMode;
  /** "I can give this": the need item the donor offered this listing to (the home accepts or declines). */
  offeredToNeedItemId?: string;
  /** Why a listing left circulation: removed by an admin, or withdrawn by the donor. */
  removedReason?: 'admin' | 'withdrawn';
  addressPrivate?: string;
  lat?: number;
  lng?: number;
  status: ListingStatus;
  aiAssisted?: boolean;
  isDemo?: boolean;
  createdAt: string;
}

/** Listing as served to other users: exact location stripped, photos as short-lived signed URLs. */
export type PublicListing = Omit<Listing, 'addressPrivate' | 'lat' | 'lng'> & { photoUrls?: string[] };

/** An uploaded photo that passed moderation (local dev mirror of a private S3 object). */
export interface MediaAsset {
  key: string;
  ownerId: string;
  mimeType: string;
  sizeBytes: number;
  originalName: string;
  createdAt: string;
}

export interface TimelineEvent {
  status: string;
  at: string;
  actorRole: string;
  note?: string;
}

export interface Request {
  id: string;
  listingId: string;
  needItemId: string;
  orgId: string;
  donorId: string;
  delivery: DeliveryMode;
  volunteerId?: string;
  status: RequestStatus;
  meetingPlace?: string;
  meetingTime?: string;
  pickupCodeHash?: string;
  deliveryCodeHash?: string;
  codeSalt?: string;
  attempts: number;
  timeoutScheduleName?: string;
  /** Flow 9: an accepted pickup must be confirmed before this time or it returns to the feed. */
  pickupDeadline?: string;
  /** Live tracking: present once a volunteer has claimed the pickup. */
  trip?: Trip;
  /** Earlier trips on this request (a volunteer handed it back or timed out). Kept for accountability. */
  pastTrips?: Trip[];
  timeline: TimelineEvent[];
  createdAt: string;
}

// --- Live delivery tracking --------------------------------------------------------------------

export interface GeoPin {
  lat: number;
  lng: number;
  source: 'geocode' | 'manual';
  confirmedAt: string;
}

/**
 * Where a volunteer delivery is, as donors and homes see it:
 * to_pickup → at_pickup → (pickup code) → to_home → arriving → (delivery code) → delivered.
 * `ended` means cancelled, handed back or timed out.
 */
export type TripPhase = 'to_pickup' | 'at_pickup' | 'to_home' | 'arriving' | 'delivered' | 'ended';

export interface TripPoint {
  lat: number;
  lng: number;
  /** Metres, as reported by the phone. */
  accuracy?: number;
  at: string;
}

export type TripFlagKind = 'signal_lost' | 'stopped' | 'off_route' | 'impossible_jump' | 'handoff_far';

export interface TripFlag {
  id: string;
  kind: TripFlagKind;
  at: string;
  detail: string;
  /** signal_lost first reminds the volunteer, then tells the home and admins. */
  escalated?: boolean;
  /** Location came back after an escalated gap; still waits for an admin. */
  recoveredAt?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  resolution?: string;
}

/** Proof of one handoff: the volunteer's photo of the item and where the code was entered. */
export interface HandoffRecord {
  photoKey?: string;
  photoAt?: string;
  /** Metres between the phone and the confirmed spot when the code was entered. */
  distanceM?: number;
  /** True when within range of a confirmed pin; false when far; undefined when no pin or no position. */
  verified?: boolean;
  at?: string;
}

export interface Trip {
  volunteerId: string;
  phase: TripPhase;
  consentAt: string;
  startedAt: string;
  endedAt?: string;
  lastPoint?: TripPoint;
  etaMinutes?: number;
  etaAt?: string;
  etaSource?: 'amazon-location' | 'estimate';
  distanceTravelledKm: number;
  flags: TripFlag[];
  pickup?: HandoffRecord;
  delivery?: HandoffRecord;
  /** Watchdog state: where the volunteer has been standing still since. */
  stillSince?: TripPoint;
  /** Watchdog state: the closest the volunteer has come to the home, and when. */
  closestToHomeM?: number;
  closestToHomeAt?: string;
}

/** One raw position report. Kept 30 days for audit, then deleted; only the trip summary stays. */
export interface LocationPoint {
  requestId: string;
  volunteerId: string;
  lat: number;
  lng: number;
  accuracy?: number;
  speed?: number;
  heading?: number;
  recordedAt: string;
  receivedAt: string;
}

/** What one viewer may see of a trip (filtered by role and phase through Cedar). */
export interface TripView {
  phase: TripPhase;
  startedAt: string;
  endedAt?: string;
  etaMinutes?: number;
  etaAt?: string;
  etaSource?: Trip['etaSource'];
  distanceTravelledKm: number;
  /** Only when this viewer may see the live position. */
  position?: TripPoint;
  /** When the last position arrived, even if the position itself is hidden. */
  lastSeenAt?: string;
  pickupTarget?: { lat: number; lng: number; confirmed: boolean };
  dropTarget?: { lat: number; lng: number; confirmed: boolean };
  pickup?: HandoffRecord & { photoUrl?: string };
  delivery?: HandoffRecord & { photoUrl?: string };
  /** Home staff, admins and the volunteer see flags; donors don't. */
  flags?: TripFlag[];
  canSeePosition: boolean;
}

export interface Session {
  id: string;
  orgId: string;
  title: string;
  skills: string[];
  startsAt: string;
  hours: number;
  seats: number;
  seatsBooked: number;
  description?: string;
  createdAt?: string;
  isDemo?: boolean;
}

export interface Booking {
  id: string;
  sessionId: string;
  orgId: string;
  userId: string;
  status: BookingStatus;
  hoursConfirmed: number;
  createdAt?: string;
  confirmedAt?: string;
  isDemo?: boolean;
}

export interface Certificate {
  id: string;
  userId: string;
  volunteerName: string;
  hours: number;
  issuedAt: string;
}

export interface Message {
  id: string;
  requestId: string;
  senderId: string;
  senderRole: 'donor' | 'volunteer' | 'organisation';
  text: string;
  createdAt: string;
}

export type RequestParticipantRole = 'donor' | 'volunteer' | 'organisation';

export interface RequestDetailView {
  id: string;
  listingId: string;
  needItemId: string;
  orgId: string;
  donorId: string;
  volunteerId?: string;
  delivery: DeliveryMode;
  status: RequestStatus;
  meetingPlace?: string;
  meetingTime?: string;
  attempts: number;
  attemptsRemaining: number;
  locked: boolean;
  timeline: TimelineEvent[];
  createdAt: string;
  viewerRole: RequestParticipantRole;
  listingTitle: string;
  listingCategory: AllowedCategory;
  listingQuantity: number;
  listingArea: string;
  listingPhotoUrls: string[];
  orgName: string;
  orgArea: string;
  orgAddress: string;
  needTitle: string;
  needItemTitle: string;
  needItem: NeedItem;
  donorName: string;
  volunteerName?: string;
  /** Flow 9: claim expires (returns to the feed) if pickup is not confirmed by then. */
  pickupDeadline?: string;
  /** Revealed strictly to the donor or to the assigned volunteer while status is accepted or picked_up. */
  donorAddressPrivate?: string;
  donorLat?: number;
  donorLng?: number;
  trip?: TripView;
}

export interface CustodyCodesResponse {
  pickupCode?: string;
  deliveryCode?: string;
  locked: boolean;
  attemptsRemaining: number;
}

// --- Usability: notifications, account recovery, to-do list -------------------------------

export type NotificationKind =
  | 'org_reviewed'
  | 'reserved'
  | 'offer_received'
  | 'offer_declined'
  | 'claimed'
  | 'picked_up'
  | 'delivered'
  | 'released'
  | 'cancelled'
  | 'unlocked'
  | 'message'
  | 'approval_requested'
  | 'approval_reviewed'
  | 'hours_confirmed'
  | 'report_resolved'
  | 'org_submitted'
  | 'trip_update'
  | 'trip_alert'
  | 'urgent_need';

export interface AppNotification {
  id: string;
  userId: string;
  kind: NotificationKind;
  title: string;
  body?: string;
  /** In-app path to open, e.g. /requests/req-123 */
  link?: string;
  createdAt: string;
  readAt?: string;
}

export interface PasswordReset {
  /** sha256 of the one-time token; the token itself is never stored. */
  tokenHash: string;
  userId: string;
  expiresAt: string;
  usedAt?: string;
}

export type TaskRole = 'donor' | 'volunteer' | 'organisation' | 'admin' | 'everyone';

/** One inline button on a to-do item; runs an API call, then the list refreshes. */
export interface TaskAction {
  label: string;
  method: 'POST' | 'PATCH';
  path: string;
  body?: Record<string, unknown>;
  tone?: 'primary' | 'secondary' | 'danger';
}

/** One "what to do next" line on the home screen. */
export interface HomeTask {
  id: string;
  role: TaskRole;
  /** Lower comes first. */
  priority: number;
  title: string;
  detail?: string;
  href?: string;
  hrefLabel?: string;
  actions?: TaskAction[];
  tone?: 'urgent' | 'normal' | 'done';
}

// --- Admin tools ---------------------------------------------------------------------------
export type ReportTargetType = 'listing' | 'need' | 'message' | 'user' | 'organisation';

export interface Report {
  id: string;
  reporterId: string;
  targetType: ReportTargetType;
  targetId: string;
  reason: string;
  status: 'open' | 'removed' | 'dismissed';
  createdAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
}
