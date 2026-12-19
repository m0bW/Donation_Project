import { z } from 'zod';
import {
  ALLOWED_CATEGORIES,
  HYDERABAD_AREA_NAMES,
  ITEM_CONDITIONS,
  PROHIBITED_ITEM_KEYWORDS,
  SELF_ASSIGNABLE_ROLES,
  VOLUNTEER_HELP_TYPES,
} from './constants';
import { findGovernmentId } from './safety';

export function containsProhibitedContent(text: string): string | null {
  const lower = text.toLowerCase();
  for (const kw of PROHIBITED_ITEM_KEYWORDS) {
    if (lower.includes(kw)) {
      return kw;
    }
  }
  return null;
}

export const allowedCategorySchema = z.enum(ALLOWED_CATEGORIES, {
  errorMap: () => ({
    message:
      'Only clothes, books, toys, stationery, blankets, and utensils are allowed. No money, cooked food, or medicines.',
  }),
});

export const selfAssignableRoleSchema = z.enum(SELF_ASSIGNABLE_ROLES, {
  errorMap: () => ({
    message: 'Only donor, volunteer, or organisation roles may be selected. Admin cannot be self-assigned.',
  }),
});

export const areaSchema = z
  .string()
  .trim()
  .refine((val) => HYDERABAD_AREA_NAMES.includes(val), {
    message: `Choose a Hyderabad locality: ${HYDERABAD_AREA_NAMES.join(', ')}.`,
  });

const noGovernmentId = (t: string) => !findGovernmentId(t);
const NO_ID_MESSAGE = 'Remove ID numbers (Aadhaar, PAN, voter ID, passport) from the text.';

export const signupSchema = z
  .object({
    email: z.string().trim().email('Valid email is required'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
    area: areaSchema,
    addressPrivate: z.string().trim().max(200).optional(),
    roles: z.array(selfAssignableRoleSchema).min(1, 'Select at least one role'),
    adultConfirmed: z.literal(true, {
      errorMap: () => ({ message: 'You must confirm you are 18+ to join.' }),
    }),
    volunteerHelpTypes: z.array(z.enum(VOLUNTEER_HELP_TYPES)).optional(),
    volunteerFreeSlots: z.array(z.string()).optional(),
    volunteerSkills: z.array(z.string()).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.roles.includes('volunteer') && (!data.volunteerHelpTypes || data.volunteerHelpTypes.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['volunteerHelpTypes'],
        message: 'Volunteers must choose delivery, time, or both.',
      });
    }
  });

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export const updateSelfRolesSchema = z.object({
  roles: z.array(selfAssignableRoleSchema).min(1, 'Select at least one role'),
  adultConfirmed: z.boolean().optional(),
  volunteerHelpTypes: z.array(z.enum(VOLUNTEER_HELP_TYPES)).optional(),
  volunteerFreeSlots: z.array(z.string()).optional(),
  volunteerSkills: z.array(z.string()).optional(),
});

export const createOrganisationSchema = z.object({
  name: z.string().trim().min(3, 'Organisation name is required').max(120),
  description: z.string().trim().min(10, 'Add a brief description of your work').max(400),
  area: areaSchema,
  address: z.string().trim().min(6, 'Street address is required for verified deliveries').max(220),
  registrationType: z.enum(['cci', 'trust', 'society', 'section8'], {
    errorMap: () => ({ message: 'Choose how the home is registered.' }),
  }),
  registrationNumber: z.string().trim().min(4, 'Enter the registration number from your certificate.').max(60),
  darpanId: z
    .string()
    .trim()
    .max(30)
    .optional()
    .transform((v) => v || undefined),
  contactPhone: z
    .string()
    .trim()
    .regex(/^(\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}$/, 'Enter a 10-digit Indian mobile number our team can call.'),
  certificateKey: z
    .string()
    .regex(/^certificates\/[A-Za-z0-9:-]+\/[A-Za-z0-9-]+\.(jpg|png|webp|pdf)$/, 'Upload a photo or PDF of your registration certificate.'),
  adultStaffConfirmed: z.literal(true, {
    errorMap: () => ({ message: 'Only adult staff members may register an organisation.' }),
  }),
});

export const verifyEmailSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from the email.'),
});

export const certificateUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(120),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], {
    errorMap: () => ({ message: 'Upload a JPG, PNG, WebP or PDF file.' }),
  }),
  dataBase64: z.string().min(16).max(8_000_000),
});

