// Bomb-defusal bot director — the "spike" AI layer.
//
// The existing BotBrain is a deathmatch brain: it hunts what it sees and
// patrols power positions otherwise. Bomb defusal needs a team plan on top of
// that: attackers escort a carrier to a site, plant, then hold post-plant
// angles; defenders split across the two sites, rotate when the spike goes
// down, and one of them commits to the defuse.
//
// This module is that plan. It never touches the world: every tick it maps
// each bot to a persistent objective point (which BotBrain navigates to and
// holds) and reports plant/defuse completions back to the match. Combat is
// still BotBrain's job — a bot that sees an enemy fights, and its objective
// progress is paused while engaged, exactly like a player releasing the key.
//
// engine-free so it can be exercised headlessly.

import {
  BOMB_DEFUSE_RADIUS,
  BOMB_DEFUSE_TIME,
  BOMB_PLANT_TIME,
  BOMB_TEAM_ATTACK,
  BOMB_TEAM_DEFEND,
  type BombMapData,
  insideSite,
} from './bomb';
import type { Vec3 } from './types';

export type BombAiPhase = 'freeze' | 'live' | 'planted' | 'roundOver';

export type BombCombatant = {
  id: string; // 'player' for the human
  team: number | null;
  pos: Vec3;
  alive: boolean;
  engaged?: boolean; // a bot currently fighting a visible enemy
};

export type BombAiContext = {
  phase: BombAiPhase;
  data: BombMapData;
  carrierId: string | null;
  spikePlanted: boolean;
  plantedSite: number; // -1 when not planted
  spikePos: Vec3;
  combatants: BombCombatant[];
  playerId: string;
};

export type BombPlan = { objective: Vec3; look: Vec3 | null };

export type BombDirectorEvent =
  | { type: 'plant'; botId: string; siteIdx: number }
  | { type: 'defuse'; botId: string };

export type BombDirectorResult = {
  plans: Map<string, BombPlan>;
  events: BombDirectorEvent[];
  targetSite: number;
};

const dist2 = (a: Vec3, b: Vec3) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
const planar = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);

// A small deterministic spread so two bots sharing an anchor don't stack.
function spread(base: Vec3, slot: number, count: number): Vec3 {
  if (count <= 1) return { ...base };
  const ring = 1.4 + (slot % 3) * 0.9;
  const a = (slot / count) * Math.PI * 2;
  return { x: base.x + Math.cos(a) * ring, y: base.y, z: base.z + Math.sin(a) * ring };
}

export class BombDirector {
  // The site the attacking team is working this round. A human carrier may
  // plant wherever they like; the bots stage on this one.
  targetSite = 0;
  private plantT = new Map<string, number>();
  private defuseT = new Map<string, number>();
  private defuserId: string | null = null;
  private defuserSite = -1;

  resetRound(): void {
    this.plantT.clear();
    this.defuseT.clear();
    this.defuserId = null;
    this.defuserSite = -1;
    this.targetSite = Math.random() < 0.5 ? 0 : 1;
  }

