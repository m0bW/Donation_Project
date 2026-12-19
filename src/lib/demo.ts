/**
 * Demo or real site? Only the hosted (AWS) build has both. Visitors start in the demo: the same pages, filled
 * with made-up data that stays in their browser (src/demo/). Real accounts always use the real site.
 */
const CHOICE_KEY = 'capeofcare_site';
const AWS_SESSION_KEY = 'capeofcare_aws_session'; // set by api.aws.ts while someone is signed in
const REAL_ACCOUNT_PAGES = /^\/(auth|forgot-password|reset-password|verify-email|register-home|verify\/(?!SAMPLE))/i;

export type Site = 'demo' | 'live';

export function pickSite(opts: { choice: string | null; signedIn: boolean; path: string; search: string }): Site {
  if (new URLSearchParams(opts.search).has('demo')) return 'demo';
  if (opts.choice === 'demo' || opts.choice === 'live') return opts.choice;
  return opts.signedIn || REAL_ACCOUNT_PAGES.test(opts.path) ? 'live' : 'demo';
}

export function remember(site: Site) {
  try {
    localStorage.setItem(CHOICE_KEY, site);
  } catch {
    // Storage blocked: decided again on the next visit.
  }
}

function currentSite(): Site {
  let choice: string | null = null;
  let signedIn = false;
  try {
    choice = localStorage.getItem(CHOICE_KEY);
    signedIn = Boolean(localStorage.getItem(AWS_SESSION_KEY));
  } catch {
    // Storage blocked.
  }
  const site = pickSite({ choice, signedIn, path: location.pathname, search: location.search });
  // A shared ?demo link, and having signed in to the real site, both last beyond this page.
  if (signedIn || new URLSearchParams(location.search).has('demo')) remember(site);
  return site;
}

const HOSTED = import.meta.env.VITE_RUNTIME_MODE === 'aws';
/** True while this page shows the demo. Fixed until the page loads again. */
export const IS_DEMO = HOSTED && currentSite() === 'demo';
/** True on the real hosted site, where the demo is one press away. */
export const CAN_OPEN_DEMO = HOSTED && !IS_DEMO;

/** Switch sites. This loads the page again, so nothing of one site is left in the other. */
export function openSite(site: Site, path = '/') {
  remember(site);
  location.assign(path);
}

/** A sample picture as a photo file, so nobody needs a camera or a real photo to try the flows. */
export async function samplePhoto(name: string): Promise<File> {
  const img = new Image();
  img.src = `/demo/${name}.svg`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 600;
  canvas.getContext('2d')!.drawImage(img, 0, 0, 800, 600);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not make the sample photo.'))), 'image/jpeg', 0.88),
  );
  return new File([blob], `${name}.jpg`, { type: 'image/jpeg' });
}