export const reviewOrganisationSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  rejectionReason: z.string().trim().max(240).optional(),
  certificateChecked: z.boolean().optional(),
  registrationChecked: z.boolean().optional(),
  phoneChecked: z.boolean().optional(),
  note: z.string().trim().max(400).optional(),
});

export const createNeedSchema = z.object({
  orgId: z.string().min(1),
  title: z
    .string()
    .trim()
    .min(4)
    .max(140)
    .refine((t) => !containsProhibitedContent(t), {
      message: 'Needs cannot ask for money, cooked food, or medicines.',
    })
    .refine(noGovernmentId, { message: NO_ID_MESSAGE }),
  urgency: z.enum(['low', 'medium', 'high']),
  items: z
    .array(
      z.object({
        category: allowedCategorySchema,
        title: z
          .string()
          .trim()
          .min(2)
          .max(100)
          .refine((t) => !containsProhibitedContent(t), {
            message: 'Items cannot include money, cooked food, or medicines.',
          }),
        quantityWanted: z.number().int().min(1).max(500),
      }),
    )
    .min(1, 'Add at least one need item')
    .max(12, 'Keep a need to 12 items or fewer'),
  aiAssisted: z.boolean().optional(),
});

/** Change the priority of a need that is already posted. */
export const updateNeedPrioritySchema = z.object({
  urgency: z.enum(['low', 'medium', 'high'], { errorMap: () => ({ message: 'Choose Urgent, Soon or When possible.' }) }),
});

export const listingDraftSchema = z.object({
  category: allowedCategorySchema,
  condition: z.enum(ITEM_CONDITIONS),
  quantity: z.number().int().min(1).max(200),
  title: z
    .string()
    .trim()
    .min(3)
    .max(100)
    .refine((t) => !containsProhibitedContent(t), {
      message: 'Listings cannot include money, cooked food, or medicines.',
    })
    .refine(noGovernmentId, { message: NO_ID_MESSAGE }),
  description: z
    .string()
    .trim()
    .min(5)
    .max(500)
    .refine((t) => !containsProhibitedContent(t), {
      message: 'Listings cannot include money, cooked food, or medicines.',
    })
    .refine(noGovernmentId, { message: NO_ID_MESSAGE }),
});

export const createListingSchema = listingDraftSchema.extend({
  /** "I can give this": offer the new listing straight to this need item. */
  offerToNeedItemId: z.string().min(1).optional(),
  photoKeys: z.array(z.string().min(1)).max(4).default([]),
  pickupSlot: z.string().trim().max(40).optional(),
  deliveryPreference: z.enum(['donor', 'volunteer']).default('volunteer'),
  addressPrivate: z.string().trim().max(200).refine(noGovernmentId, { message: NO_ID_MESSAGE }).optional(),
  aiAssisted: z.boolean().optional(),
});

export const updateNeedItemSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .refine((t) => !containsProhibitedContent(t), { message: 'Items cannot include money, cooked food, or medicines.' })
      .optional(),
    quantityWanted: z.number().int().min(1).max(500).optional(),
  })
  .refine((v) => v.title !== undefined || v.quantityWanted !== undefined, { message: 'Nothing to update.' });

export const photoUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  mimeType: z.string().min(1),
  dataBase64: z.string().min(1),
});

const latLng = { lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) };

/** One position from the volunteer's phone. */
export const tripPointSchema = z.object({
  ...latLng,
  accuracy: z.number().min(0).max(100_000).optional(),
  speed: z.number().min(0).max(200).nullable().optional(),
  heading: z.number().min(0).max(360).nullable().optional(),
  at: z.string().datetime(),
});

/** Up to 20 points at once: the phone queues points while offline and sends them together. */
export const locationBatchSchema = z.object({ points: z.array(tripPointSchema).min(1).max(20) });

export const claimPickupSchema = z.object({ locationConsent: z.boolean().optional() });

export const handoffPhotoSchema = z.object({
  stage: z.enum(['pickup', 'delivery']),
  fileName: z.string().trim().min(1).max(160),
  mimeType: z.string().min(1),
  dataBase64: z.string().min(1),
});

export const pinSchema = z.object({ ...latLng, source: z.enum(['geocode', 'manual']).default('manual') });

