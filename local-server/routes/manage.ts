import { endTrip } from '../tracking';
import type { Express, Response } from 'express';
import { CATEGORY_LABELS } from '../../shared/constants';
import { cancelRequestSchema, respondToOfferSchema, updateListingSchema } from '../../shared/schemas';
import { MAX_CUSTODY_ATTEMPTS } from '../../shared/server/custody';
import type { Request as DonationRequest, User } from '../../shared/types';
import { type AuthenticatedRequest, requireAuth } from '../auth';
import { notify } from '../notifications';
import { emitRequestEvent } from '../requestEvents';
import { AtomicHttpError, reserveListingAtomically } from '../requests';
import type { DatabaseState, LocalStore } from '../store';
import { presentListing } from './listings';
import { checkApprovedOrgOwner } from './needs';

function fail(res: Response, status: number, error: string) {
  res.status(status).json({ error });
}

const ownerOf = (state: DatabaseState, orgId: string) => state.organisations.find((o) => o.id === orgId)?.ownerId;

/**
 * Cancel a request that hasn't been picked up: listing back in circulation, pledge returned.
 * Shared by "cancel reservation" (home or donor) and "withdraw listing" (donor).
 */
export function cancelRequestRecord(
  store: LocalStore,
  r: DonationRequest,
  actor: User,
  actorRole: string,
  reason: string,
  listingBackTo: 'available' | 'keep' = 'available',
) {
  const state = store.getState();
  const listing = state.listings.find((l) => l.id === r.listingId);
  const item = state.needItems.find((n) => n.id === r.needItemId);
  r.status = 'cancelled';
  r.pickupDeadline = undefined;
  endTrip(store, r, 'ended');
  r.timeline.push({ status: 'cancelled', at: new Date().toISOString(), actorRole, note: reason });
  if (listing && listing.status === 'reserved' && listingBackTo === 'available') listing.status = 'available';
  if (item && listing) item.quantityPledged = Math.max(item.quantityReceived, item.quantityPledged - listing.quantity);
  store.save();
  emitRequestEvent(r.id, 'request', { status: r.status, timeline: r.timeline });
  notify(
    store,
    [r.donorId, r.volunteerId, ownerOf(state, r.orgId)],
    { kind: 'cancelled', title: `Handoff cancelled: ${listing?.title ?? 'item'}`, body: reason, link: `/requests/${r.id}` },
    { exclude: actor.id },
  );
}

