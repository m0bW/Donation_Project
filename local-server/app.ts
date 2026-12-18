import crypto from 'node:crypto';
import cors from 'cors';
import express from 'express';
import { HYDERABAD_LOCALITIES } from '../shared/constants';
import {
  MAX_MATCH_CANDIDATES,
  clampRadiusKm,
  filterListingCandidatesForNeedItem,
  filterNeedCandidatesForListing,
  getRemainingNeedQuantity,
  sanitizeListingForPublic,
} from '../shared/matching';
import {
  createNeedSchema,
  createOrganisationSchema,
  loginSchema,
  reserveListingSchema,
  reviewOrganisationSchema,
  signupSchema,
  updateSelfRolesSchema,
  volunteerProfileSchema,
} from '../shared/schemas';
import {
  buildDeliveryFeed,
  canVolunteerAcceptDeliveries,
} from '../shared/requests';
import type { Listing, Need, NeedItem, Organisation, PublicListing, User, VolunteerProfile } from '../shared/types';
import {
  type AuthenticatedRequest,
  attachAuthMiddleware,
  requireAuth,
  requireRole,
  sanitizeUser,
  signAuthToken,
} from './auth';
import { type MatchRanker, rankListingCandidates, rankNeedCandidates } from './matching';
import {
  AtomicHttpError,
  acceptDeliveryRequestAtomically,
  buildRequestDetailForViewer,
  reserveListingAtomically,
} from './requests';
import { type LocalStore, hashPassword, verifyPassword } from './store';

export interface LocalAppOptions {
  enableDemoSwitch?: boolean;
  matchRanker?: MatchRanker;
  matchTimeoutMs?: number;
  atomicDelayMs?: number;
}

function redactListing(listing: Listing, viewerId?: string): PublicListing | Listing {
  if (viewerId && listing.donorId === viewerId) {
    return listing;
  }
  const { addressPrivate: _addr, lat: _lat, lng: _lng, ...safe } = listing;
  return safe;
}

