import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { needKitRequestSchema } from '../../shared/ai';
import { containsProhibitedContent, createNeedSchema, updateNeedItemSchema, updateNeedPrioritySchema } from '../../shared/schemas';
import { findGovernmentId } from '../../shared/safety';
import type { Need, NeedItem, Organisation, User } from '../../shared/types';
import type { AiProvider } from '../aiProvider';
import { type AuthenticatedRequest, requireAuth } from '../auth';
import { authorize, type PolicyAction } from '../../shared/server/policy';
import type { LocalStore } from '../store';
import { pickUrgentAlertRecipients, urgentNeedEmail, urgentNeedNotification } from '../../shared/alerts';
import { notify } from '../notifications';
import { sendLocalEmail } from '../mailer';

/**
 * Phase 10: an urgent need alerts nearby delivery volunteers (in-app; email if they opted in).
 * Once per need, so switching the priority back and forth can't alert people again.
 */
function alertNearbyVolunteers(store: LocalStore, org: Organisation, need: Need, items: NeedItem[]) {
  if (need.urgency !== 'high' || need.urgentAlertedAt) return 0;
  const state = store.getState();
  const candidates = state.volunteerProfiles.map((vp) => {
    const u = state.users.find((x) => x.id === vp.userId);
    return {
      userId: vp.userId,
      email: u?.email,
      name: u?.name,
      area: u?.area,
      lat: u?.lat,
      lng: u?.lng,
      roles: u?.roles,
      suspended: u?.suspended,
      helpTypes: vp.helpTypes,
      urgentEmailAlerts: vp.urgentEmailAlerts,
    };
  });
  const recipients = pickUrgentAlertRecipients(org, candidates, [org.ownerId]);
  if (!recipients.length) return 0;
  need.urgentAlertedAt = new Date().toISOString();
  const info = { homeName: org.name, homeArea: org.area, needTitle: need.title, items };
  notify(store, recipients.map((r) => r.userId), urgentNeedNotification(info));
  for (const r of recipients.filter((x) => x.sendEmail && x.email)) {
    const mail = urgentNeedEmail(info, r);
    sendLocalEmail(r.email!, mail.subject, mail.text);
  }
  return recipients.length;
}

type OrgCheck = { ok: true; org: Organisation } | { ok: false; status: number; error: string };

/** The one gate every org write goes through: caller owns the org AND it is approved. */
/**
 * The home's own staff, on an approved home. With an action, the Cedar trust rules are asked too
 * (for example: email confirmed before posting a need, ID seen before approving a volunteer).
 */
export function checkApprovedOrgOwner(
  store: LocalStore,
  user: User,
  orgId: string,
  action?: PolicyAction,
  context?: Record<string, boolean>,
): OrgCheck {
  if (!user.roles.includes('organisation')) {
    return { ok: false, status: 403, error: 'Only verified organisation accounts can do this.' };
  }
  const org = store.getState().organisations.find((o) => o.id === orgId);
  if (!org) return { ok: false, status: 404, error: 'Organisation not found.' };
  if (org.ownerId !== user.id) return { ok: false, status: 403, error: 'You do not own this organisation.' };
  if (org.status !== 'approved') {
    return {
      ok: false,
      status: 403,
      error: `Organisation status is '${org.status}'. Unapproved organisations cannot post needs or requests.`,
    };
  }
  if (action) {
    const decision = authorize(store.getState(), user, action, { org, context });
    if (!decision.allowed) return { ok: false, status: 403, error: decision.message };
  }
  return { ok: true, org };
}

function fail(res: Response, status: number, error: string) {
  res.status(status).json({ error });
}

