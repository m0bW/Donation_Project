import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { confirmBookingSchema, createSessionSchema, reviewVolunteerApprovalSchema } from '../../shared/schemas';
import type { Booking, Session, User, VolunteerApproval } from '../../shared/types';
import { type AuthenticatedRequest, requireAuth } from '../auth';
import { notify } from '../notifications';
import { emitRequestEvent } from '../requestEvents';
import { AtomicHttpError, withStoreLock } from '../requests';
import type { DatabaseState, LocalStore } from '../store';
import { checkApprovedOrgOwner } from './needs';

function fail(res: Response, status: number, error: string) {
  res.status(status).json({ error });
}

function ownsOrg(state: DatabaseState, user: User, orgId: string) {
  return state.organisations.some((o) => o.id === orgId && o.ownerId === user.id);
}

function volunteerCanGiveTime(state: DatabaseState, user: User): string | null {
  if (!user.roles.includes('volunteer')) return 'Only volunteers can join sessions.';
  const vp = state.volunteerProfiles.find((v) => v.userId === user.id);
  if (!vp?.adultConfirmed18Plus) return 'Complete your 18+ volunteer profile first.';
  if (!vp.helpTypes.some((h) => h === 'time' || h === 'both')) {
    return 'Your profile says deliveries only. Add "Time at a home" to join sessions.';
  }
  return null;
}

/** Session as a viewer sees it: seats left, plus their own booking and approval for that home. */
function presentSession(state: DatabaseState, s: Session, viewer?: User) {
  const org = state.organisations.find((o) => o.id === s.orgId);
  const myBooking = viewer
    ? state.bookings.find((b) => b.sessionId === s.id && b.userId === viewer.id && b.status !== 'cancelled')
    : undefined;
  const myApproval = viewer ? state.volunteerApprovals.find((a) => a.orgId === s.orgId && a.userId === viewer.id) : undefined;
  return {
    ...s,
    orgName: org?.name ?? 'Organisation',
    orgArea: org?.area ?? 'Hyderabad',
    seatsLeft: Math.max(0, s.seats - s.seatsBooked),
    started: new Date(s.startsAt).getTime() <= Date.now(),
    myBooking: myBooking ?? null,
    myApprovalStatus: myApproval?.status ?? null,
  };
}

/**
 * Flow 9 sessions: approved homes post timed sessions; a volunteer needs that home's approval
 * before booking; seats are taken atomically; the home confirms attendance and hours afterwards.
 */
