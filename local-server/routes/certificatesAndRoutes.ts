import crypto from 'node:crypto';
import type { Express } from 'express';
import { resolveLocalityCoords } from '../../shared/matching';
import { planPooledRoute, type PlannedRoute, type RouteStopInput } from '../../shared/routing';
import type { Certificate } from '../../shared/types';
import { type AuthenticatedRequest, requireAuth, requireRole } from '../auth';
import type { LocalStore } from '../store';
import { sweepPickupTimeouts } from '../timeouts';

export interface Phase9Options {
  /** Refine route distance/time with Amazon Location v2 (LOCAL_USE_AWS_ROUTES=true). */
  routeRefiner?: (route: PlannedRoute, start: { lat: number; lng: number }) => Promise<PlannedRoute>;
}

/** 10-character verification id: unguessable, short enough for a QR code and a typed URL. */
function certificateId(): string {
  return crypto.randomBytes(8).toString('base64url').replace(/[-_]/g, '').slice(0, 10).toUpperCase().padEnd(10, 'X');
}

/** Flow 9: PDF certificates with a public verify page, pooled pickup routes, and the timeout sweep. */
export function registerPhase9Routes(app: Express, store: LocalStore, options: Phase9Options = {}) {
  app.post('/api/certificates', requireRole('volunteer'), (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const user = req.currentUser!;
    const vp = state.volunteerProfiles.find((v) => v.userId === user.id);
    if (!vp || vp.hours <= 0) {
      res.status(400).json({ error: 'Certificates are issued once a home has confirmed some of your hours.' });
      return;
    }
    const cert: Certificate = {
      id: certificateId(),
      userId: user.id,
      volunteerName: user.name,
      hours: vp.hours,
      issuedAt: new Date().toISOString(),
    };
    state.certificates.push(cert);
    store.save();
    res.status(201).json({ certificate: cert });
  });

  app.get('/api/certificates/mine', requireAuth, (req: AuthenticatedRequest, res) => {
    const mine = store
      .getState()
      .certificates.filter((c) => c.userId === req.currentUser!.id)
      .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
    res.json({ certificates: mine });
  });

  // Public: only the three fields printed on the certificate. Nothing else, ever.
  app.get('/api/verify/:id', (req, res) => {
    const cert = store.getState().certificates.find((c) => c.id === String(req.params.id).toUpperCase());
    if (!cert) {
      res.status(404).json({ error: 'No certificate with this number.' });
      return;
    }
    res.json({ volunteerName: cert.volunteerName, hours: cert.hours, issuedAt: cert.issuedAt });
  });

  // Pooled run for a volunteer holding 2+ active pickups: collect everything, then drop off.
  app.get('/api/routes/pooled', requireRole('volunteer'), async (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const user = req.currentUser!;
    const active = state.requests.filter(
      (r) => r.volunteerId === user.id && r.delivery === 'volunteer' && (r.status === 'accepted' || r.status === 'picked_up'),
    );
    const stops: RouteStopInput[] = [];
    for (const r of active) {
      const listing = state.listings.find((l) => l.id === r.listingId);
      const donor = state.users.find((u) => u.id === r.donorId);
      const org = state.organisations.find((o) => o.id === r.orgId);
      if (!listing || !org) continue;
      if (r.status === 'accepted') {
        // The assigned volunteer may see exact pickup coordinates (Flow 7 rule).
        const p = resolveLocalityCoords(listing.area, listing.lat ?? donor?.lat, listing.lng ?? donor?.lng);
        stops.push({ requestId: r.id, kind: 'pickup', label: `Collect ${listing.title}`, area: listing.area, ...p });
      }
      stops.push({ requestId: r.id, kind: 'dropoff', label: `Deliver to ${org.name}`, area: org.area, lat: org.lat, lng: org.lng });
    }
    const start = resolveLocalityCoords(user.area, user.lat, user.lng);
    let route = planPooledRoute(start, stops);
    if (options.routeRefiner && route.stops.length > 1) {
      try {
        route = await options.routeRefiner(route, start);
      } catch {
        // Keep the straight-line estimate.
      }
    }
    res.json({ requestCount: active.length, pooled: active.length >= 2, start, route });
  });

  // Manual trigger for demos and support; the dev server also sweeps every 30 seconds.
  app.post('/api/admin/sweep-timeouts', requireRole('admin'), (_req, res) => {
    res.json({ released: sweepPickupTimeouts(store) });
  });
}
