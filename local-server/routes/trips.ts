import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { HYDERABAD_LOCALITIES } from '../../shared/constants';
import { type LatLng, TRACKING, interpolate, isTripActive, nextTarget, openFlags } from '../../shared/geo';
import { checkImageUpload } from '../../shared/safety';
import {
  geocodeSchema,
  handoffPhotoSchema,
  locationBatchSchema,
  pinSchema,
  resolveTripFlagSchema,
} from '../../shared/schemas';
import { authorize, can } from '../../shared/server/policy';
import type { MediaAsset, TripPoint } from '../../shared/types';
import type { AiProvider } from '../aiProvider';
import { type AuthenticatedRequest, requireAuth, requireRole } from '../auth';
import type { LocalStore } from '../store';
import {
  type TrackingOptions,
  broadcastTrip,
  ingestPoints,
  startTrip,
  tripTargets,
  tripTrail,
  viewTrip,
} from '../tracking';
import { signMediaUrl } from './listings';

function fail(res: Response, status: number, error: string, extra: Record<string, unknown> = {}) {
  res.status(status).json({ error, ...extra });
}

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Running demo drives, so a second press restarts rather than doubles them. */
const simulations = new Map<string, ReturnType<typeof setInterval>>();

export function registerTripRoutes(
  app: Express,
  store: LocalStore,
  ai: AiProvider,
  options: TrackingOptions & { enableDemoSwitch?: boolean } = {},
) {
  const lastUpdate = new Map<string, number>();
  const findRequest = (id: string) => store.getState().requests.find((r) => r.id === id);

  // The volunteer's phone sends positions (one or a queued batch) while the trip is on.
  app.post('/api/requests/:id/location', requireAuth, async (req: AuthenticatedRequest, res) => {
    const request = findRequest(String(req.params.id));
    if (!request || !request.trip) return fail(res, 404, 'No live trip for this delivery.');
    const user = req.currentUser!;
    const gate = authorize(store.getState(), user, 'UpdateLocation', { trip: request });
    if (!gate.allowed) return fail(res, 403, 'Only the volunteer carrying this item can share its location, and only until it is delivered.');
    const parsed = locationBatchSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid location.');
    const key = `${request.id}:${user.id}`;
    const last = lastUpdate.get(key) ?? 0;
    const gap = options.locationGapMs ?? TRACKING.minUpdateGapMs;
    if (Date.now() - last < gap) {
      return fail(res, 429, 'Too many updates. Send at most one batch every few seconds.', { retryAfterMs: gap });
    }
    lastUpdate.set(key, Date.now());
    const points: TripPoint[] = parsed.data.points.map((p) => ({ lat: p.lat, lng: p.lng, accuracy: p.accuracy, at: p.at }));
    const result = await ingestPoints(store, request, user, points, options);
    res.json({ ...result, trip: viewTrip(store.getState(), request, user) });
  });

  app.get('/api/requests/:id/trip', requireAuth, (req: AuthenticatedRequest, res) => {
    const request = findRequest(String(req.params.id));
    if (!request) return fail(res, 404, 'Request not found.');
    const view = viewTrip(store.getState(), request, req.currentUser!);
    if (!view) return fail(res, request.trip ? 403 : 404, request.trip ? 'Only people on this delivery can follow it.' : 'No trip yet.');
    res.json({ trip: view });
  });

  // Route replay: admins (accountability) and the volunteer themself.
  app.get('/api/requests/:id/trail', requireAuth, async (req: AuthenticatedRequest, res) => {
    const request = findRequest(String(req.params.id));
    if (!request?.trip) return fail(res, 404, 'No trip for this delivery.');
    if (!can(store.getState(), req.currentUser!, 'ViewTrail', request)) return fail(res, 403, 'Only admins and the volunteer can replay a route.');
    res.json({ points: await tripTrail(store.getState(), request, options) });
  });

  // A photo of the item at pickup and at drop-off, taken by the volunteer. Checked like listing photos:
  // no faces (children may be around at a home), no ID documents, nothing unsafe.
  app.post('/api/requests/:id/handoff-photo', requireAuth, async (req: AuthenticatedRequest, res) => {
    const request = findRequest(String(req.params.id));
    const user = req.currentUser!;
    // Deliveries claimed before live tracking existed get their trip record now.
    if (request && !request.trip && request.volunteerId === user.id && (request.status === 'accepted' || request.status === 'picked_up')) {
      startTrip(request, user.id);
      if (request.status === 'picked_up') request.trip!.phase = 'to_home';
    }
    if (!request?.trip) return fail(res, 404, 'No trip for this delivery.');
    const parsed = handoffPhotoSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Invalid photo.');
    const { stage } = parsed.data;
    const gate = authorize(store.getState(), user, stage === 'pickup' ? 'VerifyPickup' : 'VerifyDelivery', {
      trip: request,
      context: { photoTaken: true },
    });
    if (!gate.allowed) return fail(res, 403, 'Only the volunteer carrying this item takes the handoff photos.');
    const expected = stage === 'pickup' ? 'accepted' : 'picked_up';
    if (request.status !== expected) {
      return fail(res, 409, stage === 'pickup' ? 'The pickup is already confirmed.' : 'Confirm the pickup first.');
    }

    const bytes = Uint8Array.from(Buffer.from(parsed.data.dataBase64, 'base64'));
    const check = checkImageUpload(bytes, parsed.data.mimeType);
    if (!check.ok || !check.mimeType) return fail(res, 400, check.error ?? 'Invalid image');
    let decision;
    try {
      decision = await ai.moderate({ bytes, mimeType: check.mimeType, fileName: parsed.data.fileName });
    } catch {
      return fail(res, 503, 'The photo safety check is unavailable. Try again in a minute.');
    }
    if (!decision.allowed) {
      return fail(res, 422, `${decision.reasons[0]?.message ?? 'This photo is not allowed.'} Photograph only the item, with no people in it.`, {
        blocked: true,
        reasons: decision.reasons,
      });
    }

    const key = `handoffs/${request.id}/${stage}-${crypto.randomUUID()}.${EXTENSIONS[check.mimeType]}`;
    const old = request.trip[stage]?.photoKey;
    store.putMedia(key, bytes);
    const state = store.getState();
    if (old) {
      store.deleteMedia(old);
      state.media = state.media.filter((m) => m.key !== old);
    }
    state.media.push({
      key,
      ownerId: user.id,
      mimeType: check.mimeType,
      sizeBytes: bytes.length,
      originalName: parsed.data.fileName,
      createdAt: new Date().toISOString(),
    } satisfies MediaAsset);
    request.trip[stage] = { ...(request.trip[stage] ?? {}), photoKey: key, photoAt: new Date().toISOString() };
    store.save();
    broadcastTrip(store, request);
    res.status(201).json({ photoUrl: signMediaUrl(key), stage });
  });

  // Demo mode only: drive the volunteer to the next stop along a smooth path, so a trip can be shown
  // without anyone on the road. Real trips never use this.
  app.post('/api/requests/:id/simulate-trip', requireAuth, (req: AuthenticatedRequest, res) => {
    if (!options.enableDemoSwitch) return fail(res, 404, 'Not available.');
    const request = findRequest(String(req.params.id));
    if (!request?.trip || !isTripActive(request.trip)) return fail(res, 404, 'No live trip for this delivery.');
    const user = req.currentUser!;
    if (user.id !== request.volunteerId && !user.roles.includes('admin')) return fail(res, 403, 'Only the volunteer or an admin can run the demo drive.');
    const state = store.getState();
    const volunteer = state.users.find((u) => u.id === request.volunteerId)!;
    const { pickup, drop } = tripTargets(state, request);
    const target = nextTarget(request.trip.phase, pickup, drop);
    if (!target) return fail(res, 409, 'Nothing left to drive to.');
    // First leg starts ~2 km out on the far side from the home, so the drive reads naturally on the map.
    const away = { lat: pickup.lat - drop.lat, lng: pickup.lng - drop.lng };
    const len = Math.hypot(away.lat, away.lng) || 1;
    const start: LatLng = request.trip.lastPoint ?? { lat: target.lat + (away.lat / len) * 0.018, lng: target.lng + (away.lng / len) * 0.018 };
    const path = interpolate(start, target, 14);
    clearInterval(simulations.get(request.id));
    let i = 0;
    const timer = setInterval(() => {
      const current = findRequest(request.id);
      if (!current?.trip || !isTripActive(current.trip) || i >= path.length) {
        clearInterval(timer);
        simulations.delete(request.id);
        return;
      }
      const p = path[i++];
      void ingestPoints(store, current, volunteer, [{ ...p, accuracy: 12, at: new Date().toISOString() }], options, new Date(), true);
    }, 2000);
    timer.unref?.();
    simulations.set(request.id, timer);
    res.status(202).json({ steps: path.length, everyMs: 2000 });
  });

  // Admin: every trip that is live now, plus finished ones still carrying unresolved warnings.
  app.get('/api/admin/live', requireRole('admin'), (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const name = (id?: string) => state.users.find((u) => u.id === id)?.name;
    const trips = state.requests
      .filter((r) => r.trip && (isTripActive(r.trip) || openFlags(r.trip).length))
      .map((r) => {
        const org = state.organisations.find((o) => o.id === r.orgId);
        return {
          requestId: r.id,
          status: r.status,
          itemTitle: state.listings.find((l) => l.id === r.listingId)?.title ?? 'Item',
          volunteerName: name(r.trip!.volunteerId) ?? 'Volunteer',
          donorName: name(r.donorId) ?? 'Donor',
          orgName: org?.name ?? 'Home',
          trip: viewTrip(state, r, req.currentUser!)!,
        };
      })
      .sort((a, b) => (b.trip.flags?.filter((f) => !f.resolvedAt).length ?? 0) - (a.trip.flags?.filter((f) => !f.resolvedAt).length ?? 0));
    res.json({ trips });
  });

  app.post('/api/requests/:id/trip-flags/:flagId/resolve', requireAuth, (req: AuthenticatedRequest, res) => {
    const request = findRequest(String(req.params.id));
    const user = req.currentUser!;
    if (!request?.trip) return fail(res, 404, 'No trip for this delivery.');
    if (!can(store.getState(), user, 'ResolveTripFlag', request)) return fail(res, 403, 'Only admins resolve trip warnings.');
    const parsed = resolveTripFlagSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Say briefly what you found.');
    const flag = [request.trip, ...(request.pastTrips ?? [])].flatMap((t) => t.flags).find((f) => f.id === req.params.flagId);
    if (!flag) return fail(res, 404, 'Warning not found.');
    if (flag.resolvedAt) return fail(res, 409, 'Already resolved.');
    flag.resolvedAt = new Date().toISOString();
    flag.resolvedBy = user.id;
    flag.resolution = parsed.data.resolution;
    store.save();
    broadcastTrip(store, request);
    res.json({ flag });
  });

  // --- Exact spots ------------------------------------------------------------------------------

  /** Suggest a pin for an address: Amazon Location Places when on, else the locality's centre. */
  app.post('/api/geocode', requireAuth, async (req: AuthenticatedRequest, res) => {
    const parsed = geocodeSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Type the address first.');
    if (options.geocoder) {
      const found = await options.geocoder(parsed.data.address).catch(() => null);
      if (found) return res.json({ ...found, source: 'geocode', precise: true });
    }
    const lower = parsed.data.address.toLowerCase();
    const area = Object.keys(HYDERABAD_LOCALITIES).find((a) => lower.includes(a.toLowerCase())) ?? req.currentUser!.area;
    const centre = HYDERABAD_LOCALITIES[area] ?? { lat: 17.385, lng: 78.4867 };
    res.json({ lat: centre.lat, lng: centre.lng, source: 'geocode', precise: false });
  });

  app.post('/api/account/pin', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = pinSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Drop the pin on the map first.');
    const user = store.getState().users.find((u) => u.id === req.currentUser!.id)!;
    user.pin = { lat: parsed.data.lat, lng: parsed.data.lng, source: parsed.data.source, confirmedAt: new Date().toISOString() };
    store.save();
    res.json({ pin: user.pin });
  });

  app.post('/api/organisations/:id/pin', requireAuth, (req: AuthenticatedRequest, res) => {
    const org = store.getState().organisations.find((o) => o.id === req.params.id);
    if (!org || org.ownerId !== req.currentUser!.id) return fail(res, 403, 'Only the home’s own staff can set its drop-off spot.');
    const parsed = pinSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Drop the pin on the map first.');
    org.pin = { lat: parsed.data.lat, lng: parsed.data.lng, source: parsed.data.source, confirmedAt: new Date().toISOString() };
    store.save();
    res.json({ pin: org.pin });
  });
}

