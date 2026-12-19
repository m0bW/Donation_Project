/**
 * The small parts of Node that local-server/ uses, for the browser. Imported before the server so its modules
 * find them. Nothing here guards real accounts: the demo only ever holds sample data, in the visitor's browser.
 */
type Encoding = 'utf8' | 'utf-8' | 'hex' | 'base64' | 'base64url';

const toBinary = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return s;
};

export class BrowserBuffer extends Uint8Array {
  /** Node's Buffer.from(value, encoding); Uint8Array.from has a different second argument. */
  static from(value: string | ArrayLike<number> | Iterable<unknown>, second?: unknown): BrowserBuffer {
    const encoding = (second ?? 'utf8') as Encoding;
    if (typeof value !== 'string') return new BrowserBuffer(Uint8Array.from(value as ArrayLike<number>));
    if (encoding === 'hex') return new BrowserBuffer((value.match(/../g) ?? []).map((h) => parseInt(h, 16)));
    if (encoding === 'base64' || encoding === 'base64url') {
      const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, ''));
      const out = new BrowserBuffer(binary.length);
      for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
      return out;
    }
    return new BrowserBuffer(new TextEncoder().encode(value));
  }

  readUInt32BE(at = 0) {
    return new DataView(this.buffer, this.byteOffset).getUint32(at);
  }

  toString(encoding: Encoding = 'utf8'): string {
    if (encoding === 'hex') return [...this].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (encoding === 'base64') return btoa(toBinary(this));
    if (encoding === 'base64url') return btoa(toBinary(this)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return new TextDecoder().decode(this);
  }
}

const SECRET_KEY = 'capeofcare_demo_secret';

/** Random per browser, so the demo's sign-in survives a reload. */
function demoSecret(): string {
  const fresh = crypto.randomUUID();
  try {
    const saved = localStorage.getItem(SECRET_KEY);
    if (saved) return saved;
    localStorage.setItem(SECRET_KEY, fresh);
  } catch {
    // Storage blocked: the demo still works until the page closes.
  }
  return fresh;
}

export function installNodeGlobals() {
  const g = globalThis as unknown as { Buffer?: unknown; demoSecret?: string };
  g.Buffer ??= BrowserBuffer;
  g.demoSecret ??= demoSecret(); // vite.config.ts points process.env.LOCAL_SESSION_SECRET here
}

if (typeof window !== 'undefined') installNodeGlobals();
