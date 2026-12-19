import type { Certificate } from '../../shared/types';
import { brandMarkPng } from '../components/Brand';
import { nativePlugin } from './nativeApp';

/**
 * Flow 9: the volunteer certificate as an A4 landscape PDF, built in the browser.
 * It carries a QR code to /verify/:id, where anyone can check the name, hours and date (nothing else).
 * jsPDF and qrcode load on demand so they stay out of the main bundle.
 */
export async function buildCertificatePdf(cert: Certificate, origin: string) {
  const [{ jsPDF }, QRCode] = await Promise.all([import('jspdf'), import('qrcode')]);
  const verifyUrl = `${origin}/verify/${cert.id}`;
  const qr = await QRCode.toDataURL(verifyUrl, { margin: 0, width: 360, color: { dark: '#161f4d', light: '#ffffff' } });

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const W = 297;
  const H = 210;

  // Indigo field with a woven band of stepped diamonds, the same motif as the app.
  doc.setFillColor(36, 51, 122);
  doc.rect(0, 0, W, 34, 'F');
  const band = (y: number) => {
    doc.setFillColor(36, 51, 122);
    doc.rect(0, y, W, 8, 'F');
    for (let x = 4; x < W; x += 12) {
      doc.setFillColor(178, 58, 46);
      doc.rect(x + 2, y + 1, 4, 6, 'F');
      doc.rect(x, y + 3, 8, 2, 'F');
      doc.setFillColor(227, 169, 43);
      doc.rect(x + 3, y + 3, 2, 2, 'F');
    }
  };
  band(34);
  band(H - 8);

  const mark = await brandMarkPng();
  if (mark) doc.addImage(mark, 'PNG', 16, 4, 26, 26);
  const nameX = mark ? 46 : 20;
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('Cape of Care', nameX, 18);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text('Hyderabad community giving and volunteering', nameX, 25);

  doc.setTextColor(22, 31, 77);
  doc.setFontSize(14);
  doc.text('Certificate of volunteer service', 20, 64);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(34);
  doc.text(cert.volunteerName, 20, 84, { maxWidth: 190 });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(14);
  const hours = Number.isInteger(cert.hours) ? String(cert.hours) : cert.hours.toFixed(1);
  doc.text(
    `gave ${hours} confirmed hours of service to verified children's homes in Hyderabad,`,
    20,
    102,
    { maxWidth: 190 },
  );
  doc.text('collecting and delivering donated items and volunteering at sessions.', 20, 110, { maxWidth: 190 });

  doc.setFontSize(11);
  doc.setTextColor(93, 101, 144);
  const issued = new Date(cert.issuedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  doc.text(`Issued ${issued}`, 20, 140);
  doc.text(`Certificate number ${cert.id}`, 20, 147);
  doc.text('Hours are confirmed by the receiving homes, not self-reported.', 20, 160);

  doc.addImage(qr, 'PNG', W - 82, 58, 60, 60);
  doc.setFontSize(10);
  doc.text('Scan to verify', W - 82, 126);
  doc.setTextColor(36, 51, 122);
  doc.text(verifyUrl, W - 82, 132, { maxWidth: 62 });

  return doc;
}

export async function downloadCertificatePdf(cert: Certificate, origin = window.location.origin) {
  const doc = await buildCertificatePdf(cert, origin);
  const name = `Cape-of-Care-certificate-${cert.id}.pdf`;
  // The Android app can't download files from a page, so it opens the phone's share sheet instead.
  const files = nativePlugin<{ writeFile(o: { path: string; data: string; directory: 'CACHE' }): Promise<{ uri: string }> }>('Filesystem');
  const share = nativePlugin<{ share(o: { title: string; files: string[] }): Promise<unknown> }>('Share');
  if (!files || !share) return void doc.save(name);
  const { uri } = await files.writeFile({ path: name, data: doc.output('datauristring').split(',')[1], directory: 'CACHE' });
  await share.share({ title: name, files: [uri] }).catch(() => undefined); // closing the sheet counts as an error
}