export const geocodeSchema = z.object({ address: z.string().trim().min(4).max(300) });

export const resolveTripFlagSchema = z.object({ resolution: z.string().trim().min(3).max(300) });

export const verifyCodeSchema = z.object({
  /** Where the phone was when the code was entered; recorded as evidence of the handoff. */
  position: z.object({ ...latLng, accuracy: z.number().min(0).max(100_000).optional() }).optional(),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit numeric code.'),
});

export const sendMessageSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Write a message before sending.')
    .max(500, 'Keep messages under 500 characters.')
    .refine(noGovernmentId, { message: NO_ID_MESSAGE }),
});

export const volunteerProfileSchema = z.object({
  area: areaSchema,
  helpTypes: z.array(z.enum(VOLUNTEER_HELP_TYPES)).min(1, 'Select at least one volunteer help type.'),
  freeSlots: z.array(z.string().trim().min(1)).min(1, 'Select at least one free time slot.'),
  skills: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  urgentEmailAlerts: z.boolean().optional(),
  adultConfirmed18Plus: z.literal(true, {
    errorMap: () => ({ message: 'Volunteers must confirm they are 18 years or older.' }),
  }),
});

export const reserveListingSchema = z.object({
  listingId: z.string().min(1, 'Listing ID is required.'),
  needItemId: z.string().min(1, 'Need item ID is required.'),
  /** Only used when the donor did not choose; the donor's listing preference always wins. */
  delivery: z.enum(['donor', 'volunteer']).optional(),
  meetingPlace: z.string().trim().max(160).optional(),
  meetingTime: z.string().trim().max(80).optional(),
});

// --- Flow 9: sessions, approvals, bookings ---
export const createSessionSchema = z.object({
  orgId: z.string().min(1),
  title: z
    .string()
    .trim()
    .min(4, 'Give the session a short title.')
    .max(120)
    .refine((t) => !containsProhibitedContent(t), { message: 'Sessions cannot involve money, food or medicines.' })
    .refine(noGovernmentId, { message: NO_ID_MESSAGE }),
  description: z.string().trim().max(400).optional(),
  skills: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  startsAt: z
    .string()
    .datetime({ offset: true, message: 'Pick a valid start date and time.' })
    .refine((d) => new Date(d).getTime() > Date.now(), { message: 'Sessions must start in the future.' }),
  hours: z.number().min(0.5, 'At least half an hour.').max(12, 'At most 12 hours.'),
  seats: z.number().int().min(1).max(100),
});

export const reviewVolunteerApprovalSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  /** Staff saw the volunteer's original government photo ID in person and the name matched. */
  idSeen: z.boolean().optional(),
});

export const confirmBookingSchema = z.object({
  attended: z.boolean(),
  hours: z.number().min(0).max(12).optional(),
});

// --- Usability: profile, passwords, listing edits, offers ---
export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80).optional(),
  area: areaSchema.optional(),
  addressPrivate: z.string().trim().max(200).refine(noGovernmentId, { message: NO_ID_MESSAGE }).optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.'),
  newPassword: z.string().min(8, 'The new password must be at least 8 characters.'),
});

export const forgotPasswordSchema = z.object({ email: z.string().trim().email('Enter the email you signed up with.') });

export const resetPasswordSchema = z.object({
  token: z.string().min(20, 'This reset link is incomplete.'),
  newPassword: z.string().min(8, 'The new password must be at least 8 characters.'),
});

export const updateListingSchema = listingDraftSchema
  .partial()
  .extend({
    pickupSlot: z.string().trim().max(40).optional(),
    deliveryPreference: z.enum(['donor', 'volunteer']).optional(),
    addressPrivate: z.string().trim().max(200).refine(noGovernmentId, { message: NO_ID_MESSAGE }).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update.' });

export const cancelRequestSchema = z.object({ reason: z.string().trim().max(200).optional() });

export const respondToOfferSchema = z.object({ accept: z.boolean() });

// --- Admin tools ---
export const createReportSchema = z.object({
  targetType: z.enum(['listing', 'need', 'message', 'user', 'organisation']),
  targetId: z.string().min(1),
  reason: z.string().trim().min(5, 'Say briefly what is wrong (at least 5 characters).').max(300),
});

export const resolveReportSchema = z.object({ action: z.enum(['remove', 'dismiss']) });

export const suspendUserSchema = z.object({ suspended: z.boolean() });
