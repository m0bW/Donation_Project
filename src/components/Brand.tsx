/**
 * The Cape of Care logo. The full version, with the ribbon, is public/brand/cape-of-care-logo.svg.
 * Its spoon is white and its name is small, so use it large and on an indigo ground. Everywhere else
 * use this mark: the same spoon and cape without the ribbon.
 */
export const BRAND_MARK_VIEWBOX = '145 31 266 266';
export const BRAND_MARK_PATHS = {
  spoon: 'M 222 174 C 192 152, 184 96, 198 62 C 208 38, 232 34, 248 48 C 268 66, 272 118, 250 156 C 242 170, 230 180, 222 188 C 200 212, 192 246, 198 286',
  swoosh: 'M 206 184 C 178 212, 168 248, 174 288',
  cape: 'M 244 166 C 256 196, 286 206, 318 214 C 350 222, 374 246, 386 276 C 348 258, 314 252, 280 264 C 262 270, 244 274, 232 272 C 220 256, 212 246, 206 238 C 212 212, 224 188, 244 166 Z',
};

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox={BRAND_MARK_VIEWBOX} className={className} aria-hidden>
      <g fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round">
        <path d={BRAND_MARK_PATHS.spoon} strokeWidth="11" />
        <path d={BRAND_MARK_PATHS.swoosh} strokeWidth="5.5" />
      </g>
      <path d={BRAND_MARK_PATHS.cape} fill="#ff6b4a" />
    </svg>
  );
}

/** The mark as a PNG data URL, for the PDF certificate (jsPDF can't draw SVG). Null if it can't be drawn. */
export async function brandMarkPng(size = 400): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  const { spoon, swoosh, cape } = BRAND_MARK_PATHS;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${BRAND_MARK_VIEWBOX}" width="${size}" height="${size}">` +
    `<g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round"><path d="${spoon}" stroke-width="11"/>` +
    `<path d="${swoosh}" stroke-width="5.5"/></g><path d="${cape}" fill="#ff6b4a"/></svg>`;
  try {
    const img = new Image();
    img.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    canvas.getContext('2d')!.drawImage(img, 0, 0, size, size);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
