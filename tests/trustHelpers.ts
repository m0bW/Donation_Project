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
