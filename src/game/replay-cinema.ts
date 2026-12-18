// ── Cinematic camera for clip export ────────────────────────────────────────
//
// The recorder only knows where the star was and where they looked — not a
// second camera. This derives one: a shot list over the run, where each shot's
// pose is a pure function of match-time. Same replay in, same film out, and
// scrubbing or recording can never drift.
//
// Shots are *cut*, not blended: hard cuts read as editing, which is what a
// 20-second trailer wants. Frags get their own close-up, timed so the kill
// lands mid-shot, with a short slow-motion dip around the impact.
//
// The frame returns a position + a look-at target rather than an orientation,
// so the viewer can pull the camera out of a wall and still aim it at the same
// point (see ReplayViewer.applyCinema).

import { EYE_HEIGHT } from './constants';
import type { ReplayKill, ReplayPose } from './replay-codec';

// Letterbox target: a scope-y 2.39:1 inside the 16:9 canvas.
export const CINEMA_ASPECT = 2.39;

// Shot lengths, in match seconds.
const CUT_MIN = 2.8;
const CUT_MAX = 4.6;
// A frag shot opens before the kill and closes after it.
const FRAG_LEAD = 1.15;
const FRAG_TAIL = 1.3;
// Slow motion: full dip this close to the kill, easing out to 1× by SLOWMO_SEC.
const SLOWMO_SEC = 0.6;
const SLOWMO_LOW = 0.45;

export type CinemaShotKind = 'orbit' | 'chase' | 'dolly' | 'crane' | 'shoulder' | 'frag' | 'flyby';

export type CinemaFrame = {
  pos: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  fov: number;
  // Playback-speed multiplier for this instant (the slow-motion dip).
  speed: number;
  shot: CinemaShotKind;
};

type Actor = Pick<ReplayPose, 'x' | 'y' | 'z' | 'yaw' | 'pitch'>;
type V3 = { x: number; y: number; z: number };
type Shot = {
  start: number;
  end: number;
  kind: CinemaShotKind;
  seed: number;
  victimId?: string;
};

const KINDS: CinemaShotKind[] = ['orbit', 'chase', 'dolly', 'shoulder', 'crane', 'flyby'];

// ── Trailer cut ─────────────────────────────────────────────────────────────
// A trailer is not the run. It is the few moments worth showing, head to tail,
// with no dead air: a short establishing beat, then the star's best frags in
// the order they happened. Same replay in, same trailer out.
export type TrailerSegment = { start: number; end: number };

export type TrailerPlan = {
  segments: TrailerSegment[]; // match-time windows, played back to back
  frags: number; // kills the film actually shows
  matchSec: number; // match-time the windows cover, before the slow motion
};

// The establishing beat at the top of the film.
const TRAILER_OPEN_SEC = 3.4;
// How much of each frag the trailer keeps around the kill itself.
const TRAILER_LEAD = FRAG_LEAD;
const TRAILER_TAIL = 1.05;
const TRAILER_MAX_FRAGS = 6;
const TRAILER_MAX_SEC = 28; // the distribution kit asks for 15–30 s

// Join windows that sit on top of each other: two frags a beat apart are one
// continuous shot, not a cut into the middle of the same shot.
function joinWindows(list: TrailerSegment[]): TrailerSegment[] {
  const out: TrailerSegment[] = [];
  for (const w of list) {
    const last = out[out.length - 1];
    if (last && w.start <= last.end + 0.2) last.end = Math.max(last.end, w.end);
    else out.push({ start: w.start, end: w.end });
  }
  return out;
}

