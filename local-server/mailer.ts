/**
 * The local app sends no real email. Messages go to this in-memory outbox (read by tests) and to the
 * server console, so you can see what a volunteer would receive. On AWS, Amazon SES sends them.
 */
export interface OutboxEmail {
  to: string;
  subject: string;
  text: string;
  sentAt: string;
}

export const localOutbox: OutboxEmail[] = [];

export function sendLocalEmail(to: string, subject: string, text: string) {
  localOutbox.push({ to, subject, text, sentAt: new Date().toISOString() });
  if (localOutbox.length > 100) localOutbox.shift();
  if (!process.env.VITEST) console.info(`[email, not sent in local mode] to ${to}: ${subject}`);
}
