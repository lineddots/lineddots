// Random cosmetic loadouts for bots (engine-free, shared client + server).
// Local bots wear the Loadout directly; server-run bot accounts turn the same
// Loadout into bound items and equip them, so other players see their gear.
// Purely visual — no gameplay effect.

import { UNUSUALS } from './cosmetics';
import { ITEM_DEFS, type ItemDef } from './items/catalog';
import {
  KS_EFFECTS,
  KS_SHEENS,
  UNUSUAL_EFFECTS,
  slotAllows,
  type ItemAttrs,
  type ItemSlot,
  type Loadout,
  type Look,
  type Quality,
} from './items/types';

const defsIn = (slot: ItemSlot): ItemDef[] =>
  ITEM_DEFS.filter((d) => d.slot === slot && !d.default && d.inCases);
const HAT_DEFS = defsIn('hat');
const FACE_DEFS = defsIn('face');
const BACK_DEFS = defsIn('back');
const DYE_DEFS = defsIn('dye');
const FINISH_DEFS = defsIn('finish');
const BEAM_DEFS = defsIn('beam');
const FINISHER_DEFS = defsIn('finisher');
const SPAWN_DEFS = defsIn('spawn');
const EMOTE_DEFS = defsIn('emote');
const NAME_COLOR_DEFS = defsIn('nameColor');

// Only effect kinds the renderers actually have (legacy UnusualKind set).
const RENDERABLE_EFFECTS = UNUSUAL_EFFECTS.filter((e) => UNUSUALS.some((u) => u.kind === e.kind));
const TAUNT_EFFECTS = RENDERABLE_EFFECTS.filter((e) => e.taunt);
const oneOf = <T>(a: readonly T[]): T | undefined => a[Math.floor(Math.random() * a.length)];

// A random cosmetic loadout for any bot: usually a hat, often face/back gear,
// a dye, a finish, plus a mix of beam, finisher, spawn effect, emote and name
// colour. About 5% of hats are Anomalous. Purely visual.
export function randomBotLoadout(): Loadout {
  const out: Loadout = {};
  const hat = Math.random() < 0.85 ? oneOf(HAT_DEFS) : undefined;
  if (hat) {
    out.hat = { d: hat.id };
    if (Math.random() < 0.05) {
      const fx = oneOf(RENDERABLE_EFFECTS);
      if (fx) out.hat.e = fx.id;
    }
  }
  const face = Math.random() < 0.4 ? oneOf(FACE_DEFS) : undefined;
  if (face) out.face = { d: face.id };
  const back = Math.random() < 0.4 ? oneOf(BACK_DEFS) : undefined;
  if (back) out.back = { d: back.id };
  const dye = Math.random() < 0.5 ? oneOf(DYE_DEFS) : undefined;
  if (dye) out.dye = { d: dye.id };
  const finish = Math.random() < 0.6 ? oneOf(FINISH_DEFS) : undefined;
  if (finish) {
    out.finish = { d: finish.id };
    // Some guns are Killstreak (a few Professional) and some Festive.
    if (Math.random() < 0.3) {
      out.finish.s = oneOf(KS_SHEENS)?.id;
      if (Math.random() < 0.4) out.finish.k = oneOf(KS_EFFECTS)?.id;
    }
    if (Math.random() < 0.12) out.finish.f = 1;
  }
  const beam = Math.random() < 0.55 ? oneOf(BEAM_DEFS) : undefined;
  if (beam) out.beam = { d: beam.id };
  const finisher = Math.random() < 0.5 ? oneOf(FINISHER_DEFS) : undefined;
  if (finisher) out.finisher = { d: finisher.id };
  const spawn = Math.random() < 0.4 ? oneOf(SPAWN_DEFS) : undefined;
  if (spawn) out.spawn = { d: spawn.id };
  const emote = oneOf(EMOTE_DEFS);
  if (emote) {
    out.emote = { d: emote.id };
    if (Math.random() < 0.25) {
      const fx = oneOf(TAUNT_EFFECTS);
      if (fx) out.emote.e = fx.id;
    }
  }
  const nameColor = Math.random() < 0.5 ? oneOf(NAME_COLOR_DEFS) : undefined;
  if (nameColor) out.nameColor = { d: nameColor.id };
  return out;
}

// Translate a bot Look into the item attrs + qualities needed to mint the same
// look on a bot account (archetype-less items: only attrs the slot allows).
export function botItemAttrs(slot: ItemSlot, look: Look): { attrs: ItemAttrs; quality: Quality[] } {
  const attrs: ItemAttrs = {};
  const quality: Quality[] = [];
  if (look.e && slotAllows(slot, 'effect')) {
    attrs.effect = look.e;
    quality.push('unusual');
  }
  if (look.s && slotAllows(slot, 'sheen')) {
    attrs.sheen = look.s;
    quality.push('killstreak');
  }
  if (look.k && slotAllows(slot, 'ksEffect')) {
    attrs.ksEffect = look.k;
    quality.push('killstreak', 'professional');
  }
  if (look.f && slotAllows(slot, 'festive')) {
    attrs.festive = true;
    quality.push('festive');
  }
  if (typeof look.p === 'number' && slotAllows(slot, 'seed')) attrs.seed = look.p;
  return { attrs, quality: [...new Set(quality)] };
}