  // Called every sim tick. Returns one objective per living bot plus any
  // objective completion this tick. Bots in the freeze/round-over phases get
  // no plan (Game freezes them anyway).
  tick(dt: number, ctx: BombAiContext): BombDirectorResult {
    const { data, phase } = ctx;
    const plans = new Map<string, BombPlan>();
    const events: BombDirectorEvent[] = [];
    const result: BombDirectorResult = { plans, events, targetSite: this.targetSite };
    if (phase === 'freeze' || phase === 'roundOver') return result;

    const bots = ctx.combatants.filter((c) => c.id !== ctx.playerId);
    const attackers = bots.filter((b) => b.team === BOMB_TEAM_ATTACK);
    const defenders = bots.filter((b) => b.team === BOMB_TEAM_DEFEND);
    const aliveAttackers = ctx.combatants.filter((c) => c.team === BOMB_TEAM_ATTACK && c.alive);
    const aliveDefenders = ctx.combatants.filter((c) => c.team === BOMB_TEAM_DEFEND && c.alive);
    const carrierIsBot = !!ctx.carrierId && ctx.carrierId !== ctx.playerId;
    const siteIdx = ctx.spikePlanted && ctx.plantedSite >= 0 ? ctx.plantedSite : this.targetSite;
    const site = data.sites[siteIdx] ?? data.sites[0];

    // ── attackers ───────────────────────────────────────────────────────────
    const dropped = !ctx.spikePlanted && !ctx.carrierId;
    // Nearest attacker to a dropped spike goes to pick it up (the player does
    // this by walking over it; Game handles the actual pickup).
    let retriever: BombCombatant | null = null;
    if (dropped && aliveAttackers.length) {
      retriever = aliveAttackers.reduce((a, b) =>
        dist2(a.pos, ctx.spikePos) <= dist2(b.pos, ctx.spikePos) ? a : b,
      );
    }
    attackers.forEach((bot, i) => {
      if (!bot.alive) return;
      if (ctx.spikePlanted) {
        // Post-plant: hold a spread around the spike, looking at it.
        const anchor = data.attackPostPlant[siteIdx]?.[i] ?? site.center;
        plans.set(bot.id, { objective: spread(anchor, i, attackers.length), look: ctx.spikePos });
        return;
      }
      if (dropped) {
        // The nearest attacker retrieves; the rest cover the drop.
        if (retriever && retriever.id === bot.id) {
          plans.set(bot.id, { objective: ctx.spikePos, look: null });
        } else {
          const anchor = data.attackPostPlant[siteIdx]?.[i] ?? site.center;
          plans.set(bot.id, { objective: spread(anchor, i, attackers.length), look: ctx.spikePos });
        }
        return;
      }
      if (carrierIsBot && ctx.carrierId === bot.id) {
        // Carrier: take the plant spot. Hold still once there; the plant timer
        // only advances when the bot is settled and not fighting.
        plans.set(bot.id, { objective: data.sites[this.targetSite].plantAt, look: null });
        const settled = planar(bot.pos, data.sites[this.targetSite].plantAt) < 2.2;
        if (settled && !bot.engaged) {
          const t = (this.plantT.get(bot.id) ?? 0) + dt;
          this.plantT.set(bot.id, t);
          if (t >= BOMB_PLANT_TIME) {
            this.plantT.set(bot.id, 0);
            events.push({ type: 'plant', botId: bot.id, siteIdx: this.targetSite });
          }
        } else {
          this.plantT.set(bot.id, 0);
        }
        return;
      }
      // Escorts: the last slot lurks mid; the rest take the site's entrances.
      const lurk = i === attackers.length - 1 && attackers.length > 2;
      const anchor = lurk
        ? data.attackStage[i % data.attackStage.length]
        : data.attackPostPlant[this.targetSite]?.[i] ?? site.center;
      plans.set(bot.id, {
        objective: spread(anchor, i, attackers.length),
        look: lurk ? site.center : null,
      });
    });

    // ── defenders ───────────────────────────────────────────────────────────
    // Split by site (alternating), stable within the round because the roster
    // order is stable. On a plant, everyone rotates to the planted site.
    const defSite = (i: number) => (ctx.spikePlanted ? siteIdx : i % data.sites.length);
    const byId = [...defenders].sort((a, b) => (a.id < b.id ? -1 : 1));

    // Pick the defuser: the nearest living defender that is not currently in a
    // fight. If every defender is fighting, nobody commits.
    let defuser: BombCombatant | null = null;
    if (ctx.spikePlanted && aliveDefenders.length) {
      const free = aliveDefenders.filter((d) => !d.engaged);
      if (free.length) {
        defuser = free.reduce((a, b) => (dist2(a.pos, ctx.spikePos) <= dist2(b.pos, ctx.spikePos) ? a : b));
      }
    }
    this.defuserId = defuser?.id ?? null;
    if (ctx.spikePlanted) this.defuserSite = siteIdx;

    byId.forEach((bot, i) => {
      if (!bot.alive) return;
      if (ctx.spikePlanted) {
        if (this.defuserId === bot.id) {
          plans.set(bot.id, { objective: ctx.spikePos, look: null });
          const settled = planar(bot.pos, ctx.spikePos) <= BOMB_DEFUSE_RADIUS + 0.6;
          if (settled && !bot.engaged) {
            const t = (this.defuseT.get(bot.id) ?? 0) + dt;
            this.defuseT.set(bot.id, t);
            if (t >= BOMB_DEFUSE_TIME) {
              this.defuseT.set(bot.id, 0);
              events.push({ type: 'defuse', botId: bot.id });
            }
          } else {
            this.defuseT.set(bot.id, 0);
          }
          return;
        }
        // Support: hold the planted site's angles while the defuser works.
        const hold = data.defendHold[siteIdx] ?? [];
        const anchor = hold[i % Math.max(1, hold.length)] ?? data.sites[siteIdx].center;
        plans.set(bot.id, { objective: spread(anchor, i, byId.length), look: ctx.spikePos });
        return;
      }
      const mySite = defSite(i);
      const hold = data.defendHold[mySite] ?? [];
      const anchor = hold[i % Math.max(1, hold.length)] ?? data.sites[mySite].center;
      plans.set(bot.id, {
        objective: spread(anchor, i, byId.length),
        look: data.sites[mySite].center,
      });
    });

    return result;
  }

  // Human-readable round-start tip for the HUD ("Attackers are hitting A").
  targetSiteName(data: BombMapData): string {
    return data.sites[this.targetSite]?.id ?? 'A';
  }

  // True when a plant/defuse is currently being attempted by a bot (Game uses
  // it for audio feedback, if wanted).
  defusingId(): string | null {
    return this.defuserId;
  }
}

// Does `pos` allow planting on this site? Kept here so the game and the AI
// agree on the rule.
export function canPlantAt(data: BombMapData, siteIdx: number, pos: Vec3): boolean {
  const site = data.sites[siteIdx];
  return !!site && insideSite(site, pos);
}
