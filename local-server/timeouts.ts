import { DEFAULT_PICKUP_TIMEOUT_MINUTES } from '../shared/constants';
import { notify } from './notifications';
import { emitRequestEvent } from './requestEvents';
import type { LocalStore } from './store';
import { endTrip, sweepTrips } from './tracking';

/** Flow 9: minutes a volunteer has between claiming and confirming pickup. PICKUP_TIMEOUT_MINUTES overrides. */
export function pickupTimeoutMinutes(override?: number): number {
  const fromEnv = Number(process.env.PICKUP_TIMEOUT_MINUTES);
  if (override && override > 0) return override;
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_PICKUP_TIMEOUT_MINUTES;
}

export function pickupDeadlineFrom(now: Date, minutes: number): string {
  return new Date(now.getTime() + minutes * 60_000).toISOString();
}

/**
 * Local stand-in for the EventBridge Scheduler one-shot: any accepted pickup past its deadline goes
 * back to `pending` with no volunteer, so it reappears in the delivery feed. Same condition as the
 * AWS conditional write: still `accepted`, still held by the same volunteer.
 */
export function sweepPickupTimeouts(store: LocalStore, now = new Date()): string[] {
  const state = store.getState();
  const released: string[] = [];
  for (const r of state.requests) {
    if (r.status !== 'accepted' || !r.volunteerId || !r.pickupDeadline) continue;
    if (new Date(r.pickupDeadline).getTime() > now.getTime()) continue;
    const volunteer = state.users.find((u) => u.id === r.volunteerId);
    endTrip(store, r, 'ended', now);
    r.status = 'pending';
    r.volunteerId = undefined;
    r.pickupDeadline = undefined;
    r.attempts = 0;
    r.timeline.push({
      status: 'pending',
      at: now.toISOString(),
      actorRole: 'system',
      note: `Pickup was not confirmed in time${volunteer ? ` by ${volunteer.name}` : ''}; back in the volunteer feed.`,
    });
    released.push(r.id);
    emitRequestEvent(r.id, 'request', { status: r.status, timeline: r.timeline, reassigned: true });
    const title = state.listings.find((l) => l.id === r.listingId)?.title ?? 'the item';
    const orgOwner = state.organisations.find((o) => o.id === r.orgId)?.ownerId;
    notify(store, [volunteer?.id], { kind: 'released', title: `Your pickup of ${title} was handed to someone else`, body: 'It was not confirmed in time.', link: '/volunteer' });
    notify(store, [r.donorId, orgOwner], { kind: 'released', title: `Finding a new volunteer for ${title}`, body: 'The first volunteer did not collect it in time.', link: `/requests/${r.id}` });
  }
  if (released.length) store.save();
  return released;
}

/** Every 30 seconds: unconfirmed pickups go back to the feed, and live trips get their safety checks. */
export function startPickupTimeoutSweeper(store: LocalStore, everyMs = 30_000): () => void {
  const timer = setInterval(() => {
    sweepPickupTimeouts(store);
    sweepTrips(store);
  }, everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
