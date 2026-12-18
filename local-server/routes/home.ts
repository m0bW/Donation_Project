import type { Express } from 'express';
import { buildHomeTasks } from '../../shared/homeTasks';
import { type AuthenticatedRequest, requireAuth } from '../auth';
import type { LocalStore } from '../store';

export { buildHomeTasks };

export function registerHomeRoutes(app: Express, store: LocalStore) {
  app.get('/api/home/tasks', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ tasks: buildHomeTasks(store.getState(), req.currentUser!) });
  });
}

