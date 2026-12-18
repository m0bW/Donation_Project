import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { createReportSchema, resolveReportSchema, suspendUserSchema } from '../../shared/schemas';
import { MAX_CUSTODY_ATTEMPTS } from '../../shared/server/custody';
import type { Report } from '../../shared/types';
import { type AuthenticatedRequest, requireAuth, requireRole } from '../auth';
import { notify } from '../notifications';
import type { DatabaseState, LocalStore } from '../store';
import { cancelRequestRecord } from './manage';

function fail(res: Response, status: number, error: string) {
  res.status(status).json({ error });
}

const DAY = 86_400_000;

function targetExists(state: DatabaseState, type: Report['targetType'], id: string): boolean {
  switch (type) {
    case 'listing':
      return state.listings.some((l) => l.id === id);
    case 'need':
      return state.needs.some((n) => n.id === id);
    case 'message':
      return state.messages.some((m) => m.id === id);
    case 'user':
      return state.users.some((u) => u.id === id);
    case 'organisation':
      return state.organisations.some((o) => o.id === id);
  }
}

function describeTarget(state: DatabaseState, r: Report): string {
  switch (r.targetType) {
    case 'listing':
      return `Item: ${state.listings.find((l) => l.id === r.targetId)?.title ?? 'deleted'}`;
    case 'need':
      return `Need: ${state.needs.find((n) => n.id === r.targetId)?.title ?? 'deleted'}`;
    case 'message':
      return `Message: "${state.messages.find((m) => m.id === r.targetId)?.text.slice(0, 80) ?? 'deleted'}"`;
    case 'user':
      return `Person: ${state.users.find((u) => u.id === r.targetId)?.name ?? 'deleted'}`;
    case 'organisation':
      return `Organisation: ${state.organisations.find((o) => o.id === r.targetId)?.name ?? 'deleted'}`;
  }
}

/** Why a handoff needs an admin's eye, or null when it is fine. */
export function stuckReason(r: DatabaseState['requests'][number], now = Date.now()): string | null {
  if (r.status === 'delivered' || r.status === 'cancelled') return null;
  if (r.attempts >= MAX_CUSTODY_ATTEMPTS) return 'Locked after 5 wrong codes';
  const since = new Date(r.timeline.at(-1)?.at ?? r.createdAt).getTime();
  if (r.status === 'picked_up' && now - since > 2 * DAY) return 'Collected more than 2 days ago, not delivered';
  if (r.status === 'pending' && now - since > 7 * DAY) return 'Waiting more than a week';
  if (r.status === 'accepted' && r.pickupDeadline && new Date(r.pickupDeadline).getTime() < now) return 'Pickup deadline passed';
  return null;
}

