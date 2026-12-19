/**
 * Trust and authorization through Cedar (AWS open source). The rules live in shared/policies/capeofcare.cedar;
 * this module turns our records into Cedar entities, asks for a decision, and turns any trust rule that
 * blocked the request into a plain-language message.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as cedar from '@cedar-policy/cedar-wasm/nodejs';
import type { Organisation, Request, TrustSummary, User, VolunteerApproval, VolunteerProfile } from '../types';

export type PolicyAction =
  | 'CreateListing'
  | 'ClaimPickup'
  | 'RegisterHome'
  | 'PostNeed'
  | 'ReserveItem'
  | 'ApproveVolunteer'
  | 'ApproveOrganisation'
  | 'UpdateLocation'
  | 'VerifyPickup'
  | 'VerifyDelivery'
  | 'ViewTrip'
  | 'ViewLivePosition'
  | 'ViewTrail'
  | 'ResolveTripFlag';

const POLICY_TEXT = readFileSync(fileURLToPath(new URL('../policies/capeofcare.cedar', import.meta.url)), 'utf8');

/** Key each policy by its @id annotation, so a decision can say which trust rule applied. */
function loadPolicies(text: string): Record<string, string> {
  const parts = cedar.policySetTextToParts(text);
  if (parts.type === 'failure') throw new Error(`Invalid Cedar policies: ${parts.errors.map((e) => e.message).join('; ')}`);
  const byId: Record<string, string> = {};
  for (const policy of parts.policies) {
    const id = /@id\("([^"]+)"\)/.exec(policy)?.[1];
    if (!id || byId[id]) throw new Error(`Every Cedar policy needs a unique @id: ${policy.slice(0, 80)}`);
    byId[id] = policy;
  }
  return byId;
}
let loaded: Record<string, string> | undefined;
/** Read on first use: the browser demo starts its pages before the Cedar engine has downloaded. */
const policies = () => (loaded ??= loadPolicies(POLICY_TEXT));
export const policyIds = () => Object.keys(policies());

/** What each trust rule tells the person it stopped. Keys are the @id of a forbid policy. */
export const TRUST_MESSAGES: Record<string, string> = {
  'email-not-verified': 'Confirm your email first: enter the 6-digit code we sent you.',
  'id-not-checked':
    'Before your first pickup, staff at a partner home need to see your photo ID in person. Ask a home to approve you on the Volunteer page.',
  'new-volunteer-limit': 'New volunteers carry one item at a time. Deliver your current pickup first.',
  'volunteer-id-not-seen': 'Confirm that you saw their original photo ID in person and the name matched.',
  'home-checks-incomplete': 'Tick all three checks (certificate, registration number and phone call) before approving.',
  'no-self-approval': 'Another admin has to approve your own home.',
  'account-suspended': 'This account is suspended.',
  'location-consent-required': 'Agree to share your live location for this delivery before you claim it.',
  'volunteer-under-review':
    'Three warnings from your recent trips are waiting for an admin to look at them. You can claim again once they have.',
  'handoff-photo-required': 'Take a photo of the item first. It proves the handoff happened.',
};

/** Yes/no shortcut for read checks, where the reason doesn't matter. */
export function can(state: TrustSource, user: User, action: PolicyAction, trip: Request): boolean {
  return authorize(state, user, action, { trip }).allowed;
}

export interface TrustSource {
  volunteerProfiles: VolunteerProfile[];
  users: User[];
  organisations: Organisation[];
  volunteerApprovals: VolunteerApproval[];
  requests: Request[];
}

export function trustSummary(state: TrustSource, user: User): TrustSummary {
  const orgName = new Map(state.organisations.map((o) => [o.id, o.name]));
  return {
    emailVerified: Boolean(user.emailVerifiedAt),
    idCheckedBy: state.volunteerApprovals
      .filter((a) => a.userId === user.id && a.status === 'approved' && a.idChecked)
      .map((a) => orgName.get(a.orgId) ?? 'A partner home'),
    completedDeliveries: state.requests.filter((r) => r.volunteerId === user.id && r.status === 'delivered').length,
    confirmedHours: Math.floor(state.volunteerProfiles.find((v) => v.userId === user.id)?.hours ?? 0),
    activePickups: state.requests.filter((r) => r.volunteerId === user.id && (r.status === 'accepted' || r.status === 'picked_up')).length,
    openTripFlags: state.requests
      .flatMap((r) => [...(r.pastTrips ?? []), ...(r.trip ? [r.trip] : [])])
      .filter((t) => t.volunteerId === user.id)
      .reduce((n, t) => n + t.flags.filter((f) => !f.resolvedAt).length, 0),
  };
}

