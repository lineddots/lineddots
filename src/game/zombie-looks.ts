// Distinct looks for zombies (solo + online co-op), engine-free.
//
// Every pooled zombie slot gets its own skin/gear so a wave never reads as a
// row of identical green clones. The pick is keyed by the zombie id (server
// `z-0..z-7`, offline `bot-0..bot-7`) so every client draws the same zombie
// the same way and a respawned body keeps its look. Purely visual — no hitbox,
// speed or visibility change (all dyes are already luminance-checked).
import type { Loadout } from './items/types';

export type ZombieLook = {
  name: string;
  dye: string; // dye id from dyes.ts (body colour / pattern)
  hat?: string;
  face?: string;
  back?: string;
};

export const ZOMBIE_LOOKS: readonly ZombieLook[] = [
  { name: 'Rotten', dye: 'dye.lime' },
  { name: 'Hazmat', dye: 'dye.hazard', hat: 'hat.hardhat', face: 'face.gasmask', back: 'back.pack' },
  { name: 'Molten', dye: 'dye.magma', face: 'face.skull' },
  { name: 'Frozen', dye: 'dye.frostbite', hat: 'hat.beanie', face: 'face.goggles', back: 'back.radio' },
  { name: 'Phantom', dye: 'dye.spectre', face: 'face.monocle' },
  { name: 'Toxic', dye: 'dye.toxic', hat: 'hat.cone', face: 'face.bandit', back: 'back.quiver' },
  { name: 'Carnival', dye: 'dye.candy', hat: 'hat.party', face: 'face.moustache' },
  { name: 'Neon', dye: 'dye.neontiger', hat: 'hat.headphones', face: 'face.shades', back: 'back.guitar' },
  { name: 'Aurora', dye: 'dye.aurora', hat: 'hat.beret', face: 'face.cyber', back: 'back.shield' },
  { name: 'Chrome', dye: 'dye.chrome', hat: 'hat.tophat', face: 'face.aviators', back: 'back.katana' },
];

// Stable variant for a zombie id: the trailing slot number when present
// (`z-3` / `bot-3` → variant 3), else a hash of the id.
export function zombieLookFor(id: string): ZombieLook {
  const m = /(\d+)$/.exec(id);
  let n = 0;
  if (m) {
    n = Number(m[1]);
  } else {
    for (let i = 0; i < id.length; i += 1) n = (Math.imul(n, 31) + id.charCodeAt(i)) | 0;
  }
  return ZOMBIE_LOOKS[Math.abs(n) % ZOMBIE_LOOKS.length];
}

// The cosmetic Loadout that wears a variant's dye + gear.
export function zombieLoadout(look: ZombieLook): Loadout {
  const l: Loadout = { dye: { d: look.dye } };
  if (look.hat) l.hat = { d: look.hat };
  if (look.face) l.face = { d: look.face };
  if (look.back) l.back = { d: look.back };
  return l;
}