export function registerSessionRoutes(app: Express, store: LocalStore) {
  app.get('/api/sessions', (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const viewer = req.currentUser;
    const mine = req.query.scope === 'mine' && viewer;
    const approvedOrgIds = new Set(state.organisations.filter((o) => o.status === 'approved').map((o) => o.id));
    const sessions = state.sessions
      .filter((s) => (mine ? ownsOrg(state, viewer, s.orgId) : approvedOrgIds.has(s.orgId) && new Date(s.startsAt).getTime() > Date.now() - 6 * 3600_000))
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((s) => presentSession(state, s, viewer));
    res.json({ sessions });
  });

  app.post('/api/sessions', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = createSessionSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid session');
    const gate = checkApprovedOrgOwner(store, req.currentUser!, parsed.data.orgId);
    if (!gate.ok) return fail(res, gate.status, gate.error);

    const session: Session = {
      id: `ses-${crypto.randomUUID()}`,
      orgId: gate.org.id,
      title: parsed.data.title,
      description: parsed.data.description,
      skills: parsed.data.skills,
      startsAt: new Date(parsed.data.startsAt).toISOString(),
      hours: parsed.data.hours,
      seats: parsed.data.seats,
      seatsBooked: 0,
      createdAt: new Date().toISOString(),
      isDemo: false,
    };
    store.getState().sessions.push(session);
    store.save();
    res.status(201).json({ session: presentSession(store.getState(), session, req.currentUser) });
  });

  // Volunteer asks a home for approval (once per home).
  app.post('/api/organisations/:orgId/approvals', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const user = req.currentUser!;
    // Any adult volunteer may ask: an approval is also how a home records that it saw their photo ID,
    // which delivery volunteers need before their first pickup.
    if (!user.roles.includes('volunteer')) return fail(res, 403, 'Only volunteers can ask a home to approve them.');
    if (!state.volunteerProfiles.find((v) => v.userId === user.id)?.adultConfirmed18Plus) {
      return fail(res, 403, 'Complete your 18+ volunteer profile first.');
    }
    const org = state.organisations.find((o) => o.id === req.params.orgId);
    if (!org || org.status !== 'approved') return fail(res, 404, 'Organisation not found.');

    const existing = state.volunteerApprovals.find((a) => a.orgId === org.id && a.userId === user.id);
    if (existing) return res.json({ approval: existing });
    const approval: VolunteerApproval = {
      id: `${org.id}#${user.id}`,
      orgId: org.id,
      userId: user.id,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    state.volunteerApprovals.push(approval);
    store.save();
    notify(store, [org.ownerId], { kind: 'approval_requested', title: `${user.name} wants to help at your sessions`, link: '/home' });
    res.status(201).json({ approval });
  });

  // Volunteers see their own approvals; organisation owners see requests to their home.
  app.get('/api/approvals', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const user = req.currentUser!;
    const approvals = state.volunteerApprovals
      .filter((a) => a.userId === user.id || ownsOrg(state, user, a.orgId))
      .map((a) => {
        const vol = state.users.find((u) => u.id === a.userId);
        const vp = state.volunteerProfiles.find((v) => v.userId === a.userId);
        const org = state.organisations.find((o) => o.id === a.orgId);
        return {
          ...a,
          orgName: org?.name,
          volunteerName: vol?.name,
          volunteerArea: vol?.area,
          volunteerSkills: vp?.skills ?? [],
          volunteerHours: vp?.hours ?? 0,
        };
      });
    res.json({ approvals });
  });

  app.post('/api/approvals/:id/review', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = reviewVolunteerApprovalSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Choose approve or reject.');
    const state = store.getState();
    const approval = state.volunteerApprovals.find((a) => a.id === req.params.id);
    if (!approval) return fail(res, 404, 'Approval request not found.');
    // Approving vouches for the person: Cedar requires the staff member to confirm they saw the photo ID.
    const gate =
      parsed.data.status === 'approved'
        ? checkApprovedOrgOwner(store, req.currentUser!, approval.orgId, 'ApproveVolunteer', { idSeen: parsed.data.idSeen === true })
        : checkApprovedOrgOwner(store, req.currentUser!, approval.orgId);
    if (!gate.ok) return fail(res, gate.status, gate.error);
    if (parsed.data.status === 'approved') {
      approval.idChecked = true;
      approval.idCheckedBy = req.currentUser!.id;
    }
    approval.status = parsed.data.status;
    approval.reviewedAt = new Date().toISOString();
    store.save();
    notify(store, [approval.userId], {
      kind: 'approval_reviewed',
      title: approval.status === 'approved' ? `${gate.org.name} approved you` : `${gate.org.name} did not approve you this time`,
      body: approval.status === 'approved' ? 'Your ID is checked. You can now book their sessions and claim pickups.' : undefined,
      link: '/volunteer',
    });
    res.json({ approval });
  });

  app.post('/api/sessions/:id/book', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const booking = await withStoreLock(store, () => {
        const state = store.getState();
        const user = req.currentUser!;
        const problem = volunteerCanGiveTime(state, user);
        if (problem) throw new AtomicHttpError(403, problem);
        const session = state.sessions.find((s) => s.id === req.params.id);
        if (!session) throw new AtomicHttpError(404, 'Session not found.');
        if (new Date(session.startsAt).getTime() <= Date.now()) throw new AtomicHttpError(400, 'This session has already started.');
        const approval = state.volunteerApprovals.find((a) => a.orgId === session.orgId && a.userId === user.id);
        if (approval?.status !== 'approved') {
          throw new AtomicHttpError(403, 'This home must approve you before you can book its sessions.');
        }
        if (state.bookings.some((b) => b.sessionId === session.id && b.userId === user.id && b.status !== 'cancelled')) {
          throw new AtomicHttpError(409, 'You already booked this session.');
        }
        // Conditional write: seatsBooked < seats (DynamoDB ConditionExpression on AWS).
        if (session.seatsBooked >= session.seats) throw new AtomicHttpError(409, 'This session is full.');
        session.seatsBooked += 1;
        const b: Booking = {
          id: `bkg-${crypto.randomUUID()}`,
          sessionId: session.id,
          orgId: session.orgId,
          userId: user.id,
          status: 'booked',
          hoursConfirmed: 0,
          createdAt: new Date().toISOString(),
        };
        state.bookings.push(b);
        store.save();
        return b;
      });
      res.status(201).json({ booking });
    } catch (err) {
      if (err instanceof AtomicHttpError) return fail(res, err.status, err.message);
      throw err;
    }
  });

  app.post('/api/bookings/:id/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const booking = state.bookings.find((b) => b.id === req.params.id);
    if (!booking || booking.userId !== req.currentUser!.id) return fail(res, 404, 'Booking not found.');
    const session = state.sessions.find((s) => s.id === booking.sessionId);
    if (booking.status !== 'booked') return fail(res, 409, 'Only active bookings can be cancelled.');
    if (session && new Date(session.startsAt).getTime() <= Date.now()) return fail(res, 400, 'The session has already started.');
    booking.status = 'cancelled';
    if (session) session.seatsBooked = Math.max(0, session.seatsBooked - 1);
    store.save();
    res.json({ booking });
  });

  app.get('/api/sessions/:id/bookings', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const session = state.sessions.find((s) => s.id === req.params.id);
    if (!session) return fail(res, 404, 'Session not found.');
    if (!ownsOrg(state, req.currentUser!, session.orgId)) return fail(res, 403, 'Only the home that runs this session can see its bookings.');
    const bookings = state.bookings
      .filter((b) => b.sessionId === session.id)
      .map((b) => ({ ...b, volunteerName: state.users.find((u) => u.id === b.userId)?.name ?? 'Volunteer' }));
    res.json({ bookings });
  });

  // After the session: the home confirms who came and for how long; hours go to the volunteer.
  app.post('/api/bookings/:id/confirm', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = confirmBookingSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Invalid confirmation.');
    const state = store.getState();
    const booking = state.bookings.find((b) => b.id === req.params.id);
    if (!booking) return fail(res, 404, 'Booking not found.');
    const gate = checkApprovedOrgOwner(store, req.currentUser!, booking.orgId);
    if (!gate.ok) return fail(res, gate.status, gate.error);
    const session = state.sessions.find((s) => s.id === booking.sessionId);
    if (!session) return fail(res, 404, 'Session not found.');
    if (new Date(session.startsAt).getTime() > Date.now()) return fail(res, 400, 'Confirm attendance after the session starts.');
    if (booking.status !== 'booked') return fail(res, 409, 'This booking was already confirmed.');

    const hours = parsed.data.attended ? Math.min(parsed.data.hours ?? session.hours, session.hours) : 0;
    booking.status = parsed.data.attended ? 'attended' : 'cancelled';
    booking.hoursConfirmed = hours;
    booking.confirmedAt = new Date().toISOString();
    if (hours > 0) {
      const vp = state.volunteerProfiles.find((v) => v.userId === booking.userId);
      if (vp) vp.hours = Number((vp.hours + hours).toFixed(2));
      notify(store, [booking.userId], { kind: 'hours_confirmed', title: `${hours} hours confirmed for ${session.title}`, body: 'They count towards your certificate.', link: '/volunteer' });
    }
    store.save();
    emitRequestEvent(`booking:${booking.id}`, 'request', { status: booking.status });
    res.json({ booking });
  });
}
