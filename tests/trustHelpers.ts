/** Shared steps for the trust rules: confirm an email, upload a certificate, and the admin's three checks. */

/** A minimal PDF: the server checks the "%PDF-" signature, not the name. */
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

export const HOME_REGISTRATION = {
  registrationType: 'cci',
  registrationNumber: 'CCI/TS/TEST/0001',
  contactPhone: '98480 12345',
} as const;

export const ALL_CHECKS = { certificateChecked: true, registrationChecked: true, phoneChecked: true } as const;

async function call(baseUrl: string, path: string, token: string, body: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** Sign-up returns the code in demo mode; enter it like the person would. */
export async function confirmEmail(baseUrl: string, token: string, code: string) {
  const res = await call(baseUrl, '/api/auth/verify-email', token, { code });
  if (res.status !== 200) throw new Error(`verify-email failed: ${JSON.stringify(res.body)}`);
}

export async function uploadCertificate(baseUrl: string, token: string): Promise<string> {
  const res = await call(baseUrl, '/api/organisations/certificate', token, {
    fileName: 'registration.pdf',
    mimeType: 'application/pdf',
    dataBase64: PDF.toString('base64'),
  });
  if (res.status !== 201) throw new Error(`certificate upload failed: ${JSON.stringify(res.body)}`);
  return res.body.certificateKey as string;
}

/** A tiny JPEG: the server checks the signature, and the simulator moderates by file name. */
export const ITEM_JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]);

/** The volunteer photographs the item at the door (pickup) or at the home (delivery). */
export async function takeHandoffPhoto(baseUrl: string, token: string, requestId: string, stage: 'pickup' | 'delivery') {
  const res = await call(baseUrl, `/api/requests/${requestId}/handoff-photo`, token, {
    stage,
    fileName: `${stage}-item.jpg`,
    mimeType: 'image/jpeg',
    dataBase64: ITEM_JPEG.toString('base64'),
  });
  if (res.status !== 201) throw new Error(`handoff-photo failed: ${JSON.stringify(res.body)}`);
}

/** Claiming a pickup includes agreeing to share live location until delivery. */
export const CLAIM_BODY = JSON.stringify({ locationConsent: true });
