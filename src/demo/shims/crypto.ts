import { BrowserBuffer } from './globals';

/** Stand-in for node:crypto in the browser demo: the few synchronous functions local-server/ calls. */
const K = new Uint32Array(64);
const H0 = new Uint32Array(8);
{
  // First 32 bits of the fractional parts of the cube and square roots of the first primes (FIPS 180-4).
  let n = 0;
  for (let p = 2; n < 64; p++) {
    let prime = true;
    for (let d = 2; d * d <= p; d++) if (p % d === 0) prime = false;
    if (!prime) continue;
    if (n < 8) H0[n] = (Math.sqrt(p) % 1) * 2 ** 32;
    K[n++] = (Math.cbrt(p) % 1) * 2 ** 32;
  }
}

const bytesOf = (v: string | Uint8Array) => (typeof v === 'string' ? new TextEncoder().encode(v) : v);

export function sha256(input: Uint8Array): Uint8Array {
  const padded = new Uint8Array(((input.length + 72) >> 6) << 6);
  padded.set(input);
  padded[input.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(input.length / 2 ** 29));
  view.setUint32(padded.length - 4, input.length << 3);
  const h = H0.slice();
  const w = new Uint32Array(64);
  const rot = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let at = 0; at < padded.length; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(at + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15];
      const b = w[i - 2];
      w[i] = w[i - 16] + (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) + w[i - 7] + (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10));
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [hh, g, f, e, d, c, b, a] = [g, f, e, (d + t1) | 0, c, b, a, (t1 + t2) | 0];
    }
    [a, b, c, d, e, f, g, hh].forEach((v, i) => (h[i] += v));
  }
  const out = new Uint8Array(32);
  h.forEach((v, i) => new DataView(out.buffer).setUint32(i * 4, v));
  return out;
}

const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));

function digester(finish: (data: Uint8Array) => Uint8Array) {
  let data: Uint8Array = new Uint8Array();
  const self = {
    update(v: string | Uint8Array) {
      data = join(data, bytesOf(v));
      return self;
    },
    digest(encoding?: 'hex' | 'base64url') {
      const out = BrowserBuffer.from(finish(data));
      return encoding ? out.toString(encoding) : out;
    },
  };
  return self;
}

const randomBytes = (n: number) => BrowserBuffer.from(globalThis.crypto.getRandomValues(new Uint8Array(n)));

export default {
  randomUUID: () => globalThis.crypto.randomUUID(),
  randomBytes,
  randomInt(min: number, max?: number) {
    const [from, to] = max === undefined ? [0, min] : [min, max];
    return from + (globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % (to - from));
  },
  createHash: (_algorithm: 'sha256') => digester(sha256),
  createHmac(_algorithm: 'sha256', secret: string | Uint8Array) {
    const raw = bytesOf(secret);
    const key = new Uint8Array(64);
    key.set(raw.length > 64 ? sha256(raw) : raw);
    return digester((data) => sha256(join(key.map((b) => b ^ 0x5c), sha256(join(key.map((b) => b ^ 0x36), data)))));
  },
  /** Not scrypt. Only the sample people's shared, published password goes through here. */
  scryptSync: (password: string, salt: string, length: number) =>
    BrowserBuffer.from(join(...[1, 2].map((n) => sha256(bytesOf(`${n}:${salt}:${password}`)))).slice(0, length)),
  timingSafeEqual: (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]),
};
