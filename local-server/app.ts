import crypto from 'node:crypto';
import cors from 'cors';
import express from 'express';
import { HYDERABAD_LOCALITIES } from '../shared/constants';
import {
  createOrganisationSchema,
  loginSchema,
  reviewOrganisationSchema,
  signupSchema,
  updateSelfRolesSchema,
} from '../shared/schemas';
import type { Organisation, User, VolunteerProfile } from '../shared/types';
import { type AiProvider, createSimulatorProvider } from './aiProvider';
import {
  type AuthenticatedRequest,
  attachAuthMiddleware,
  requireAuth,
  requireRole,
  sanitizeUser,
  signAuthToken,
} from './auth';
import { registerChatRoutes } from './routes/chat';
import { notify, registerNotificationRoutes } from './notifications';
import { issueEmailCode, registerAccountRoutes } from './routes/account';
import { signMediaUrl } from './routes/listings';
import { authorize, trustSummary } from '../shared/server/policy';
import { registerManageRoutes } from './routes/manage';
import { registerAdminRoutes } from './routes/admin';
import { registerHomeRoutes } from './routes/home';
import { type Phase9Options, registerPhase9Routes } from './routes/certificatesAndRoutes';
import { registerSessionRoutes } from './routes/sessions';
import { registerTripRoutes } from './routes/trips';
import type { TrackingOptions } from './tracking';
import { type MatchingOptions, registerMatchingRoutes } from './routes/matching';
import { type RequestRouteOptions, registerRequestRoutes } from './routes/requests';
import { registerCustodyRoutes } from './routes/custody';
import { registerImpactRoutes } from './routes/impact';
import { registerListingRoutes } from './routes/listings';
import { registerNeedRoutes } from './routes/needs';
import { type LocalStore, hashPassword, verifyPassword } from './store';

export interface LocalAppOptions extends MatchingOptions, RequestRouteOptions, Phase9Options, TrackingOptions {
  enableDemoSwitch?: boolean;
  /** AI/moderation provider. Defaults to the offline simulator. */
  ai?: AiProvider;
}