export function createLocalApp(store: LocalStore, options: LocalAppOptions = {}) {
  const app = express();
  const enableDemoSwitch = options.enableDemoSwitch ?? process.env.VITE_RUNTIME_MODE !== 'aws';

  app.use(cors());
  app.use(express.json({ limit: '1mb' }));
  app.use(attachAuthMiddleware(store));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: 'local', region: 'ap-south-1' });
  });

  // --- AUTH ---
  app.post('/api/auth/signup', (req, res) => {
    const rawRoles = Array.isArray(req.body?.roles) ? req.body.roles : [];
    if (rawRoles.includes('admin')) {
      res.status(403).json({ error: 'Nobody can self-assign the admin role.' });
      return;
    }

    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid sign-up payload' });
      return;
    }

    const data = parsed.data;
    const state = store.getState();
    const existing = state.users.find((u) => u.email.toLowerCase() === data.email.toLowerCase());
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const coords = HYDERABAD_LOCALITIES[data.area] ?? HYDERABAD_LOCALITIES.Madhapur;
    const userId = `usr-${crypto.randomUUID()}`;
    const newUser: User = {
      id: userId,
      email: data.email.toLowerCase(),
      roles: [...new Set(data.roles)],
      name: data.name,
      area: data.area,
      addressPrivate: data.addressPrivate,
      lat: coords.lat,
      lng: coords.lng,
      adultConfirmed: true,
      isDemo: false,
      createdAt: new Date().toISOString(),
    };

    state.users.push(newUser);
    state.passwords[userId] = hashPassword(data.password);

    let volunteerProfile: VolunteerProfile | undefined;
    if (newUser.roles.includes('volunteer')) {
      volunteerProfile = {
        userId,
        helpTypes: data.volunteerHelpTypes ?? ['delivery'],
        freeSlots: data.volunteerFreeSlots ?? ['sat_am'],
        skills: data.volunteerSkills ?? [],
        hours: 0,
        adultConfirmed18Plus: true,
        isDemo: false,
      };
      state.volunteerProfiles.push(volunteerProfile);
    }

    store.save();
    const token = signAuthToken(userId);
    res.status(201).json({
      token,
      user: sanitizeUser(newUser, true),
      volunteerProfile,
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const state = store.getState();
    const user = state.users.find((u) => u.email.toLowerCase() === parsed.data.email.toLowerCase());
    const storedHash = user ? state.passwords[user.id] : undefined;
    if (!user || !storedHash || !verifyPassword(parsed.data.password, storedHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = signAuthToken(user.id);
    const volunteerProfile = state.volunteerProfiles.find((v) => v.userId === user.id);
    const myOrganisations = state.organisations.filter((o) => o.ownerId === user.id);
    res.json({
      token,
      user: sanitizeUser(user, true),
      volunteerProfile,
      organisations: myOrganisations,
    });
  });

  app.post('/api/auth/demo-switch', (req, res) => {
    if (!enableDemoSwitch) {
      res.status(403).json({ error: 'Demo persona switching is disabled outside local dev mode.' });
      return;
    }
    const { userId } = req.body as { userId?: string };
    const state = store.getState();
    const user = state.users.find((u) => u.id === userId && u.isDemo);
    if (!user) {
      res.status(404).json({ error: 'Demo persona not found.' });
      return;
    }

    const token = signAuthToken(user.id);
    const volunteerProfile = state.volunteerProfiles.find((v) => v.userId === user.id);
    const myOrganisations = state.organisations.filter((o) => o.ownerId === user.id);
    res.json({
      token,
      user: sanitizeUser(user, true),
      volunteerProfile,
      organisations: myOrganisations,
    });
  });

  app.get('/api/auth/demo-personas', (_req, res) => {
    if (!enableDemoSwitch) {
      res.status(403).json({ error: 'Demo persona listing is disabled.' });
      return;
    }
    const state = store.getState();
    const personas = state.users
      .filter((u) => u.isDemo)
      .map((u) => {
        const org = state.organisations.find((o) => o.ownerId === u.id);
        return {
          id: u.id,
          name: u.name,
          email: u.email,
          roles: u.roles,
          area: u.area,
          orgStatus: org?.status,
          orgName: org?.name,
        };
      });
    res.json({ personas });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const user = req.currentUser!;
    const volunteerProfile = state.volunteerProfiles.find((v) => v.userId === user.id);
    const myOrganisations = state.organisations.filter((o) => o.ownerId === user.id);
    res.json({
      user: sanitizeUser(user, true),
      volunteerProfile,
      organisations: myOrganisations,
    });
  });

  app.post('/api/auth/roles', requireAuth, (req: AuthenticatedRequest, res) => {
    const rawRoles = Array.isArray(req.body?.roles) ? req.body.roles : [];
    if (rawRoles.includes('admin')) {
      res.status(403).json({ error: 'Nobody can self-assign the admin role.' });
      return;
    }

    const parsed = updateSelfRolesSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid role update' });
      return;
    }

    const user = req.currentUser!;
    if (user.roles.includes('admin')) {
      res.status(400).json({ error: 'Admin account roles are managed separately.' });
      return;
    }

    const data = parsed.data;
    if (data.roles.includes('volunteer') && !user.adultConfirmed && data.adultConfirmed !== true) {
      res.status(400).json({ error: 'Volunteers must confirm they are 18+.' });
      return;
    }

    user.roles = [...new Set(data.roles)];
    const state = store.getState();

    let volunteerProfile = state.volunteerProfiles.find((v) => v.userId === user.id);
    if (user.roles.includes('volunteer')) {
      if (!volunteerProfile) {
        volunteerProfile = {
          userId: user.id,
          helpTypes: data.volunteerHelpTypes?.length ? data.volunteerHelpTypes : ['delivery'],
          freeSlots: data.volunteerFreeSlots?.length ? data.volunteerFreeSlots : ['sat_am'],
          skills: data.volunteerSkills ?? [],
          hours: 0,
          adultConfirmed18Plus: true,
          isDemo: user.isDemo,
        };
        state.volunteerProfiles.push(volunteerProfile);
      } else {
        if (data.volunteerHelpTypes?.length) volunteerProfile.helpTypes = data.volunteerHelpTypes;
        if (data.volunteerFreeSlots?.length) volunteerProfile.freeSlots = data.volunteerFreeSlots;
        if (data.volunteerSkills) volunteerProfile.skills = data.volunteerSkills;
      }
    }

    store.save();
    res.json({ user: sanitizeUser(user, true), volunteerProfile });
  });

  // --- ORGANISATIONS & ADMIN APPROVAL ---
  app.get('/api/organisations', (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const user = req.currentUser;
    const isAdmin = user?.roles.includes('admin');
    const visible = state.organisations.filter(
      (org) => isAdmin || org.status === 'approved' || (user && org.ownerId === user.id),
    );
    res.json({ organisations: visible });
  });

  app.post('/api/organisations', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = createOrganisationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid organisation details' });
      return;
    }

    const user = req.currentUser!;
    if (!user.roles.includes('organisation')) {
      res.status(403).json({ error: 'Only accounts with the organisation role can register an organisation.' });
      return;
    }

    const data = parsed.data;
    const coords = HYDERABAD_LOCALITIES[data.area] ?? HYDERABAD_LOCALITIES.Madhapur;
    const newOrg: Organisation = {
      id: `org-${crypto.randomUUID()}`,
      ownerId: user.id,
      name: data.name,
      description: data.description,
      area: data.area,
      address: data.address,
      lat: coords.lat,
      lng: coords.lng,
      // Always force pending regardless of any client-supplied status
      status: 'pending',
      adultStaffConfirmed: true,
      isDemo: false,
      createdAt: new Date().toISOString(),
    };

    store.getState().organisations.push(newOrg);
    store.save();
    res.status(201).json({ organisation: newOrg });
  });

  app.post('/api/admin/organisations/:id/review', requireRole('admin'), (req: AuthenticatedRequest, res) => {
    const parsed = reviewOrganisationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid review payload' });
      return;
    }

    const state = store.getState();
    const org = state.organisations.find((o) => o.id === req.params.id);
    if (!org) {
      res.status(404).json({ error: 'Organisation not found' });
      return;
    }

    org.status = parsed.data.status;
    org.reviewedBy = req.currentUser!.id;
    org.reviewedAt = new Date().toISOString();
    org.rejectionReason = parsed.data.status === 'rejected' ? parsed.data.rejectionReason || 'Verification incomplete' : undefined;

    store.save();
    res.json({ organisation: org });
  });

  app.post('/api/admin/listings/:id/remove', requireRole('admin'), (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const listing = state.listings.find((l) => l.id === req.params.id);
    if (!listing) {
      res.status(404).json({ error: 'Listing not found' });
      return;
    }
    listing.status = 'removed';
    store.save();
    res.json({ listing: redactListing(listing, req.currentUser?.id) });
  });

  app.post('/api/admin/seed', requireRole('admin'), (_req: AuthenticatedRequest, res) => {
    const state = store.resetDemoData();
    res.json({
      message: 'Hyderabad demo seed data restored',
      counts: {
        organisations: state.organisations.length,
        needs: state.needs.length,
        listings: state.listings.length,
        volunteers: state.volunteerProfiles.length,
      },
    });
  });

  // --- NEEDS (ENFORCES ORG APPROVAL) ---
  app.get('/api/needs', (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const user = req.currentUser;
    const isAdmin = user?.roles.includes('admin');
    const approvedOrgIds = new Set(
      state.organisations
        .filter((o) => isAdmin || o.status === 'approved' || (user && o.ownerId === user.id))
        .map((o) => o.id),
    );
    const needs = state.needs.filter((n) => approvedOrgIds.has(n.orgId));
    const needIds = new Set(needs.map((n) => n.id));
    const needItems = state.needItems.filter((ni) => needIds.has(ni.needId));
    res.json({ needs, needItems });
  });

  app.post('/api/needs', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = createNeedSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid need payload' });
      return;
    }

    const user = req.currentUser!;
    if (!user.roles.includes('organisation')) {
      res.status(403).json({ error: 'Only verified organisation accounts can post needs.' });
      return;
    }

    const state = store.getState();
    const org = state.organisations.find((o) => o.id === parsed.data.orgId);
    if (!org) {
      res.status(404).json({ error: 'Organisation not found.' });
      return;
    }
    if (org.ownerId !== user.id) {
      res.status(403).json({ error: 'You do not own this organisation.' });
      return;
    }
    if (org.status !== 'approved') {
      res.status(403).json({
        error: `Organisation status is '${org.status}'. Unapproved organisations cannot post needs or requests.`,
      });
      return;
    }

    const needId = `need-${crypto.randomUUID()}`;
    const newNeed: Need = {
      id: needId,
      orgId: org.id,
      title: parsed.data.title,
      urgency: parsed.data.urgency,
      status: 'open',
      isDemo: false,
      createdAt: new Date().toISOString(),
    };
    const newItems: NeedItem[] = parsed.data.items.map((item) => ({
      id: `ni-${crypto.randomUUID()}`,
      needId,
      orgId: org.id,
      category: item.category,
      title: item.title,
      quantityWanted: item.quantityWanted,
      quantityPledged: 0,
      quantityReceived: 0,
    }));

    state.needs.unshift(newNeed);
    state.needItems.push(...newItems);
    store.save();
    res.status(201).json({ need: newNeed, items: newItems });
  });

  // --- LISTINGS & VOLUNTEERS (PRIVACY-SAFE) ---
  app.get('/api/listings', (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const viewerId = req.currentUser?.id;
    const isAdmin = req.currentUser?.roles.includes('admin');
    const visible = state.listings
      .filter((l) => isAdmin || (l.status !== 'removed' && (l.status !== 'draft' || l.donorId === viewerId)))
      .map((l) => redactListing(l, viewerId));
    res.json({ listings: visible });
  });

  app.get('/api/volunteers', (_req, res) => {
    const state = store.getState();
    const volunteers = state.volunteerProfiles.map((vp) => {
      const user = state.users.find((u) => u.id === vp.userId);
      return {
        ...vp,
        name: user?.name ?? 'Volunteer',
        area: user?.area ?? 'Hyderabad',
      };
    });
    res.json({ volunteers });
  });

  // --- SMART MATCHING (PHASE 4 / FLOW 4) ---
  app.get('/api/matches/need-item/:needItemId', async (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const needItem = state.needItems.find((ni) => ni.id === req.params.needItemId);
    if (!needItem) {
      res.status(404).json({ error: 'Need item not found.' });
      return;
    }

    const need = state.needs.find((n) => n.id === needItem.needId);
    const org = state.organisations.find((o) => o.id === needItem.orgId);
    if (!need || !org) {
      res.status(404).json({ error: 'Parent need or organisation not found.' });
      return;
    }

    if (org.status !== 'approved') {
      res.status(403).json({ error: 'Only approved organisations can match listings to needs.' });
      return;
    }

    if (need.status !== 'open') {
      res.status(400).json({ error: 'Only open needs can be matched.' });
      return;
    }

    const rawRadius = req.query.radiusKm ? Number(req.query.radiusKm) : undefined;
    const radiusKm = clampRadiusKm(rawRadius);
    const forceFallback = req.query.mode === 'fallback';

    const orgSummary = {
      id: org.id,
      name: org.name,
      area: org.area,
      status: org.status,
    };

    const candidates = filterListingCandidatesForNeedItem({
      needItem,
      need,
      organisation: org,
      listings: state.listings,
      radiusKm,
      maxCandidates: MAX_MATCH_CANDIDATES,
    });

    const ranked = await rankListingCandidates({
      needItem,
      need,
      organisation: orgSummary,
      candidates,
      ranker: options.matchRanker,
      timeoutMs: options.matchTimeoutMs,
      forceFallback,
    });

    res.json({
      needItem,
      need,
      organisation: orgSummary,
      remainingNeeded: getRemainingNeedQuantity(needItem),
      radiusKm,
      candidateCount: candidates.length,
      maxCandidates: MAX_MATCH_CANDIDATES,
      source: ranked.source,
      fallbackReason: ranked.fallbackReason,
      matches: ranked.matches,
    });
  });

  app.get('/api/matches/listing/:listingId', async (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const listing = state.listings.find((l) => l.id === req.params.listingId);
    if (!listing || listing.status === 'removed') {
      res.status(404).json({ error: 'Listing not found.' });
      return;
    }

    const viewer = req.currentUser;
    const isOwnerOrAdmin = Boolean(
      viewer && (listing.donorId === viewer.id || viewer.roles.includes('admin')),
    );
    if (listing.status === 'draft' && !isOwnerOrAdmin) {
      res.status(403).json({ error: 'You cannot match someone else’s draft listing.' });
      return;
    }

    if (listing.status !== 'available') {
      res.status(400).json({ error: 'Only available listings can be matched to open needs.' });
      return;
    }

    const rawRadius = req.query.radiusKm ? Number(req.query.radiusKm) : undefined;
    const radiusKm = clampRadiusKm(rawRadius);
    const forceFallback = req.query.mode === 'fallback';

    const candidates = filterNeedCandidatesForListing({
      listing,
      needs: state.needs,
      needItems: state.needItems,
      organisations: state.organisations,
      radiusKm,
      maxCandidates: MAX_MATCH_CANDIDATES,
    });

    const publicListing = sanitizeListingForPublic(listing);
    const ranked = await rankNeedCandidates({
      listing: publicListing,
      candidates,
      ranker: options.matchRanker,
      timeoutMs: options.matchTimeoutMs,
      forceFallback,
    });

    res.json({
      listing: publicListing,
      radiusKm,
      candidateCount: candidates.length,
      maxCandidates: MAX_MATCH_CANDIDATES,
      source: ranked.source,
      fallbackReason: ranked.fallbackReason,
      matches: ranked.matches,
    });
  });

  // --- VOLUNTEER ENROLMENT & ATOMIC CLAIMS (PHASE 5 / FLOW 5) ---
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
        isDemo: user.isDemo,
      };
      state.volunteerProfiles.push(profile);
    } else {
      profile.helpTypes = [...new Set(data.helpTypes)];
      profile.freeSlots = [...new Set(data.freeSlots)];
      profile.skills = [...new Set(data.skills)];
      profile.adultConfirmed18Plus = true;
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
    try {
      const detail = await acceptDeliveryRequestAtomically({
        store,
        actor: req.currentUser!,
        requestId: String(req.params.id),
        artificialDelayMs: options.atomicDelayMs,
      });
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

  return app;
}
