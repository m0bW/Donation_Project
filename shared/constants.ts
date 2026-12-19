export const ALLOWED_CATEGORIES = [
  'clothes',
  'books',
  'toys',
  'stationery',
  'blankets',
  'utensils',
] as const;

export type AllowedCategory = (typeof ALLOWED_CATEGORIES)[number];

export const ITEM_CONDITIONS = ['new', 'like_new', 'good', 'fair'] as const;
export type ItemCondition = (typeof ITEM_CONDITIONS)[number];

export const USER_ROLES = ['donor', 'volunteer', 'organisation', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const SELF_ASSIGNABLE_ROLES = ['donor', 'volunteer', 'organisation'] as const;
export type SelfAssignableRole = (typeof SELF_ASSIGNABLE_ROLES)[number];

export const VOLUNTEER_HELP_TYPES = ['delivery', 'time', 'both'] as const;
export type VolunteerHelpType = (typeof VOLUNTEER_HELP_TYPES)[number];

export const VOLUNTEER_TIME_SLOTS = [
  { id: 'weekday_am', label: 'Weekday Morning (8am–12pm)' },
  { id: 'weekday_eve', label: 'Weekday Evening (5pm–8pm)' },
  { id: 'sat_am', label: 'Saturday Morning (9am–1pm)' },
  { id: 'sat_pm', label: 'Saturday Afternoon (2pm–6pm)' },
  { id: 'sun_am', label: 'Sunday Morning (9am–1pm)' },
  { id: 'sun_pm', label: 'Sunday Afternoon (2pm–6pm)' },
] as const;

export const PROHIBITED_ITEM_KEYWORDS = [
  'cash',
  'money',
  'rupee',
  'inr',
  'upi',
  'cooked food',
  'biryani',
  'rice meal',
  'perishable',
  'medicine',
  'tablet',
  'syrup',
  'capsule',
  'antibiotic',
  'insulin',
  'paracetamol',
] as const;

export const HYDERABAD_LOCALITIES: Record<string, { lat: number; lng: number }> = {
  Madhapur: { lat: 17.4483, lng: 78.3915 },
  'Banjara Hills': { lat: 17.4156, lng: 78.4347 },
  'Jubilee Hills': { lat: 17.4326, lng: 78.4071 },
  Secunderabad: { lat: 17.4399, lng: 78.4983 },
  Gachibowli: { lat: 17.4401, lng: 78.3489 },
  Kukatpally: { lat: 17.4948, lng: 78.3996 },
  Kondapur: { lat: 17.4622, lng: 78.3568 },
  Ameerpet: { lat: 17.4375, lng: 78.4483 },
  Begumpet: { lat: 17.4437, lng: 78.4682 },
  'LB Nagar': { lat: 17.3457, lng: 78.5522 },
};

export const HYDERABAD_AREA_NAMES = Object.keys(HYDERABAD_LOCALITIES);

// --- Media (Flow 2) ---
export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// --- AI (Flows 2 & 3) ---
export const DEFAULT_BEDROCK_MODEL_ID = 'apac.amazon.nova-lite-v1:0';
export const AI_TIMEOUT_MS = 8000;
export const MODERATION_MIN_CONFIDENCE = 60;
export const MAX_KIT_ITEMS = 8;

// --- Flow 9 ---
/** An accepted pickup returns to the feed if not picked up within this many minutes. */
export const DEFAULT_PICKUP_TIMEOUT_MINUTES = 180;
/** Average city speed for route time estimates when no routing service is available. */
export const CITY_SPEED_KMH = 18;
export const MAX_SESSION_HOURS = 12;
/** Wrong 6-digit codes allowed per delivery before code entry locks. */
export const MAX_CUSTODY_ATTEMPTS = 5;

export const CATEGORY_LABELS: Record<AllowedCategory, string> = {
  clothes: 'Clothes',
  books: 'Books',
  toys: 'Toys',
  stationery: 'Stationery',
  blankets: 'Blankets',
  utensils: 'Utensils',
};

export const CONDITION_LABELS: Record<ItemCondition, string> = {
  new: 'New',
  like_new: 'Like new',
  good: 'Good',
  fair: 'Fair',
};

/** Need priority (stored as `urgency`), most urgent first: Urgent, Soon, When possible. */
export const NEED_PRIORITIES = ['high', 'medium', 'low'] as const;
/** Sort order: lower comes first. */
export const NEED_PRIORITY_RANK: Record<(typeof NEED_PRIORITIES)[number], number> = { high: 0, medium: 1, low: 2 };
