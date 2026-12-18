import crypto from 'node:crypto';
import type { Express } from 'express';
import type { AppNotification } from '../shared/types';
import { type AuthenticatedRequest, requireAuth } from './auth';
import type { LocalStore } from './store';

const MAX_PER_USER = 200;

type NotificationInput = Omit<AppNotification, 'id' | 'userId' | 'createdAt' | 'readAt'>;

/**
 * In-app notification for one or more people. Skips missing ids and the person who caused it.
 * `collapseKey`: if an unread notification with the same kind + link exists, update it instead of
 * stacking another one (used for chat, so a busy conversation is one line, not twenty).
 */
export function notify(
  store: LocalStore,
  userIds: (string | undefined | null)[],
  input: NotificationInput,
  options: { exclude?: string; collapse?: boolean } = {},
): void {
  const state = store.getState();
  const now = new Date().toISOString();
  const targets = [...new Set(userIds.filter((u): u is string => Boolean(u) && u !== options.exclude))];
  for (const userId of targets) {
    if (options.collapse) {
      const existing = state.notifications.find(
        (n) => n.userId === userId && !n.readAt && n.kind === input.kind && n.link === input.link,
      );
      if (existing) {
        existing.title = input.title;
        existing.body = input.body;
        existing.createdAt = now;
        continue;
      }
    }
    state.notifications.push({ id: `ntf-${crypto.randomUUID()}`, userId, createdAt: now, ...input });
  }
  // Keep each person's list bounded.
  const counts = new Map<string, number>();
  for (let i = state.notifications.length - 1; i >= 0; i -= 1) {
    const n = state.notifications[i];
    const c = (counts.get(n.userId) ?? 0) + 1;
    counts.set(n.userId, c);
    if (c > MAX_PER_USER) state.notifications.splice(i, 1);
  }
  store.save();
}

export function registerNotificationRoutes(app: Express, store: LocalStore) {
  app.get('/api/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
    const mine = store
      .getState()
      .notifications.filter((n) => n.userId === req.currentUser!.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ notifications: mine.slice(0, 50), unreadCount: mine.filter((n) => !n.readAt).length });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
    const now = new Date().toISOString();
    for (const n of store.getState().notifications) {
      if (n.userId === req.currentUser!.id && !n.readAt) n.readAt = now;
    }
    store.save();
    res.json({ ok: true });
  });

  app.post('/api/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
    const n = store.getState().notifications.find((x) => x.id === req.params.id && x.userId === req.currentUser!.id);
    if (!n) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    n.readAt ??= new Date().toISOString();
    store.save();
    res.json({ notification: n });
  });
}
