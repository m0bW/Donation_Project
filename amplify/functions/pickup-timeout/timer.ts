/**
 * Each claim starts its own timer. If a volunteer releases a pickup and claims it again, the first timer still
 * fires, so a deadline that is clearly in the future means this timer is an old one. Timers are set to the whole
 * second and can fire just before their deadline, hence the minute of slack.
 */
export function isOldTimer(pickupDeadline: string | null | undefined, now: number): boolean {
  return Boolean(pickupDeadline) && Date.parse(pickupDeadline!) > now + 60_000;
}
