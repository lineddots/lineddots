// Display handles for generated players: four letters + six digits, e.g.
// SKSK199239. Bots and guests both use this so a match never shows the same
// fixed cast or a bare "Guest 1" label.
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';

export function randomHandle(): string {
  let out = '';
  for (let i = 0; i < 4; i++) out += LETTERS[Math.floor(Math.random() * LETTERS.length)];
  for (let i = 0; i < 6; i++) out += DIGITS[Math.floor(Math.random() * DIGITS.length)];
  return out;
}

// Unique within one room/match. The space is huge (26^4 × 10^6), so a short
// retry loop is enough and keeps the name shape consistent.
export function uniqueHandle(used: ReadonlySet<string>): string {
  let handle = randomHandle();
  while (used.has(handle)) handle = randomHandle();
  return handle;
}
