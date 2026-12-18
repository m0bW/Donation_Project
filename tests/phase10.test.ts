import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalApp } from '../local-server/app';
import { localOutbox } from '../local-server/mailer';
import { createMemoryStore, type LocalStore } from '../local-server/store';
import { NEED_KIT_SYSTEM_PROMPT, startVoiceTranscriptionSchema } from '../shared/ai';
import { simulateNeedKit } from '../shared/aiSimulator';
import { URGENT_ALERT_MAX_RECIPIENTS, pickUrgentAlertRecipients, urgentNeedEmail } from '../shared/alerts';
import { HYDERABAD_LOCALITIES } from '../shared/constants';

let baseUrl = '';
let store: LocalStore;
let closeServer: () => Promise<void>;

async function api(path: string, init: RequestInit & { token?: string } = {}) {
  const { token, ...rest } = init;
  const res = await fetch(`${baseUrl}${path}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  return { status: res.status, body: (await res.json()) as any };
}

async function tokenFor(userId: string): Promise<string> {
  const res = await api('/api/auth/demo-switch', { method: 'POST', body: JSON.stringify({ userId }) });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

beforeAll(async () => {
  store = createMemoryStore();
  const app = createLocalApp(store, { enableDemoSwitch: true });
  const server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

afterAll(async () => {
  await closeServer();
});

const madhapur = HYDERABAD_LOCALITIES.Madhapur;

describe('Phase 10: who gets an urgent-need alert', () => {
  const base = { roles: ['volunteer'], helpTypes: ['delivery'] };

  it('picks nearby delivery volunteers, nearest first, and emails only those who opted in', () => {
    const picked = pickUrgentAlertRecipients(madhapur, [
      { ...base, userId: 'far', area: 'Secunderabad', email: 'far@x.in', urgentEmailAlerts: true },
      { ...base, userId: 'near-opted', area: 'Kondapur', email: 'a@x.in', urgentEmailAlerts: true },
      { ...base, userId: 'here', area: 'Madhapur', email: 'b@x.in' },
      { ...base, userId: 'time-only', area: 'Madhapur', helpTypes: ['time'] },
      { ...base, userId: 'suspended', area: 'Madhapur', suspended: true },
      { ...base, userId: 'staff', area: 'Madhapur' },
      { ...base, userId: 'not-volunteer', area: 'Madhapur', roles: ['donor'] },
    ], ['staff']);
    expect(picked.map((p) => p.userId)).toEqual(['here', 'near-opted']);
    expect(picked.find((p) => p.userId === 'near-opted')?.sendEmail).toBe(true);
    expect(picked.find((p) => p.userId === 'here')?.sendEmail).toBe(false);
  });

  it('uses an exact pin when there is one, and caps the number of people', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ ...base, userId: `v${i}`, lat: madhapur.lat + i * 0.0001, lng: madhapur.lng }));
    const picked = pickUrgentAlertRecipients(madhapur, many);
    expect(picked).toHaveLength(URGENT_ALERT_MAX_RECIPIENTS);
    expect(picked[0].userId).toBe('v0');
  });

  it('writes a plain email that says why it was sent and how to stop it', () => {
    const mail = urgentNeedEmail(
      { homeName: 'Sneha Home', homeArea: 'Madhapur', needTitle: 'Blankets', items: [{ title: 'Warm blankets', quantityWanted: 20 }] },
      { name: 'Karthik', distanceKm: 2.4 },
      'https://capeofcare.example/',
    );
    expect(mail.subject).toContain('Sneha Home');
    expect(mail.text).toContain('Warm blankets: 20');
    expect(mail.text).toContain('https://capeofcare.example/needs');
    expect(mail.text).toMatch(/turn the option off/);
  });
});

describe('Phase 10: urgent needs alert volunteers (local server)', () => {
  const kit = (urgency: 'medium' | 'high') => ({
    orgId: 'demo-org-1',
    title: `Blankets for winter (${urgency})`,
    urgency,
    items: [{ category: 'blankets', title: 'Warm blankets', quantityWanted: 20 }],
  });

  it('a high-urgency need notifies nearby delivery volunteers and emails the one who opted in', async () => {
    const staff = await tokenFor('demo-org-owner-1');
    const before = localOutbox.length;
    const res = await api('/api/needs', { method: 'POST', token: staff, body: JSON.stringify(kit('high')) });
    expect(res.status).toBe(201);
    expect(res.body.alerted).toBeGreaterThanOrEqual(2);

    const notes = store.getState().notifications.filter((n) => n.kind === 'urgent_need');
    const alerted = new Set(notes.map((n) => n.userId));
    expect(alerted.has('demo-donor-vol-1')).toBe(true); // Madhapur, deliveries
    expect(alerted.has('demo-vol-4')).toBe(true); // Kukatpally, about 5 km
    expect(alerted.has('demo-vol-3')).toBe(false); // time at a home only
    expect(alerted.has('demo-org-owner-1')).toBe(false);

    const mails = localOutbox.slice(before);
    expect(mails.map((m) => m.to)).toEqual(['karthik.dv@capeofcare.local']);
    expect(mails[0].subject).toMatch(/Urgent need near you/);
  });

  it('other needs alert nobody', async () => {
    const staff = await tokenFor('demo-org-owner-1');
    const count = store.getState().notifications.filter((n) => n.kind === 'urgent_need').length;
    const res = await api('/api/needs', { method: 'POST', token: staff, body: JSON.stringify(kit('medium')) });
    expect(res.status).toBe(201);
    expect(res.body.alerted).toBe(0);
    expect(store.getState().notifications.filter((n) => n.kind === 'urgent_need')).toHaveLength(count);
  });

  it('volunteers can turn the email on and off, and it is kept when not sent', async () => {
    const token = await tokenFor('demo-vol-2');
    const profile = { area: 'Secunderabad', helpTypes: ['delivery'], freeSlots: ['sat_pm'], skills: [], adultConfirmed18Plus: true };
    const on = await api('/api/volunteers/me', { method: 'PUT', token, body: JSON.stringify({ ...profile, urgentEmailAlerts: true }) });
    expect(on.status).toBe(200);
    expect(on.body.volunteerProfile.urgentEmailAlerts).toBe(true);
    const unchanged = await api('/api/volunteers/me', { method: 'PUT', token, body: JSON.stringify(profile) });
    expect(unchanged.body.volunteerProfile.urgentEmailAlerts).toBe(true);
    const off = await api('/api/volunteers/me', { method: 'PUT', token, body: JSON.stringify({ ...profile, urgentEmailAlerts: false }) });
    expect(off.body.volunteerProfile.urgentEmailAlerts).toBe(false);
  });
});

describe('Phase 10: voice need posting', () => {
  it('accepts only recordings uploaded under voice/ in the offered languages', () => {
    const ok = { orgId: 'o1', audioKey: 'voice/ap-south-1:abc/clip-1.webm', language: 'te-IN' };
    expect(startVoiceTranscriptionSchema.safeParse(ok).success).toBe(true);
    expect(startVoiceTranscriptionSchema.safeParse({ ...ok, audioKey: 'listings/x/clip.webm' }).success).toBe(false);
    expect(startVoiceTranscriptionSchema.safeParse({ ...ok, audioKey: 'voice/x/../../secret.webm' }).success).toBe(false);
    expect(startVoiceTranscriptionSchema.safeParse({ ...ok, audioKey: 'voice/x/clip.exe' }).success).toBe(false);
    expect(startVoiceTranscriptionSchema.safeParse({ ...ok, language: 'ta-IN' }).success).toBe(false);
  });

  it('tells Bedrock the need may be in Telugu or Hindi and to answer in English', () => {
    expect(NEED_KIT_SYSTEM_PROMPT).toMatch(/Telugu or Hindi/);
    expect(NEED_KIT_SYSTEM_PROMPT).toMatch(/item names in English/);
  });

  it('the offline simulator understands spoken Hindi and Telugu, including their digits', () => {
    const hindi = simulateNeedKit('१५ बच्चों के लिए स्कूल किट तुरंत');
    expect(hindi?.urgency).toBe('high');
    expect(hindi?.items.find((i) => i.title === 'Geometry boxes')?.quantityWanted).toBe(15);

    const telugu = simulateNeedKit('౨౦ మంది పిల్లలకు చలి దుప్పట్లు కావాలి');
    expect(telugu?.items.map((i) => i.category)).toContain('blankets');
    expect(telugu?.items[0].quantityWanted).toBe(20);

    expect(simulateNeedKit('40 बच्चों के लिए थाली')?.items[0].category).toBe('utensils');
  });

  it('the local API says Transcribe is for the AWS version', async () => {
    const { localApi } = await import('../src/lib/api.local');
    await expect(localApi.transcribeNeedVoice({ orgId: 'o', language: 'en-IN', audio: new Blob() })).rejects.toThrow(/AWS version/);
  });
});