function userEntity(state: TrustSource, user: User): cedar.EntityJson {
  const t = trustSummary(state, user);
  return {
    uid: { type: 'User', id: user.id },
    attrs: {
      roles: user.roles,
      emailVerified: t.emailVerified,
      idChecked: t.idCheckedBy.length > 0,
      completedDeliveries: t.completedDeliveries,
      confirmedHours: t.confirmedHours,
      activePickups: t.activePickups,
      openTripFlags: t.openTripFlags,
      suspended: Boolean(user.suspended),
    },
    parents: [],
  };
}

function orgEntity(org: Organisation): cedar.EntityJson {
  return {
    uid: { type: 'Organisation', id: org.id },
    attrs: { owner: { __entity: { type: 'User', id: org.ownerId } }, approved: org.status === 'approved' },
    parents: [],
  };
}

/** A volunteer delivery as Cedar sees it. Built from the request, not stored. */
function tripEntity(state: TrustSource, request: Request): cedar.EntityJson {
  const homeOwner = state.organisations.find((o) => o.id === request.orgId)?.ownerId ?? 'nobody';
  const ref = (id: string) => ({ __entity: { type: 'User', id } });
  const phase = request.trip?.phase;
  return {
    uid: { type: 'Trip', id: request.id },
    attrs: {
      volunteer: ref(request.volunteerId ?? 'nobody'),
      donor: ref(request.donorId),
      home: ref(homeOwner),
      active: request.status === 'accepted' || request.status === 'picked_up',
      beforePickup: request.status === 'accepted' || phase === 'to_pickup' || phase === 'at_pickup',
    },
    parents: [],
  };
}

export type PolicyDecision = { allowed: true } | { allowed: false; message: string; rule?: string };

/**
 * Ask the Cedar policies whether `user` may take `action`. Pass the organisation the action is about
 * when there is one. Context carries one-off facts, such as the boxes an admin ticked.
 */
export function authorize(
  state: TrustSource,
  user: User,
  action: PolicyAction,
  options: { org?: Organisation; trip?: Request; context?: Record<string, boolean> } = {},
): PolicyDecision {
  const entities: cedar.EntityJson[] = [userEntity(state, user)];
  if (options.trip) entities.push(tripEntity(state, options.trip));
  if (options.org) {
    entities.push(orgEntity(options.org));
    const owner = state.users.find((u) => u.id === options.org!.ownerId);
    if (owner && owner.id !== user.id) entities.push(userEntity(state, owner));
  }
  const answer = cedar.isAuthorized({
    principal: { type: 'User', id: user.id },
    action: { type: 'Action', id: action },
    resource: options.trip
      ? { type: 'Trip', id: options.trip.id }
      : options.org
        ? { type: 'Organisation', id: options.org.id }
        : { type: 'Platform', id: 'capeofcare' },
    // Every context key a policy reads is always present and false unless set: a missing key would make
    // Cedar skip that forbid rule, which would fail open.
    context: {
      idSeen: false,
      certificateChecked: false,
      registrationChecked: false,
      phoneChecked: false,
      locationConsent: false,
      photoTaken: false,
      ...options.context,
    },
    policies: { staticPolicies: policies() },
    entities,
  });
  if (answer.type === 'failure') {
    // Fail closed: a policy we could not evaluate never lets a request through.
    return { allowed: false, message: 'Permission check failed. Try again in a moment.' };
  }
  const { decision, diagnostics } = answer.response;
  if (decision === 'allow') return { allowed: true };
  const rule = diagnostics.reason.find((id) => TRUST_MESSAGES[id]);
  return { allowed: false, rule, message: rule ? TRUST_MESSAGES[rule] : "You don't have permission to do that." };
}
