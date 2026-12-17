// ── HUD layout settings ───────────────────────────────────────────────────
// Per-element offsets (percent of the HUD root), scale and visibility for the
// movable in-match HUD pieces. Offsets are relative to each piece's built-in
// anchor, so 0/0 and scale 1 is the stock layout. Stored inside Settings
// (`hudLayout`) — no server state, the HUD is purely a client view preference.

export type HudElementId =
  | 'score'
  | 'leaderboard'
  | 'killfeed'
  | 'health'
  | 'weapon'
  | 'fps'
  | 'streak'
  | 'cooldowns'
  | 'voice'
  | 'netstatus'
  | 'captions';

export type HudElementLayout = {
  x: number; // offset from the stock position, % of HUD width
  y: number; // offset from the stock position, % of HUD height
  scale: number; // 0.5..2
  hidden: boolean;
};

export type HudLayout = Record<HudElementId, HudElementLayout>;

export const HUD_ELEMENTS: ReadonlyArray<{
  id: HudElementId;
  label: string;
  // Transform origin for scaling, so each piece grows from its own screen corner.
  origin: string;
}> = [
  { id: 'score', label: 'Score boxes', origin: '50% 0%' },
  { id: 'leaderboard', label: 'Mini leaderboard', origin: '0% 0%' },
  { id: 'killfeed', label: 'Killfeed', origin: '100% 0%' },
  { id: 'health', label: 'Health', origin: '0% 100%' },
  { id: 'weapon', label: 'Weapon and ammo', origin: '100% 100%' },
  { id: 'fps', label: 'FPS counter', origin: '100% 0%' },
  { id: 'streak', label: 'Streak counter', origin: '0% 100%' },
  { id: 'cooldowns', label: 'Ability cooldowns', origin: '100% 100%' },
  { id: 'voice', label: 'Voice panel', origin: '0% 100%' },
  { id: 'netstatus', label: 'Net status', origin: '0% 100%' },
  { id: 'captions', label: 'Captions', origin: '50% 100%' },
];

export const HUD_OFFSET_LIMIT = 50; // percent of the screen, each way
export const HUD_SCALE_MIN = 0.5;
export const HUD_SCALE_MAX = 2;

export const DEFAULT_HUD_LAYOUT: HudLayout = {
  score: { x: 0, y: 0, scale: 1, hidden: false },
  leaderboard: { x: 0, y: 0, scale: 1, hidden: false },
  killfeed: { x: 0, y: 0, scale: 1, hidden: false },
  health: { x: 0, y: 0, scale: 1, hidden: false },
  weapon: { x: 0, y: 0, scale: 1, hidden: false },
  fps: { x: 0, y: 0, scale: 1, hidden: false },
  streak: { x: 0, y: 0, scale: 1, hidden: false },
  cooldowns: { x: 0, y: 0, scale: 1, hidden: false },
  voice: { x: 0, y: 0, scale: 1, hidden: false },
  netstatus: { x: 0, y: 0, scale: 1, hidden: false },
  captions: { x: 0, y: 0, scale: 1, hidden: false },
};

// Fresh copy (DEFAULT_HUD_LAYOUT itself is never mutated).
export function defaultHudLayout(): HudLayout {
  const out = {} as HudLayout;
  for (const el of HUD_ELEMENTS) out[el.id] = { ...DEFAULT_HUD_LAYOUT[el.id] };
  return out;
}

function clampNum(v: unknown, lo: number, hi: number, fb: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fb;
  return Math.round(Math.max(lo, Math.min(hi, n)) * 100) / 100;
}

// Tolerant merge: old saves have no hudLayout, hand-edited saves may carry
// missing/garbage fields or out-of-range values.
export function sanitizeHudLayout(raw: unknown): HudLayout {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out = {} as HudLayout;
  for (const el of HUD_ELEMENTS) {
    const d = DEFAULT_HUD_LAYOUT[el.id];
    const r =
      src[el.id] && typeof src[el.id] === 'object'
        ? (src[el.id] as Record<string, unknown>)
        : {};
    out[el.id] = {
      x: clampNum(r.x, -HUD_OFFSET_LIMIT, HUD_OFFSET_LIMIT, d.x),
      y: clampNum(r.y, -HUD_OFFSET_LIMIT, HUD_OFFSET_LIMIT, d.y),
      scale: clampNum(r.scale, HUD_SCALE_MIN, HUD_SCALE_MAX, d.scale),
      hidden: typeof r.hidden === 'boolean' ? r.hidden : d.hidden,
    };
  }
  return out;
}
