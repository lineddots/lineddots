// Proof of work for the in-house "I'm not a robot" check.
//
// The server asks for a nonce whose SHA-256 has N leading zero bits. WebCrypto's
// digest is one asynchronous promise per call and tops out in the tens of
// thousands of hashes a second, so this is a straight synchronous SHA-256
// (FIPS 180-4) specialised for the short ASCII messages we hash here. It runs in
// slices so the ring animation and the rest of the UI keep painting while it
// grinds.

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const W = new Uint32Array(64);
const BLOCK = new Uint8Array(64);
const PREFIX = new Uint8Array(48);
let prefixLen = 0;
let h0 = 0;
let h1 = 0;
let h2 = 0;
let h3 = 0;
let h4 = 0;
let h5 = 0;
let h6 = 0;
let h7 = 0;

// One 64-byte block holding `${prefix}${nonce}` plus its padding. Every message
// here is far shorter than 56 bytes, so it always fits in a single block.
function fillBlock(nonce: number): number {
  BLOCK.fill(0);
  BLOCK.set(PREFIX.subarray(0, prefixLen), 0);
  let digits = 1;
  for (let n = nonce; n >= 10; n = Math.floor(n / 10)) digits++;
  let n = nonce;
  for (let i = digits - 1; i >= 0; i--) {
    BLOCK[prefixLen + i] = 48 + (n % 10);
    n = Math.floor(n / 10);
  }
  const bytes = prefixLen + digits;
  BLOCK[bytes] = 0x80;
  const bits = bytes * 8;
  BLOCK[62] = (bits >>> 8) & 0xff;
  BLOCK[63] = bits & 0xff;
  return bytes;
}

function compress(): void {
  for (let i = 0; i < 16; i++) {
    const j = i << 2;
    W[i] = ((BLOCK[j] << 24) | (BLOCK[j + 1] << 16) | (BLOCK[j + 2] << 8) | BLOCK[j + 3]) >>> 0;
  }
  for (let i = 16; i < 64; i++) {
    const a = W[i - 15];
    const b = W[i - 2];
    const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
    const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
    W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
  }
  let a = h0;
  let b = h1;
  let c = h2;
  let d = h3;
  let e = h4;
  let f = h5;
  let g = h6;
  let h = h7;
  for (let i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ (~e & g);
    const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const t2 = (S0 + maj) >>> 0;
    h = g;
    g = f;
    f = e;
    e = (d + t1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) >>> 0;
  }
  h0 = (h0 + a) >>> 0;
  h1 = (h1 + b) >>> 0;
  h2 = (h2 + c) >>> 0;
  h3 = (h3 + d) >>> 0;
  h4 = (h4 + e) >>> 0;
  h5 = (h5 + f) >>> 0;
  h6 = (h6 + g) >>> 0;
  h7 = (h7 + h) >>> 0;
}

function resetState(): void {
  h0 = 0x6a09e667;
  h1 = 0xbb67ae85;
  h2 = 0x3c6ef372;
  h3 = 0xa54ff53a;
  h4 = 0x510e527f;
  h5 = 0x9b05688c;
  h6 = 0x1f83d9ab;
  h7 = 0x5be0cd19;
}

const DIGEST = new Uint8Array(32);
function digestInto(out: Uint8Array): void {
  const words = [h0, h1, h2, h3, h4, h5, h6, h7];
  for (let i = 0; i < 8; i++) {
    const w = words[i];
    out[i * 4] = (w >>> 24) & 0xff;
    out[i * 4 + 1] = (w >>> 16) & 0xff;
    out[i * 4 + 2] = (w >>> 8) & 0xff;
    out[i * 4 + 3] = w & 0xff;
  }
}

// SHA-256 of a short ASCII string (under 56 bytes), as a DOM-free hex string.
// Exported for the harness that checks this against node:crypto.
export function sha256HexShort(message: string): string {
  const len = Math.min(message.length, 55);
  BLOCK.fill(0);
  for (let i = 0; i < len; i++) BLOCK[i] = message.charCodeAt(i) & 0xff;
  BLOCK[len] = 0x80;
  const bits = len * 8;
  BLOCK[62] = (bits >>> 8) & 0xff;
  BLOCK[63] = bits & 0xff;
  resetState();
  compress();
  digestInto(DIGEST);
  let out = '';
  for (let i = 0; i < 32; i++) out += DIGEST[i].toString(16).padStart(2, '0');
  return out;
}

export function leadingZeroBits(bytes: Uint8Array): number {
  let bits = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0) {
      bits += 8;
      continue;
    }
    bits += Math.clz32(b) - 24;
    break;
  }
  return bits;
}

// Finds a nonce whose hash meets the server's difficulty. Returns null if the
// caller cancels (modal closed mid-check).
export async function solveChallenge(
  seed: string,
  bits: number,
  opts: { cancelled?: () => boolean; onProgress?: (tried: number) => void } = {},
): Promise<string | null> {
  PREFIX.fill(0);
  prefixLen = 0;
  for (let i = 0; i < seed.length && prefixLen < 46; i++) PREFIX[prefixLen++] = seed.charCodeAt(i) & 0xff;
  PREFIX[prefixLen++] = 58; // ':'
  const target = Math.max(0, Math.min(32, Math.floor(bits)));
  const BATCH = 20_000;
  for (let nonce = 0; nonce < 4_000_000_000; ) {
    const until = nonce + BATCH;
    for (; nonce < until; nonce++) {
      fillBlock(nonce);
      resetState();
      compress();
      digestInto(DIGEST);
      if (leadingZeroBits(DIGEST) >= target) return String(nonce);
    }
    opts.onProgress?.(nonce);
    if (opts.cancelled?.()) return null;
    // Yield so the ring and the rest of the UI keep painting.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return null;
}