/** Item 10: reports from users, the people list with suspension, and handoffs that are stuck. */
export function registerAdminRoutes(app: Express, store: LocalStore) {
  // Anyone signed in can report something.
  app.post('/api/reports', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = createReportSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Check the report.');
    const state = store.getState();
    if (!targetExists(state, parsed.data.targetType, parsed.data.targetId)) return fail(res, 404, 'That no longer exists.');
    const duplicate = state.reports.find(
      (r) => r.status === 'open' && r.reporterId === req.currentUser!.id && r.targetId === parsed.data.targetId,
    );
    if (duplicate) return res.json({ report: duplicate, message: 'You already reported this; the team will look at it.' });
    const report: Report = {
      id: `rpt-${crypto.randomUUID()}`,
      reporterId: req.currentUser!.id,
      ...parsed.data,
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    state.reports.push(report);
    store.save();
    res.status(201).json({ report, message: 'Thanks. The SevaSetu team will review it.' });
  });

  app.get('/api/admin/reports', requireRole('admin'), (_req, res) => {
    const state = store.getState();
    const reports = [...state.reports]
      .sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.createdAt.localeCompare(a.createdAt))
      .map((r) => ({ ...r, target: describeTarget(state, r), reporterName: state.users.find((u) => u.id === r.reporterId)?.name }));
    res.json({ reports });
  });

  app.post('/api/admin/reports/:id/resolve', requireRole('admin'), (req: AuthenticatedRequest, res) => {
    const parsed = resolveReportSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Choose remove or dismiss.');
    const state = store.getState();
    const report = state.reports.find((r) => r.id === req.params.id);
    if (!report) return fail(res, 404, 'Report not found.');
    if (report.status !== 'open') return fail(res, 409, 'This report was already handled.');
    const admin = req.currentUser!;

    if (parsed.data.action === 'remove') {
      if (report.targetType === 'listing') {
        const listing = state.listings.find((l) => l.id === report.targetId);
        if (listing) {
          const active = state.requests.find((r) => r.listingId === listing.id && (r.status === 'pending' || r.status === 'accepted'));
          if (active) cancelRequestRecord(store, active, admin, 'admin', 'Removed by the SevaSetu team after a report.', 'keep');
          listing.status = 'removed';
          listing.removedReason = 'admin';
        }
      } else if (report.targetType === 'need') {
        const need = state.needs.find((n) => n.id === report.targetId);
        if (need) need.status = 'closed';
      } else if (report.targetType === 'message') {
        const msg = state.messages.find((m) => m.id === report.targetId);
        if (msg) msg.text = '[Removed by the SevaSetu team]';
      } else if (report.targetType === 'user') {
        const user = state.users.find((u) => u.id === report.targetId);
        if (user && !user.roles.includes('admin')) user.suspended = true;
      } else if (report.targetType === 'organisation') {
        const org = state.organisations.find((o) => o.id === report.targetId);
        if (org) {
          org.status = 'rejected';
          org.rejectionReason = 'Removed after a report.';
        }
      }
    }
    // Every open report about the same thing is settled together.
    for (const r of state.reports) {
      if (r.status === 'open' && r.targetId === report.targetId) {
        r.status = parsed.data.action === 'remove' ? 'removed' : 'dismissed';
        r.resolvedAt = new Date().toISOString();
        r.resolvedBy = admin.id;
      }
    }
    store.save();
    notify(store, [report.reporterId], {
      kind: 'report_resolved',
      title: parsed.data.action === 'remove' ? 'Thanks: we removed what you reported' : 'We looked at your report',
      body: parsed.data.action === 'remove' ? undefined : 'It did not break the rules, so it stays up.',
    });
    res.json({ report });
  });

  app.get('/api/admin/users', requireRole('admin'), (req, res) => {
    const state = store.getState();
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const users = state.users
      .filter((u) => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || u.area.toLowerCase().includes(q))
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        roles: u.roles,
        area: u.area,
        createdAt: u.createdAt,
        isDemo: u.isDemo,
        suspended: Boolean(u.suspended),
        listings: state.listings.filter((l) => l.donorId === u.id).length,
        deliveries: state.requests.filter((r) => r.volunteerId === u.id && r.status === 'delivered').length,
        hours: state.volunteerProfiles.find((v) => v.userId === u.id)?.hours ?? 0,
        openReports: state.reports.filter((r) => r.status === 'open' && r.targetType === 'user' && r.targetId === u.id).length,
      }))
      .sort((a, b) => b.openReports - a.openReports || a.name.localeCompare(b.name));
    res.json({ users });
  });

  app.post('/api/admin/users/:id/suspend', requireRole('admin'), (req: AuthenticatedRequest, res) => {
    const parsed = suspendUserSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Choose suspend or restore.');
    const user = store.getState().users.find((u) => u.id === req.params.id);
    if (!user) return fail(res, 404, 'Person not found.');
    if (user.roles.includes('admin')) return fail(res, 400, 'Admin accounts are managed by the platform team.');
    user.suspended = parsed.data.suspended;
    store.save();
    res.json({ id: user.id, suspended: Boolean(user.suspended) });
  });

  app.get('/api/admin/handoffs', requireRole('admin'), (_req, res) => {
    const state = store.getState();
    const handoffs = state.requests
      .map((r) => ({ r, reason: stuckReason(r) }))
      .filter((x) => x.reason)
      .map(({ r, reason }) => ({
        id: r.id,
        status: r.status,
        reason,
        attempts: r.attempts,
        listingTitle: state.listings.find((l) => l.id === r.listingId)?.title ?? 'Item',
        orgName: state.organisations.find((o) => o.id === r.orgId)?.name ?? 'Organisation',
        donorName: state.users.find((u) => u.id === r.donorId)?.name ?? 'Donor',
        volunteerName: r.volunteerId ? state.users.find((u) => u.id === r.volunteerId)?.name : undefined,
        updatedAt: r.timeline.at(-1)?.at ?? r.createdAt,
      }));
    res.json({ handoffs });
  });
}
