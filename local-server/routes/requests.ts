import type { Express } from 'express';
import { HYDERABAD_LOCALITIES } from '../../shared/constants';
import { buildDeliveryFeed, canVolunteerAcceptDeliveries } from '../../shared/requests';
import { claimPickupSchema, reserveListingSchema, volunteerProfileSchema } from '../../shared/schemas';
import { type AuthenticatedRequest, requireAuth, requireRole, sanitizeUser } from '../auth';
import {
  AtomicHttpError,
  acceptDeliveryRequestAtomically,
  buildRequestDetailForViewer,
  reserveListingAtomically,
} from '../requests';
import { authorize } from '../../shared/server/policy';
import type { LocalStore } from '../store';
import { startTrip } from '../tracking';
import { checkApprovedOrgOwner } from './needs';

export interface RequestRouteOptions {
  /** Test hook: widen the race window inside the store lock to prove conditional writes. */
  atomicDelayMs?: number;
  /** Flow 9: minutes between claim and confirmed pickup (default PICKUP_TIMEOUT_MINUTES or 180). */
  pickupTimeoutMinutes?: number;
}

/**
 * Flow 5: volunteer enrolment, atomic listing reservation and volunteer claims.
 * Registered BEFORE the custody routes so /api/requests/mine and /delivery-feed are not
 * swallowed by GET /api/requests/:id.
 */
export function registerRequestRoutes(app: Express, store: LocalStore, options: RequestRouteOptions = {}) {
  app.put('/api/volunteers/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = volunteerProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid volunteer profile payload' });
      return;
    }

    const user = req.currentUser!;
    if (user.roles.includes('admin')) {
      res.status(400).json({ error: 'Admin account profiles are managed separately.' });
      return;
    }

    const data = parsed.data;
    const coords = HYDERABAD_LOCALITIES[data.area] ?? HYDERABAD_LOCALITIES.Madhapur;
    user.area = data.area;
    user.lat = coords.lat;
    user.lng = coords.lng;
    user.adultConfirmed = true;
    if (!user.roles.includes('volunteer')) {
      user.roles = [...user.roles, 'volunteer'];
    }

    const state = store.getState();
    let profile = state.volunteerProfiles.find((vp) => vp.userId === user.id);
    if (!profile) {
      profile = {
        userId: user.id,
        helpTypes: [...new Set(data.helpTypes)],
        freeSlots: [...new Set(data.freeSlots)],
        skills: [...new Set(data.skills)],
        hours: 0,
        adultConfirmed18Plus: true,
        urgentEmailAlerts: data.urgentEmailAlerts ?? false,
        isDemo: user.isDemo,
      };
      state.volunteerProfiles.push(profile);
    } else {
      profile.helpTypes = [...new Set(data.helpTypes)];
      profile.freeSlots = [...new Set(data.freeSlots)];
      profile.skills = [...new Set(data.skills)];
      profile.adultConfirmed18Plus = true;
      if (data.urgentEmailAlerts !== undefined) profile.urgentEmailAlerts = data.urgentEmailAlerts;
    }

    store.save();
    res.json({
      user: sanitizeUser(user, true),
      volunteerProfile: profile,
    });
  });

  app.post('/api/requests/reserve', requireAuth, async (req: AuthenticatedRequest, res) => {
    const parsed = reserveListingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reservation payload' });
      return;
    }

    const item = store.getState().needItems.find((n) => n.id === parsed.data.needItemId);
    if (item) {
      const gate = checkApprovedOrgOwner(store, req.currentUser!, item.orgId, 'ReserveItem');
      if (!gate.ok) {
        res.status(gate.status).json({ error: gate.error });
        return;
      }
    }
    try {
      const result = await reserveListingAtomically({
        store,
        actor: req.currentUser!,
        listingId: parsed.data.listingId,
        needItemId: parsed.data.needItemId,
        delivery: parsed.data.delivery,
        meetingPlace: parsed.data.meetingPlace,
        meetingTime: parsed.data.meetingTime,
        artificialDelayMs: options.atomicDelayMs,
      });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof AtomicHttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  app.get('/api/requests/delivery-feed', requireRole('volunteer'), (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const user = req.currentUser!;
    const profile = state.volunteerProfiles.find((vp) => vp.userId === user.id);

    if (!profile || !user.adultConfirmed || !profile.adultConfirmed18Plus) {
      res.status(403).json({ error: 'Complete 18+ volunteer enrolment before viewing the delivery feed.' });
      return;
    }

    if (!canVolunteerAcceptDeliveries(profile)) {
      res.json({
        eligibleForDelivery: false,
        volunteerArea: user.area,
        freeSlots: profile.freeSlots,
        items: [],
      });
      return;
    }

    const rawRadius = req.query.radiusKm !== undefined ? Number(req.query.radiusKm) : undefined;
    const includeUnmatched = req.query.showAll === 'true';
    const items = buildDeliveryFeed({
      volunteerUser: user,
      volunteerProfile: profile,
      requests: state.requests,
      listings: state.listings,
      needs: state.needs,
      needItems: state.needItems,
      organisations: state.organisations,
      radiusKm: rawRadius,
      includeUnmatched,
    });

    res.json({
      eligibleForDelivery: true,
      volunteerArea: user.area,
      freeSlots: profile.freeSlots,
      items,
    });
  });

  app.post('/api/requests/:id/accept', requireRole('volunteer'), async (req: AuthenticatedRequest, res) => {
    // Cedar: email confirmed, photo ID seen in person by a partner home, the new-volunteer limit,
    // consent to share live location, and no pile of unresolved trip warnings.
    const consent = claimPickupSchema.safeParse(req.body ?? {});
    const decision = authorize(store.getState(), req.currentUser!, 'ClaimPickup', {
      context: { locationConsent: consent.success && consent.data.locationConsent === true },
    });
    if (!decision.allowed) {
      res.status(403).json({ error: decision.message, rule: decision.rule });
      return;
    }
    try {
      const detail = await acceptDeliveryRequestAtomically({
        store,
        actor: req.currentUser!,
        requestId: String(req.params.id),
        artificialDelayMs: options.atomicDelayMs,
        pickupTimeoutMinutes: options.pickupTimeoutMinutes,
      });
      const claimed = store.getState().requests.find((r) => r.id === String(req.params.id));
      if (claimed) {
        startTrip(claimed, req.currentUser!.id);
        claimed.timeline.push({
          status: 'trip_started',
          at: claimed.trip!.startedAt,
          actorRole: 'volunteer',
          note: 'Volunteer agreed to share live location until delivery.',
        });
        store.save();
      }
      res.json(detail);
    } catch (err) {
      if (err instanceof AtomicHttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  app.get('/api/requests/mine', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const user = req.currentUser!;
    const isAdmin = user.roles.includes('admin');
    const ownedOrgIds = new Set(state.organisations.filter((o) => o.ownerId === user.id).map((o) => o.id));

    const visible = state.requests
      .filter(
        (r) =>
          isAdmin ||
          r.donorId === user.id ||
          r.volunteerId === user.id ||
          ownedOrgIds.has(r.orgId),
      )
      .map((r) => buildRequestDetailForViewer(r, state, user));

    res.json({ requests: visible });
  });

}