export function registerNeedRoutes(app: Express, store: LocalStore, ai: AiProvider) {
  app.get('/api/needs', (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const user = req.currentUser;
    const isAdmin = user?.roles.includes('admin');
    const visibleOrgIds = new Set(
      state.organisations
        .filter((o) => isAdmin || o.status === 'approved' || (user && o.ownerId === user.id))
        .map((o) => o.id),
    );
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const category = String(req.query.category ?? '');
    const area = String(req.query.area ?? '');
    const urgency = String(req.query.urgency ?? '');
    const itemsOf = (id: string) => state.needItems.filter((ni) => ni.needId === id);
    const needs = state.needs
      .filter((n) => visibleOrgIds.has(n.orgId))
      // Item 8: optional search and filters
      .filter((n) => !q || `${n.title} ${itemsOf(n.id).map((i) => i.title).join(' ')}`.toLowerCase().includes(q))
      .filter((n) => !category || itemsOf(n.id).some((i) => i.category === category))
      .filter((n) => !area || state.organisations.find((o) => o.id === n.orgId)?.area === area)
      .filter((n) => !urgency || n.urgency === urgency);
    const needIds = new Set(needs.map((n) => n.id));
    const needItems = state.needItems.filter((ni) => needIds.has(ni.needId));
    res.json({ needs, needItems });
  });

  app.post('/api/needs', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = createNeedSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid need payload');

    const gate = checkApprovedOrgOwner(store, req.currentUser!, parsed.data.orgId, 'PostNeed');
    if (!gate.ok) return fail(res, gate.status, gate.error);

    const state = store.getState();
    const needId = `need-${crypto.randomUUID()}`;
    const newNeed: Need = {
      id: needId,
      orgId: gate.org.id,
      title: parsed.data.title,
      urgency: parsed.data.urgency,
      status: 'open',
      aiAssisted: parsed.data.aiAssisted ?? false,
      isDemo: false,
      createdAt: new Date().toISOString(),
    };
    const newItems: NeedItem[] = parsed.data.items.map((item) => ({
      id: `ni-${crypto.randomUUID()}`,
      needId,
      orgId: gate.org.id,
      category: item.category,
      title: item.title,
      quantityWanted: item.quantityWanted,
      quantityPledged: 0,
      quantityReceived: 0,
    }));

    state.needs.unshift(newNeed);
    state.needItems.push(...newItems);
    store.save();
    const alerted = alertNearbyVolunteers(store, gate.org, newNeed, newItems);
    res.status(201).json({ need: newNeed, items: newItems, alerted });
  });

  // Change the priority of a posted need. Making it urgent alerts nearby volunteers, once per need.
  app.patch('/api/needs/:id/priority', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = updateNeedPrioritySchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid priority');
    const state = store.getState();
    const need = state.needs.find((n) => n.id === req.params.id);
    if (!need) return fail(res, 404, 'Need not found.');
    const gate = checkApprovedOrgOwner(store, req.currentUser!, need.orgId, 'PostNeed');
    if (!gate.ok) return fail(res, gate.status, gate.error);
    if (need.status !== 'open') return fail(res, 409, 'Only an open need can change priority.');

    need.urgency = parsed.data.urgency;
    const alerted = alertNearbyVolunteers(store, gate.org, need, state.needItems.filter((i) => i.needId === need.id));
    store.save();
    res.json({ need, alerted });
  });

  // Flow 3: one sentence -> proposed NeedItem[] (never saved; the org edits then publishes via POST /api/needs).
  app.post('/api/ai/need-kit', requireAuth, async (req: AuthenticatedRequest, res) => {
    const parsed = needKitRequestSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid request');

    const gate = checkApprovedOrgOwner(store, req.currentUser!, parsed.data.orgId);
    if (!gate.ok) return fail(res, gate.status, gate.error);

    const banned = containsProhibitedContent(parsed.data.sentence);
    if (banned) {
      return fail(res, 400, `Cape of Care only handles items — not money, cooked food or medicines ("${banned}").`);
    }
    if (findGovernmentId(parsed.data.sentence)) {
      return fail(res, 400, 'Remove ID numbers from the sentence.');
    }

    const result = await ai.proposeNeedKit(parsed.data.sentence);
    if (result.ok) {
      res.json({ ok: true, proposal: result.data, source: result.source });
    } else {
      res.json({ ok: false, fallback: 'manual', reason: result.reason, message: result.message, source: result.source });
    }
  });

  // Flow 3: edit a published item (title / wanted quantity). Never below what was already received.
  app.patch('/api/need-items/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = updateNeedItemSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid update');

    const item = store.getState().needItems.find((ni) => ni.id === req.params.id);
    if (!item) return fail(res, 404, 'Need item not found.');
    const gate = checkApprovedOrgOwner(store, req.currentUser!, item.orgId);
    if (!gate.ok) return fail(res, gate.status, gate.error);

    if (parsed.data.quantityWanted !== undefined) {
      const floor = Math.max(item.quantityReceived, item.quantityPledged);
      if (parsed.data.quantityWanted < floor) {
        return fail(res, 400, `Wanted cannot go below ${floor} — that many are already pledged or received.`);
      }
      item.quantityWanted = parsed.data.quantityWanted;
    }
    if (parsed.data.title !== undefined) item.title = parsed.data.title;
    store.save();
    res.json({ needItem: item });
  });
}
