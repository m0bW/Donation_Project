import type { Express } from 'express';
import { computeImpactSummary } from '../../shared/impact';
import type { LocalStore } from '../store';

export function registerImpactRoutes(app: Express, store: LocalStore) {
  // Public aggregate metrics (zero PII, excludes unapproved orgs and removed/draft listings).
  app.get('/api/impact', (req, res) => {
    const raw = String(req.query.includeDemo ?? 'true').toLowerCase();
    const includeDemo = raw !== 'false' && raw !== '0';
    const state = store.getState();
    const summary = computeImpactSummary(
      {
        organisations: state.organisations,
        needs: state.needs,
        needItems: state.needItems,
        listings: state.listings,
        volunteerProfiles: state.volunteerProfiles,
        users: state.users,
        requests: state.requests,
      },
      { includeDemo },
    );
    res.json(summary);
  });
}
