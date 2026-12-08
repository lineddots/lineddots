// Shared proof-of-work check. Two callers use it: the in-house "I'm not a robot"
// gate on account creation (server/robot.ts) and under-attack mode
// (server/attack-mode.ts). A client grinds a nonce whose
// sha256("<seed>:<nonce>") digest starts with N zero bits; the server only
// verifies, so every scripted attempt costs the same computation a browser
// pays — and a botnet pays it per request.

import { createHash } from 'node:crypto';

// Leading zero bits in a digest (0 … digest.length * 8).
export function zeroBits(digest: Buffer): number {
  let bits = 0;
  for (const byte of digest) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    bits += Math.clz32(byte) - 24;
    break;
  }
  return bits;
}

export function powSatisfied(seed: string, nonce: string, bits: number): boolean {
  if (bits <= 0) return true;
  return zeroBits(createHash('sha256').update(`${seed}:${nonce}`).digest()) >= bits;
}