/** Items 2 & 3: editing and withdrawing listings, cancelling/releasing/unlocking handoffs, closing needs, offers. */
export function registerManageRoutes(app: Express, store: LocalStore) {
  // --- Donor: edit or withdraw a listing ------------------------------------------------
  app.patch('/api/listings/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = updateListingSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, parsed.error.issues[0]?.message ?? 'Check the details.');
    const listing = store.getState().listings.find((l) => l.id === req.params.id);
    if (!listing || listing.donorId !== req.currentUser!.id) return fail(res, 404, 'Listing not found.');
    if (listing.status !== 'available') return fail(res, 409, 'A home has already reserved this item, so it can no longer be edited.');
    Object.assign(listing, parsed.data);
    store.save();
    res.json({ listing: presentListing(listing, req.currentUser!.id) });
  });

  app.post('/api/listings/:id/withdraw', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const user = req.currentUser!;
    const listing = state.listings.find((l) => l.id === req.params.id);
    if (!listing || listing.donorId !== user.id) return fail(res, 404, 'Listing not found.');
    if (listing.status === 'donated') return fail(res, 409, 'This item has already been delivered.');
    if (listing.status === 'removed') return fail(res, 409, 'This listing is already withdrawn.');
    const active = state.requests.find((r) => r.listingId === listing.id && ['pending', 'accepted', 'picked_up'].includes(r.status));
    if (active?.status === 'picked_up') return fail(res, 409, 'A volunteer has already collected this item.');
    if (active) cancelRequestRecord(store, active, user, 'donor', 'The donor withdrew the item.', 'keep');
    listing.status = 'removed';
    listing.removedReason = 'withdrawn';
    listing.offeredToNeedItemId = undefined;
    store.save();
    res.json({ listing: presentListing(listing, user.id) });
  });

  // --- Handoffs: cancel (home or donor), release (volunteer), unlock (home or admin) -------
  app.post('/api/requests/:id/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
    const parsed = cancelRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, 'Check the reason.');
    const state = store.getState();
    const user = req.currentUser!;
    const r = state.requests.find((x) => x.id === req.params.id);
    if (!r) return fail(res, 404, 'Request not found.');
    const role = user.id === r.donorId ? 'donor' : user.id === ownerOf(state, r.orgId) ? 'organisation' : user.roles.includes('admin') ? 'admin' : null;
    if (!role) return fail(res, 403, 'Only the donor or the receiving home can cancel this handoff.');
    if (r.status !== 'pending' && r.status !== 'accepted') {
      return fail(res, 409, r.status === 'picked_up' ? 'The item is already on its way; it can no longer be cancelled.' : `This handoff is already ${r.status}.`);
    }
    const who = role === 'donor' ? 'The donor' : role === 'admin' ? 'The Cape of Care team' : 'The home';
    cancelRequestRecord(store, r, user, role, parsed.data.reason ? `${who} cancelled: ${parsed.data.reason}` : `${who} cancelled the handoff.`);
    res.json({ ok: true });
  });

  app.post('/api/requests/:id/release', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const user = req.currentUser!;
    const r = state.requests.find((x) => x.id === req.params.id);
    if (!r || r.volunteerId !== user.id) return fail(res, 404, 'Pickup not found.');
    if (r.status !== 'accepted') return fail(res, 409, 'Only pickups you have not collected yet can be handed back.');
    endTrip(store, r, 'ended');
    r.status = 'pending';
    r.volunteerId = undefined;
    r.pickupDeadline = undefined;
    r.attempts = 0;
    r.timeline.push({ status: 'pending', at: new Date().toISOString(), actorRole: 'volunteer', note: `${user.name} can't make it; back in the pickup list.` });
    store.save();
    emitRequestEvent(r.id, 'request', { status: r.status, timeline: r.timeline });
    const listing = state.listings.find((l) => l.id === r.listingId);
    notify(store, [r.donorId, ownerOf(state, r.orgId)], {
      kind: 'released',
      title: `${user.name} can't collect ${listing?.title ?? 'the item'}`,
      body: "It's back in the pickup list for another volunteer.",
      link: `/requests/${r.id}`,
    });
    res.json({ ok: true });
  });

  app.post('/api/requests/:id/unlock', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const user = req.currentUser!;
    const r = state.requests.find((x) => x.id === req.params.id);
    if (!r) return fail(res, 404, 'Request not found.');
    const allowed = user.roles.includes('admin') || user.id === ownerOf(state, r.orgId);
    if (!allowed) return fail(res, 403, 'Only the receiving home or an admin can reset the code attempts.');
    if (r.attempts < MAX_CUSTODY_ATTEMPTS) return fail(res, 409, 'This handoff is not locked.');
    r.attempts = 0;
    r.timeline.push({ status: r.status, at: new Date().toISOString(), actorRole: user.roles.includes('admin') ? 'admin' : 'organisation', note: 'Code attempts reset after a lockout.' });
    store.save();
    emitRequestEvent(r.id, 'request', { status: r.status, attempts: 0, attemptsRemaining: MAX_CUSTODY_ATTEMPTS, locked: false, timeline: r.timeline });
    notify(store, [r.donorId, r.volunteerId], { kind: 'unlocked', title: 'You can enter the code again', body: 'The home reset the attempts. Check the code carefully.', link: `/requests/${r.id}` }, { exclude: user.id });
    res.json({ ok: true });
  });

  // --- Homes: close or reopen a need -----------------------------------------------------
  for (const [path, status] of [['close', 'closed'], ['reopen', 'open']] as const) {
    app.post(`/api/needs/:id/${path}`, requireAuth, (req: AuthenticatedRequest, res) => {
      const need = store.getState().needs.find((n) => n.id === req.params.id);
      if (!need) return fail(res, 404, 'Need not found.');
      const gate = checkApprovedOrgOwner(store, req.currentUser!, need.orgId);
      if (!gate.ok) return fail(res, gate.status, gate.error);
      if (status === 'open' && need.status === 'fulfilled') return fail(res, 409, 'This need is already fulfilled.');
      need.status = status;
      store.save();
      res.json({ need });
    });
  }

  // --- Item 2: offers made with "I can give this" ------------------------------------------
  app.get('/api/offers', requireAuth, (req: AuthenticatedRequest, res) => {
    const state = store.getState();
    const myOrgIds = new Set(state.organisations.filter((o) => o.ownerId === req.currentUser!.id).map((o) => o.id));
    const offers = state.listings
      .filter((l) => l.status === 'available' && l.offeredToNeedItemId)
      .map((l) => ({ listing: l, needItem: state.needItems.find((n) => n.id === l.offeredToNeedItemId) }))
      .filter((o) => o.needItem && myOrgIds.has(o.needItem.orgId))
      .map((o) => ({
        listing: presentListing(o.listing, req.currentUser!.id),
        needItem: o.needItem!,
        donorName: state.users.find((u) => u.id === o.listing.donorId)?.name ?? 'A donor',
      }));
    res.json({ offers });
  });

  app.post('/api/offers/:listingId/respond', requireAuth, async (req: AuthenticatedRequest, res) => {
    const parsed = respondToOfferSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'Choose accept or decline.');
    const state = store.getState();
    const user = req.currentUser!;
    const listing = state.listings.find((l) => l.id === req.params.listingId);
    const needItem = listing?.offeredToNeedItemId ? state.needItems.find((n) => n.id === listing.offeredToNeedItemId) : undefined;
    if (!listing || !needItem) return fail(res, 404, 'Offer not found.');
    const gate = checkApprovedOrgOwner(store, user, needItem.orgId, parsed.data.accept ? 'ReserveItem' : undefined);
    if (!gate.ok) return fail(res, gate.status, gate.error);

    if (!parsed.data.accept) {
      listing.offeredToNeedItemId = undefined;
      store.save();
      notify(store, [listing.donorId], {
        kind: 'offer_declined',
        title: `${gate.org.name} can't use your ${listing.title} right now`,
        body: 'It stays listed, so other homes can still reserve it.',
        link: `/matches?listing=${listing.id}`,
      });
      return res.json({ ok: true });
    }
    try {
      const reserved = await reserveListingAtomically({ store, actor: user, listingId: listing.id, needItemId: needItem.id });
      listing.offeredToNeedItemId = undefined;
      store.save();
      res.status(201).json(reserved);
    } catch (err) {
      if (err instanceof AtomicHttpError) return fail(res, err.status, err.message);
      throw err;
    }
  });
}

/** Called by POST /api/listings when the donor used "I can give this". Returns an error message or null. */
export function attachOffer(store: LocalStore, listingId: string, needItemId: string): string | null {
  const state = store.getState();
  const listing = state.listings.find((l) => l.id === listingId)!;
  const needItem = state.needItems.find((n) => n.id === needItemId);
  const need = needItem && state.needs.find((n) => n.id === needItem.needId);
  const org = needItem && state.organisations.find((o) => o.id === needItem.orgId);
  if (!needItem || !need || !org || org.status !== 'approved' || need.status !== 'open') return 'That need is no longer open.';
  if (needItem.category !== listing.category) {
    return `That need is for ${CATEGORY_LABELS[needItem.category].toLowerCase()}, not ${CATEGORY_LABELS[listing.category].toLowerCase()}.`;
  }
  listing.offeredToNeedItemId = needItem.id;
  store.save();
  const donor = state.users.find((u) => u.id === listing.donorId);
  notify(store, [org.ownerId], {
    kind: 'offer_received',
    title: `${donor?.name ?? 'A donor'} offered ${listing.quantity} × ${listing.title}`,
    body: `For "${needItem.title}". Accept it to reserve it.`,
    link: '/home',
  });
  return null;
}
