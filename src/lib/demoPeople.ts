import type { MessageKey } from '../i18n/en';

/** The four sample people a visitor can be in the demo. */
export const DONOR = 'demo-donor-1';
export const VOLUNTEER = 'demo-donor-vol-1';
export const HOME_STAFF = 'demo-org-owner-1';
export const ADMIN = 'demo-admin-1';

/** The staff member of a sample home. Homes added during the demo have none. */
export const homeOwnerOf = (orgId: string) => (orgId.startsWith('demo-org-') ? orgId.replace('demo-org-', 'demo-org-owner-') : undefined);

export type DemoRole = 'donor' | 'volunteer' | 'organisation' | 'admin';

export const DEMO_PEOPLE: { role: DemoRole; id: string; name: string; label: MessageKey; body: MessageKey }[] = [
  { role: 'donor', id: DONOR, name: 'Ananya', label: 'demo.donor', body: 'demo.donorBody' },
  { role: 'volunteer', id: VOLUNTEER, name: 'Karthik', label: 'demo.volunteer', body: 'demo.volunteerBody' },
  { role: 'organisation', id: HOME_STAFF, name: 'Lakshmi', label: 'demo.home', body: 'demo.homeBody' },
  { role: 'admin', id: ADMIN, name: 'Kavya', label: 'demo.admin', body: 'demo.adminBody' },
];
