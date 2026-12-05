// ─────────────────────────────────────────────────────────────────────────
// Characters. Every player picks one in the main menu, and the pick decides
// the ability on the right mouse button:
//
//   Vanguard  Boost Jump — the movement tool the game shipped with (RMB at a
//             surface within 4 m to rocket off it, 0.3 s between boosts).
//   Oracle    8 Eyes    — a 6 s window with left / rear / right views drawn
//             across the top of the screen, so nothing can sneak up on you.
//   Trapper   Trip Mine — a mine planted where you aim (up to 3 live, 5 s
//             between placements) that detonates when an enemy walks over it.
//   Phantom   Cloak     — a 6 s window where every other player loses sight of
//             your body. You are still shootable, and the server still
//             resolves your hits: it hides you, it doesn't make you invincible.
//
// Most abilities run on the local client (they change what you see and where
// your own aim points). Two of them involve other players, so the server owns
// them: Cloak hides your body from everyone else (net.ts sendCloak) and a Trip
// Mine is planted, rendered by every client and detonated by the server so it
// can actually take someone's HP. This file stays pure data with no three.js
// and no HUD imports — the server imports the TRAP_* tuning below.
// ─────────────────────────────────────────────────────────────────────────

export type CharacterId = 'vanguard' | 'oracle' | 'trapper' | 'phantom';
export type AbilityId = 'boost' | 'eightEyes' | 'trap' | 'cloak';

export type CharacterDef = {
  id: CharacterId;
  name: string;
  ability: AbilityId;
  abilityName: string;
  short: string; // the HUD / controls-hint label ("Boost", "8 Eyes", "Trap", "Cloak")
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
  trapper: {
    id: 'trapper',
    name: 'Trapper',
    ability: 'trap',
    abilityName: 'Trip Mine',
    short: 'Trap',
    rules: 'RMB plants a mine where you aim — 3 live, 5 s between plants. Walk an enemy over it and it blows.',
    accent: '#fb923c',
    cooldown: 5,
    duration: 0,
  },
  phantom: {
    id: 'phantom',
    name: 'Phantom',
    ability: 'cloak',
    abilityName: 'Cloak',
    short: 'Cloak',
    rules: 'RMB hides your body from every other player for 6 s. You can still be shot. 18 s cooldown.',
    accent: '#a78bfa',
    cooldown: 18,
    duration: 6,
  },
};

// Trap tuning: how far in front of you it lands, its trigger radius, the arm
// delay (you can't set it off mid-placement) and how many can be live at once.
export const TRAP_PLACE_AHEAD = 1.4;
export const TRAP_RADIUS = 1.7;
export const TRAP_ARM_MS = 550;
export const TRAP_MAX_LIVE = 3;

export const CHARACTER_ORDER: readonly CharacterId[] = ['vanguard', 'oracle', 'trapper', 'phantom'];

export function characterById(v: unknown): CharacterId {
  return v === 'oracle' || v === 'trapper' || v === 'phantom' ? v : DEFAULT_CHARACTER;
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
