/**
 * Urgent-need alerts (Phase 10). When a home publishes a high-urgency need, nearby volunteers who do
 * pickups and deliveries get an in-app notification; those who opted in also get an email.
 * Used by the local server and the secure-api Lambda, so both pick the same people.
 */
import { HYDERABAD_LOCALITIES } from './constants';
import { distanceM } from './geo';

/** Volunteers within this distance of the home are alerted. */
export const URGENT_ALERT_RADIUS_KM = 10;
/** At most this many people per need, nearest first, so one post can't mail the whole city. */
export const URGENT_ALERT_MAX_RECIPIENTS = 25;

export interface AlertCandidate {
  userId: string;
  email?: string | null;
  name?: string | null;
  area?: string | null;
  lat?: number | null;
  lng?: number | null;
  roles?: (string | null)[] | null;
  suspended?: boolean | null;
  helpTypes?: (string | null)[] | null;
  urgentEmailAlerts?: boolean | null;
}

export interface AlertRecipient {
  userId: string;
  email?: string;
  name?: string;
  distanceKm: number;
  sendEmail: boolean;
}

function coordsOf(c: AlertCandidate): { lat: number; lng: number } | null {
  if (typeof c.lat === 'number' && typeof c.lng === 'number') return { lat: c.lat, lng: c.lng };
  const locality = c.area ? HYDERABAD_LOCALITIES[c.area] : undefined;
  return locality ?? null;
}

/** Nearby delivery volunteers for a home, nearest first. `excludeUserIds`: the home's own staff. */
export function pickUrgentAlertRecipients(
  home: { lat: number; lng: number },
  candidates: AlertCandidate[],
  excludeUserIds: string[] = [],
): AlertRecipient[] {
  const excluded = new Set(excludeUserIds);
  const out: AlertRecipient[] = [];
  for (const c of candidates) {
    if (excluded.has(c.userId) || c.suspended) continue;
    if (c.roles && !c.roles.includes('volunteer')) continue;
    const helps = (c.helpTypes ?? []).filter(Boolean);
    if (!helps.includes('delivery') && !helps.includes('both')) continue;
    const at = coordsOf(c);
    if (!at) continue;
    const distanceKm = distanceM(home, at) / 1000;
    if (distanceKm > URGENT_ALERT_RADIUS_KM) continue;
    out.push({
      userId: c.userId,
      email: c.email ?? undefined,
      name: c.name ?? undefined,
      distanceKm: Math.round(distanceKm * 10) / 10,
      sendEmail: Boolean(c.urgentEmailAlerts && c.email),
    });
  }
  return out.sort((a, b) => a.distanceKm - b.distanceKm).slice(0, URGENT_ALERT_MAX_RECIPIENTS);
}

export interface UrgentNeedInfo {
  homeName: string;
  homeArea: string;
  needTitle: string;
  items: { title: string; quantityWanted: number }[];
}

export function urgentNeedNotification(info: UrgentNeedInfo) {
  return {
    kind: 'urgent_need' as const,
    title: `Urgent: ${info.homeName} needs help`,
    body: `${info.needTitle} (${info.homeArea}). Can you pick up a donation nearby?`,
    link: '/needs',
  };
}

/** Plain-text email. `siteUrl` is the public address of the app, if known. */
export function urgentNeedEmail(info: UrgentNeedInfo, recipient: { name?: string; distanceKm: number }, siteUrl?: string) {
  const items = info.items
    .slice(0, 6)
    .map((i) => `- ${i.title}: ${i.quantityWanted}`)
    .join('\n');
  const link = siteUrl ? `${siteUrl.replace(/\/$/, '')}/needs` : 'the Needs page in Cape of Care';
  const subject = `Urgent need near you: ${info.homeName}`;
  const text = [
    `Hello${recipient.name ? ` ${recipient.name}` : ''},`,
    '',
    `${info.homeName} in ${info.homeArea}, about ${recipient.distanceKm} km from you, has posted an urgent need: ${info.needTitle}.`,
    '',
    items,
    '',
    `If you can pick up a donation for them, open ${link}.`,
    '',
    'You get this email because you turned on urgent-need emails in your volunteer profile.',
    'To stop them, open Volunteer > Edit profile and turn the option off.',
    '',
    'Cape of Care',
  ].join('\n');
  return { subject, text };
}