export function createLocalApp(store: LocalStore, options: LocalAppOptions = {}) {
  const app = express();
  // Off in production unless CAPEOFCARE_DEMO_MODE=true: a hosted demo with sample data only, where judges
  // switch between personas and email codes show on screen (there is no email sender yet).
  const enableDemoSwitch =
    options.enableDemoSwitch ??
    (process.env.CAPEOFCARE_DEMO_MODE === 'true' ||
      (process.env.VITE_RUNTIME_MODE !== 'aws' && process.env.NODE_ENV !== 'production'));
  const ai = options.ai ?? createSimulatorProvider();

  const smallJson = express.json({ limit: '1mb' });
  const photoJson = express.json({ limit: '8mb' }); // 5 MB image as base64
  app.use(cors());
  const takesPhoto = (path: string) => path === '/api/listings/photo' || /^\/api\/requests\/[^/]+\/handoff-photo$/.test(path);
  app.use((req, res, next) => (takesPhoto(req.path) ? photoJson : smallJson)(req, res, next));
  app.use(attachAuthMiddleware(store));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: 'local', region: 'ap-south-1', ai: ai.name, demo: enableDemoSwitch });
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

    const coords = HYDERABAD_LOCALITIES[data.area];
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
    const code = issueEmailCode(store, newUser);
    const token = signAuthToken(userId);
    res.status(201).json({
      token,
      user: sanitizeUser(newUser, true),
      volunteerProfile,
      // Local demo only: there is no email server, so show the code. Never sent in production mode.
      ...(enableDemoSwitch ? { devVerificationCode: code } : {}),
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
    if (user.suspended) {
      res.status(403).json({ error: 'This account is suspended. Contact the Cape of Care team.' });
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
      trust: trustSummary(state, user),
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
    const visible = state.organisations
      .filter((org) => isAdmin || org.status === 'approved' || (user && org.ownerId === user.id))
      .map((org) => {
        if (isAdmin) return { ...org, certificateUrl: org.certificateKey ? signMediaUrl(org.certificateKey) : undefined };
        if (user && org.ownerId === user.id) return org;
        // Public view: what was verified, never the phone number, the certificate or who checked it.
        // The exact drop-off pin goes only to the volunteer on a trip (through the trip view).
        const { contactPhone: _p, certificateKey: _c, pin: _pin, verification, ...rest } = org;
        return {
          ...rest,
          verification: verification ? { ...verification, checkedBy: '', note: undefined } : undefined,
        };
      });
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
    const allowed = authorize(store.getState(), user, 'RegisterHome');
    if (!allowed.allowed) {
      res.status(403).json({ error: allowed.message, rule: allowed.rule });
      return;
    }
    const certificate = store.getState().media.find((m) => m.key === parsed.data.certificateKey && m.ownerId === user.id);
    if (!certificate) {
      res.status(400).json({ error: 'Upload a photo or PDF of your registration certificate.' });
      return;
    }

    const existing = store
      .getState()
      .organisations.find((o) => o.ownerId === user.id && o.status !== 'rejected');
    if (existing) {
      res.status(409).json({ error: `You already registered ${existing.name}. One organisation per staff account.` });
      return;
    }

    const data = parsed.data;
    const coords = HYDERABAD_LOCALITIES[data.area];
    const newOrg: Organisation = {
      id: `org-${crypto.randomUUID()}`,
      ownerId: user.id,
      name: data.name,
      description: data.description,
      area: data.area,
      address: data.address,
      lat: coords.lat,
      lng: coords.lng,
      registrationType: data.registrationType,
      registrationNumber: data.registrationNumber,
      darpanId: data.darpanId,
      contactPhone: data.contactPhone,
      certificateKey: data.certificateKey,
      // Always force pending regardless of any client-supplied status
      status: 'pending',
      adultStaffConfirmed: true,
      isDemo: false,
      createdAt: new Date().toISOString(),
    };

    store.getState().organisations.push(newOrg);
    const admins = store.getState().users.filter((u) => u.roles.includes('admin')).map((u) => u.id);
    notify(store, admins, {
      kind: 'org_submitted',
      title: `${newOrg.name} asked to join`,
      body: `${newOrg.area}. Check the details and approve or reject.`,
      link: '/admin',
    });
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

    const checks = {
      certificateChecked: parsed.data.certificateChecked ?? false,
      registrationChecked: parsed.data.registrationChecked ?? false,
      phoneChecked: parsed.data.phoneChecked ?? false,
    };
    if (parsed.data.status === 'approved') {
      // Cedar: approval needs all three checks, and nobody approves their own home.
      const allowed = authorize(state, req.currentUser!, 'ApproveOrganisation', { org, context: checks });
      if (!allowed.allowed) {
        res.status(403).json({ error: allowed.message, rule: allowed.rule });
        return;
      }
      org.verification = { ...checks, note: parsed.data.note, checkedBy: req.currentUser!.id, checkedAt: new Date().toISOString() };
    }
    org.status = parsed.data.status;
    org.reviewedBy = req.currentUser!.id;
    org.reviewedAt = new Date().toISOString();
    org.rejectionReason = parsed.data.status === 'rejected' ? parsed.data.rejectionReason || 'Verification incomplete' : undefined;
    notify(store, [org.ownerId], {
      kind: 'org_reviewed',
      title: org.status === 'approved' ? `${org.name} is approved` : `${org.name} was not approved`,
      body: org.status === 'approved' ? 'You can now post needs and sessions.' : org.rejectionReason,
      link: '/org',
    });

    store.save();
    res.json({ organisation: org });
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

  registerAccountRoutes(app, store, { exposeDevResetLink: enableDemoSwitch });
  registerNotificationRoutes(app, store);
  registerManageRoutes(app, store);
  registerAdminRoutes(app, store);
  registerHomeRoutes(app, store);
  registerNeedRoutes(app, store, ai);
  registerListingRoutes(app, store, ai);
  registerMatchingRoutes(app, store, options);
  registerRequestRoutes(app, store, options);
  registerCustodyRoutes(app, store);
  registerChatRoutes(app, store);
  registerImpactRoutes(app, store);
  registerSessionRoutes(app, store);
  registerPhase9Routes(app, store, options);
  registerTripRoutes(app, store, ai, { ...options, enableDemoSwitch });

  // Signed-in users see the roster; free slots and skills only go to orgs, admins and the volunteer themself.
  app.get('/api/volunteers', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const viewer = req.currentUser!;
    const seesDetails = viewer.roles.includes('admin') || viewer.roles.includes('organisation');
    const volunteers = state.volunteerProfiles.map((vp) => {
      const user = state.users.find((u) => u.id === vp.userId);
      const full = seesDetails || vp.userId === viewer.id;
      return {
        userId: vp.userId,
        helpTypes: vp.helpTypes,
        hours: vp.hours,
        adultConfirmed18Plus: vp.adultConfirmed18Plus,
        isDemo: vp.isDemo,
        freeSlots: full ? vp.freeSlots : [],
        skills: full ? vp.skills : [],
        name: user?.name ?? 'Volunteer',
        area: user?.area ?? 'Hyderabad',
      };
    });
    res.json({ volunteers });
  });

  return app;
}
