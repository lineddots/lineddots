// ─────────────────────────────────────────────────────────────────────────
// Characters. Every player picks one in the main menu, and the pick decides
// the ability on the right mouse button:
//
//   Vanguard  Boost Jump — the movement tool the game shipped with (RMB at a
//             surface within 4 m to rocket off it, 0.3 s between boosts).
//   Deadeye   Aimbot    — a 2 s lock-on window that pulls the crosshair onto
//             the nearest visible enemy, on the same 0.3 s turnaround as a
//             boost so you can flick it on shot to shot.
//   Oracle    8 Eyes    — a 6 s window with left / rear / right views drawn
//             across the top of the screen, so nothing can sneak up on you.
//   Full on Hack  Full Hack — the whole cheat menu at once: every enemy glowing
//             through walls, the aimbot lock, and 8 Eyes views, with enough
//             uptime that it can simply stay on.
//
// Abilities run on the local client (they change what you see and where your
// own aim points, nothing the server has to know about), so this file is pure
// data with no three.js and no HUD imports.
// ─────────────────────────────────────────────────────────────────────────

export type CharacterId = 'vanguard' | 'deadeye' | 'oracle' | 'hacker';
export type AbilityId = 'boost' | 'aimbot' | 'eightEyes' | 'wallhack';

export type CharacterDef = {
  id: CharacterId;
  name: string;
  ability: AbilityId;
  abilityName: string;
  short: string; // the HUD / controls-hint label ("Boost", "Aimbot", "8 Eyes")
  rules: string; // what the ability does, one line
  accent: string; // HUD accent for the cooldown pip
  cooldown: number; // seconds between activations
  duration: number; // seconds the window stays open (0 = instant)
};

export const DEFAULT_CHARACTER: CharacterId = 'vanguard';

export const CHARACTERS: Record<CharacterId, CharacterDef> = {
  vanguard: {
    id: 'vanguard',
    name: 'Vanguard',
    ability: 'boost',
    abilityName: 'Boost Jump',
    short: 'Boost',
    rules: 'RMB off a surface within 4 m — a damage-free rocket jump you can chain across the map.',
    accent: '#67e8f9',
    cooldown: 0.3,
    duration: 0,
  },
  deadeye: {
    id: 'deadeye',
    name: 'Deadeye',
    ability: 'aimbot',
    abilityName: 'Aimbot',
    short: 'Aimbot',
    rules: 'RMB locks your aim onto the nearest visible enemy for 2 s. 0.3 s cooldown.',
    accent: '#ff5c8a',
    cooldown: 0.3,
    duration: 2,
  },
  oracle: {
    id: 'oracle',
    name: 'Oracle',
    ability: 'eightEyes',
    abilityName: '8 Eyes',
    short: '8 Eyes',
    rules: 'RMB opens left, rear and right views for 6 s — see everything around you. 18 s cooldown.',
    accent: '#c084fc',
    cooldown: 18,
    duration: 6,
  },
  hacker: {
    id: 'hacker',
    name: 'Full on Hack',
    ability: 'wallhack',
    abilityName: 'Full Hack',
    short: 'Hack',
    rules: 'RMB turns it all on: the aimbot lock, walls lit up and 8 Eyes. 12 s window, 8 s re-arm.',
    accent: '#a3e635',
    cooldown: 8,
    duration: 12,
  },
};

export const CHARACTER_ORDER: readonly CharacterId[] = ['vanguard', 'deadeye', 'oracle', 'hacker'];

// Aimbot tuning: it only pulls onto what is already near the crosshair (so it
// is an aim assist, not a spinbot) and settles in ~0.17 s.
export const AIMBOT_CONE_DEG = 70;
export const AIMBOT_SNAP = 18; // per-second pull rate (1/s)

export function characterById(v: unknown): CharacterId {
  return v === 'deadeye' || v === 'oracle' || v === 'hacker' ? v : DEFAULT_CHARACTER;
}

export function characterDef(id: unknown): CharacterDef {
  return CHARACTERS[characterById(id)];
}

// The HUD's view of the ability. Lives here (not in game/types.ts) so the
// initial HUD state can be built without importing the engine's types.
export type AbilityHud = {
  id: AbilityId;
  name: string;
  short: string;
  accent: string;
  cooldown: number; // seconds left
  cooldownTotal: number; // seconds a full cooldown takes
  active: boolean; // the window is open right now
  ready: boolean; // off cooldown
  useId: number; // bumps per activation (keys the pip's CSS animation)
};

export function idleAbilityHud(id: CharacterId): AbilityHud {
  const c = CHARACTERS[id];
  return {
    id: c.ability,
    name: c.abilityName,
    short: c.short,
    accent: c.accent,
    cooldown: 0,
    cooldownTotal: c.cooldown,
    active: false,
    ready: true,
    useId: 0,
  };
}