// Pick the trap: the star's frags first (a trailer about the run, not the
// lobby), headshots ahead of plain kills, late kills ahead of early ones.
// They are then put back in chronological order, because a trailer still
// tells the run's story.
export function planTrailer(opts: {
  start: number;
  end: number;
  kills: ReplayKill[];
  localId: string;
}): TrailerPlan {
  const { start, end, localId } = opts;
  const span = Math.max(1, end - start);
  const all = opts.kills.filter((k) => k.t > start + 0.15 && k.t < end - 0.05);
  const mine = all.filter((k) => k.killerId === localId);
  // A run with almost no frags of its own still gets a trailer: use the ones
  // that happened, whoever landed them.
  const pool = mine.length >= 3 ? mine : all;
  const score = (k: ReplayKill) => (k.headshot ? 2 : 1) + (k.t - start) / span;
  const picks = [...pool].sort((a, b) => score(b) - score(a)).slice(0, TRAILER_MAX_FRAGS);
  picks.sort((a, b) => a.t - b.t);

  const frags: TrailerSegment[] = picks.map((k) => ({
    start: Math.max(start, k.t - TRAILER_LEAD),
    end: Math.min(end, k.t + TRAILER_TAIL),
  }));

  // The opening beat runs into the first frag only if there is room for it; the
  // gap keeps it a cut (the same shot would make the title card look pasted on).
  const firstStart = frags.length ? frags[0].start : end;
  const openEnd = Math.min(start + TRAILER_OPEN_SEC, firstStart - 0.8);
  const lead: TrailerSegment[] = openEnd - start >= 1.6 ? [{ start, end: openEnd }] : [];

  let segments = joinWindows([...lead, ...frags]);
  let matchSec = segments.reduce((n, s) => n + (s.end - s.start), 0);
  // Too long is not a trailer: drop the back end until it fits, always keeping
  // at least two windows so the film still has a shape.
  while (matchSec > TRAILER_MAX_SEC && segments.length > 2) {
    const dropped = segments[segments.length - 1];
    matchSec -= dropped.end - dropped.start;
    segments = segments.slice(0, -1);
  }

  const shown = picks.filter((k) => segments.some((s) => k.t >= s.start && k.t <= s.end)).length;
  return { segments, frags: shown, matchSec };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// Smoothstep — every move eases at both ends, so no shot starts or stops on a
// velocity step (that is what makes handheld-ish movement read as amateur).
function smooth(u: number): number {
  return u * u * (3 - 2 * u);
}

// Deterministic 0..1 from an integer. Never Math.random: the cut points must be
// identical every time this replay is rendered.
function hash01(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const forward = (a: Actor): V3 => ({ x: -Math.sin(a.yaw), y: 0, z: -Math.cos(a.yaw) });
const rightOf = (a: Actor): V3 => ({ x: Math.cos(a.yaw), y: 0, z: -Math.sin(a.yaw) });
const chest = (a: Actor): V3 => ({ x: a.x, y: a.y + 1.15, z: a.z });
const eyes = (a: Actor): V3 => ({ x: a.x, y: a.y + EYE_HEIGHT, z: a.z });

export class ReplayCinema {
  private readonly shots: Shot[] = [];
  private readonly kills: { t: number; victimId: string }[];

  constructor(opts: { start: number; end: number; kills: { t: number; victimId: string }[] }) {
    this.kills = opts.kills;
    this.plan(opts.start, opts.end, opts.kills);
  }

  // What the director is showing at `t` (for a HUD label / debugging).
  shotAt(t: number): CinemaShotKind | null {
    const s = this.findShot(t);
    return s ? s.kind : null;
  }

  // Resolve the camera for match-time `t`. `actorPose` is asked only for a frag
  // shot's victim, and may return null when that actor was never recorded.
  frame(t: number, star: Actor, actorPose: (id: string) => Actor | null): CinemaFrame {
    const shot = this.findShot(t);
    const speed = this.speedAt(t);
    if (!shot) {
      const f = forward(star);
      return {
        pos: { x: star.x - f.x * 5, y: star.y + 2.2, z: star.z - f.z * 5 },
        target: chest(star),
        fov: 60,
        speed,
        shot: 'chase',
      };
    }
    const span = Math.max(1e-3, shot.end - shot.start);
    const u = clamp01((t - shot.start) / span);
    const body = this.shotPose(shot, u, star, actorPose);
    return { ...body, speed, shot: shot.kind };
  }

  // ── planning ──────────────────────────────────────────────────────────────

  private plan(start: number, end: number, kills: { t: number; victimId: string }[]): void {
    if (end - start < 0.2) return;
    const frags: { start: number; end: number; victimId: string }[] = [];
    let lastEnd = start;
    for (const k of kills) {
      const s = Math.max(start, k.t - FRAG_LEAD);
      const e = Math.min(end, k.t + FRAG_TAIL);
      // Too short to read, or lands on top of the previous shot: skip it — the
      // kill still happens on screen, it just doesn't get its own setup. (The
      // first frag may start at the clip's own start: there is no shot before it.)
      if (e - s < 1.2) continue;
      if (frags.length > 0 && s < lastEnd + 0.3) continue;
      frags.push({ start: s, end: e, victimId: k.victimId });
      lastEnd = e;
    }

    let seed = 0;
    const shots: Shot[] = [];
    const fill = (a: number, b: number) => {
      if (b - a < 0.05) return;
      if (b - a < CUT_MIN) {
        // A sliver is not a shot: let the one before it run to the cut.
        if (shots.length) {
          shots[shots.length - 1].end = b;
          return;
        }
        shots.push({ start: a, end: b, kind: 'chase', seed: seed++ });
        return;
      }
      let c = a;
      while (c < b - 0.05) {
        const remaining = b - c;
        const want = CUT_MIN + hash01(seed) * (CUT_MAX - CUT_MIN);
        // Don't leave a sliver at the end of the gap — swallow it into this shot.
        const len = remaining - want < CUT_MIN * 0.8 ? remaining : Math.min(remaining, want);
        let kind = KINDS[seed % KINDS.length];
        // Never cut from a move to the same move: alternate the energy.
        const prev = shots[shots.length - 1]?.kind;
        if (prev === kind) kind = KINDS[(seed + 1) % KINDS.length];
        shots.push({ start: c, end: c + len, kind, seed: seed++ });
        c += len;
      }
    };

    let cursor = start;
    for (const f of frags) {
      fill(cursor, f.start);
      shots.push({ start: f.start, end: f.end, kind: 'frag', seed: seed++, victimId: f.victimId });
      cursor = f.end;
    }
    fill(cursor, end);
    this.shots.push(...shots);
  }

  private findShot(t: number): Shot | null {
    const s = this.shots;
    if (s.length === 0) return null;
    let lo = 0;
    let hi = s.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (s[mid].start <= t) lo = mid;
      else hi = mid - 1;
    }
    // The list covers the whole run, so the containing shot is the answer (a
    // seek to the very end lands in the last one and holds its final frame).
    return s[lo];
  }

  // ── playback-speed dip ────────────────────────────────────────────────────
  private speedAt(t: number): number {
    let speed = 1;
    for (const k of this.kills) {
      const d = Math.abs(t - k.t);
      if (d >= SLOWMO_SEC) continue;
      const w = smooth(1 - d / SLOWMO_SEC);
      speed = Math.min(speed, 1 - (1 - SLOWMO_LOW) * w);
    }
    return speed;
  }

  // ── shots ─────────────────────────────────────────────────────────────────

  private shotPose(
    shot: Shot,
    u: number,
    star: Actor,
    actorPose: (id: string) => Actor | null,
  ): { pos: V3; target: V3; fov: number } {
    const f = forward(star);
    const r = rightOf(star);
    switch (shot.kind) {
      // Slow arc behind and around the star, rising a little: the establishing
      // move. Reads the arena around the player.
      case 'orbit': {
        const ang = star.yaw - 0.65 + smooth(u) * 1.35;
        const rad = 6.8 - smooth(u) * 1.0;
        const pos = {
          x: star.x + Math.sin(ang) * rad,
          y: star.y + 2.35 + Math.sin(u * Math.PI) * 0.4,
          z: star.z + Math.cos(ang) * rad,
        };
        const target = chest(star);
        target.x += f.x * 1.6;
        target.z += f.z * 1.6;
        return { pos, target, fov: 56 };
      }
      // Chase: over the shoulder and behind, leading the star's aim so the
      // frame is already looking where the shot will go.
      case 'chase': {
        const back = 4.3 - smooth(u) * 0.7;
        const lat = 0.8 + Math.sin(u * Math.PI) * 0.55;
        return {
          pos: {
            x: star.x - f.x * back + r.x * lat,
            y: star.y + 2.0,
            z: star.z - f.z * back + r.z * lat,
          },
          target: { x: star.x + f.x * 9, y: star.y + 1.35, z: star.z + f.z * 9 },
          fov: 70,
        };
      }
      // Ground-level truck across the star's front: the "hero" shot.
      case 'dolly': {
        const side = -3.4 + smooth(u) * 6.8;
        return {
          pos: {
            x: star.x + r.x * side - f.x * 0.6,
            y: star.y + 0.62,
            z: star.z + r.z * side - f.z * 0.6,
          },
          target: chest(star),
          fov: 62,
        };
      }
      // Crane up and pull back, ending on the arena.
      case 'crane': {
        const k = smooth(u);
        const rad = 4.6 + k * 2.8;
        return {
          pos: {
            x: star.x + Math.sin(star.yaw) * rad,
            y: star.y + 1.1 + k * 5.8,
            z: star.z + Math.cos(star.yaw) * rad,
          },
          target: chest(star),
          fov: 58,
        };
      }
      // Tight over-the-shoulder down the actual aim line: shows the gun, the
      // target and the beam in one frame.
      case 'shoulder': {
        const back = 2.2 - smooth(u) * 0.35;
        const cp = Math.cos(star.pitch);
        const sp = Math.sin(star.pitch);
        const e = eyes(star);
        return {
          pos: {
            x: star.x - f.x * back + r.x * 0.95,
            y: star.y + 1.5,
            z: star.z - f.z * back + r.z * 0.95,
          },
          target: {
            x: e.x - Math.sin(star.yaw) * cp * 16,
            y: e.y + sp * 16,
            z: e.z - Math.cos(star.yaw) * cp * 16,
          },
          fov: 74,
        };
      }
      // Truck laterally in front of the star, panning with them.
      case 'flyby': {
        const side = -8 + smooth(u) * 16;
        return {
          pos: {
            x: star.x + r.x * side + f.x * 7,
            y: star.y + 2.7,
            z: star.z + r.z * side + f.z * 7,
          },
          target: chest(star),
          fov: 64,
        };
      }
      // The frag: side-on, low, between killer and victim, pushing in on the
      // victim as the kill lands.
      case 'frag':
      default: {
        const v = shot.victimId ? actorPose(shot.victimId) : null;
        const target = v ? { x: v.x, y: v.y + 1.05, z: v.z } : chest(star);
        const dx = target.x - star.x;
        const dz = target.z - star.z;
        const len = Math.hypot(dx, dz);
        const k = smooth(u);
        // Point-blank or a stale victim pose: fall back to framing the killer.
        if (len < 0.8) {
          return { pos: { x: star.x + r.x * 3.2, y: star.y + 1.3, z: star.z + r.z * 3.2 }, target: chest(star), fov: 48 };
        }
        const dir = { x: dx / len, z: dz / len };
        const perp = { x: -dir.z, z: dir.x };
        const sgn = shot.seed % 2 === 0 ? 1 : -1;
        const side = 3.5 - k * 0.7;
        const back = 0.9 - k * 0.25;
        const mid = {
          x: (star.x + target.x) / 2,
          y: Math.min(star.y, target.y) + 1.15,
          z: (star.z + target.z) / 2,
        };
        return {
          pos: {
            x: mid.x + perp.x * side * sgn - dir.x * back,
            y: mid.y + 0.25,
            z: mid.z + perp.z * side * sgn - dir.z * back,
          },
          target,
          fov: 46,
        };
      }
    }
  }
}
