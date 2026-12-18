/**
 * Phase 10: urgent-need alerts on AWS. A high-urgency need notifies nearby delivery volunteers in the
 * app; those who opted in also get an email through Amazon SES (only when ALERT_FROM_EMAIL is set).
 * Never fails the need itself: problems are logged.
 */
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { type UrgentNeedInfo, pickUrgentAlertRecipients, urgentNeedEmail, urgentNeedNotification } from '../../../shared/alerts';
import { type DataClient, listAll } from '../shared/lambdaUtils';
import { notifyUsers } from './usability';

const ses = new SESv2Client({});

export async function alertNearbyVolunteers(
  client: DataClient,
  org: { ownerId: string; name: string; area: string; lat: number; lng: number },
  info: UrgentNeedInfo,
): Promise<number> {
  try {
    const [profiles, users] = await Promise.all([
      listAll((t) => client.models.VolunteerProfile.list({ limit: 500, nextToken: t }), 'volunteer profiles'),
      listAll((t) => client.models.User.list({ limit: 500, nextToken: t }), 'users'),
    ]);
    const byId = new Map(users.map((u) => [u.id, u]));
    const candidates = profiles.map((vp) => {
      const u = byId.get(vp.userId);
      return {
        userId: vp.userId,
        email: u?.email,
        name: u?.name,
        area: u?.area,
        lat: u?.lat,
        lng: u?.lng,
        roles: u?.roles,
        suspended: u?.suspended,
        helpTypes: vp.helpTypes,
        urgentEmailAlerts: vp.urgentEmailAlerts,
      };
    });
    const recipients = pickUrgentAlertRecipients(org, candidates, [org.ownerId]);
    if (!recipients.length) return 0;

    await notifyUsers(client, recipients.map((r) => r.userId), urgentNeedNotification(info));

    const from = process.env.ALERT_FROM_EMAIL;
    const emails = recipients.filter((r) => r.sendEmail && r.email);
    if (from && emails.length) {
      const results = await Promise.allSettled(
        emails.map((r) => {
          const mail = urgentNeedEmail(info, r, process.env.PUBLIC_SITE_URL || undefined);
          return ses.send(
            new SendEmailCommand({
              FromEmailAddress: from,
              Destination: { ToAddresses: [r.email!] },
              Content: { Simple: { Subject: { Data: mail.subject }, Body: { Text: { Data: mail.text } } } },
            }),
          );
        }),
      );
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length) console.error(`Urgent-need emails: ${failed.length} of ${emails.length} failed`, (failed[0] as PromiseRejectedResult).reason);
    }
    return recipients.length;
  } catch (err) {
    console.error('Urgent-need alerts failed', err);
    return 0;
  }
}
