// ── Room replay ──────────────────────────────────────────────────────────────
// A Verdict case is only fair if the reviewer can SEE the moment, not just read
// a detection line. This is the server's own capture of a live match: the poses
// every client is shown, plus every frag and every beam, recorded from the
// authoritative state on the snapshot tick.
//
// Recording server-side is the point. A replay recorded by the player under
// review proves nothing — a modified client can simply not record. The server
// sees what was actually sent and what every other player was shown, and only
// exports it when the anti-cheat opens a case.
//
// The bytes are the same replay-codec format the client records for weekly
// runs, so the existing ReplayViewer plays a Verdict replay unchanged: the
// exported localId is the account under review, so a reviewer rides their eyes.

import {
  encodeReplay,
  REPLAY_VERSION,
  type ReplayActorProfile,
  type ReplayData,
  type ReplayFrame,
  type ReplayKill,
  type ReplayPose,
  type ReplayShot,
} from '../src/game/replay-codec';

// 10 Hz is plenty for a review: the viewer interpolates between frames, and the
// rolling window below keeps a room's cost flat.
export const REPLAY_HZ = 10;
const FRAME_MS = 1000 / REPLAY_HZ;
// How much of the match a case can show. The anti-cheat's evidence window is 10
// minutes, but memory has to stay bounded per room; five minutes covers the run
// up to the trip for the cases that matter.
export const REPLAY_WINDOW_MS = 5 * 60_000;
const WINDOW_SEC = REPLAY_WINDOW_MS / 1000;
const MAX_ACTORS = 16; // the codec's actor ceiling
const MAX_KILLS = 400;
const MAX_SHOTS = 1000;

// What the recorder needs from a player each tick. Kept plain so the game
// module never has to hand over a live ClientRecord.
export type ReplayActorInput = {
  id: string;
  name: string;
  hat: string;
  unusual: string;
  nameColor: string;
  team: number | null;
};

export class RoomReplay {
  private actors = new Map<string, ReplayActorInput>();
  private frames: ReplayFrame[] = [];
  private kills: ReplayKill[] = [];
  private shots: ReplayShot[] = [];
  private origin = 0; // server ms of the first sample; all times are relative
  private lastFrameSec = -1;

  // A map change starts a new recording: the old geometry and the old match are
  // not what the next case is about.
  reset(): void {
    this.actors.clear();
    this.frames.length = 0;
    this.kills.length = 0;
    this.shots.length = 0;
    this.origin = 0;
    this.lastFrameSec = -1;
  }

  private seconds(now: number): number {
    if (this.origin === 0) this.origin = now;
    return (now - this.origin) / 1000;
  }

  // Drop anything that fell out of the rolling window. Called on every sample
  // so the cost is amortised to one array shift per dropped frame.
  private trim(t: number): void {
    const cutoff = t - WINDOW_SEC;
    while (this.frames.length > 0 && this.frames[0].t < cutoff) this.frames.shift();
    while (this.kills.length > 0 && this.kills[0].t < cutoff) this.kills.shift();
    while (this.shots.length > 0 && this.shots[0].t < cutoff) this.shots.shift();
  }

  // Capture one pose frame. `actors` is the room's roster as of now (idempotent:
  // cosmetics and names are refreshed, so a wardrobe change mid-match is seen).
  sample(now: number, actors: ReplayActorInput[], poses: Record<string, ReplayPose>): void {
    const t = this.seconds(now);
    if (this.lastFrameSec >= 0 && (t - this.lastFrameSec) * 1000 < FRAME_MS - 1e-6) return;
    this.lastFrameSec = t;
    for (const a of actors) {
      if (this.actors.size >= MAX_ACTORS && !this.actors.has(a.id)) continue;
      this.actors.set(a.id, { ...a });
    }
    this.frames.push({ t, poses });
    this.trim(t);
  }

  // A frag the server scored (shot, blade or frag blast — scoreKills is the one
  // funnel). The recorder is a rolling window, so this is best-effort colour on
  // top of the poses, never the source of truth.
  kill(
    now: number,
    killerId: string,
    killerName: string,
    victimId: string,
    victimName: string,
    headshot: boolean,
  ): void {
    const t = this.seconds(now);
    this.kills.push({ t, killerId, victimId, headshot, killerName, victimName });
    if (this.kills.length > MAX_KILLS) this.kills.shift();
    this.trim(t);
  }

  // A beam the room was shown. `origin` is the server-accepted eye position and
  // `end` is where the server stopped the ray, so a shot-origin case shows the
  // trace starting off the body instead of trusting the client's claim.
  shot(
    now: number,
    killerId: string,
    origin: { x: number; y: number; z: number },
    end: { x: number; y: number; z: number },
  ): void {
    const t = this.seconds(now);
    this.shots.push({
      t,
      killerId,
      origin: { x: origin.x, y: origin.y, z: origin.z },
      end: { x: end.x, y: end.y, z: end.z },
    });
    if (this.shots.length > MAX_SHOTS) this.shots.shift();
    this.trim(t);
  }

  // Encode the window as replay bytes riding `localId`'s eyes. Returns null when
  // there is nothing worth attaching (no footage, or the player was never seen).
  exportFor(localId: string, mapId: string): Uint8Array | null {
    if (this.frames.length < 2 || !this.actors.has(localId)) return null;
    const t0 = this.frames[0].t;
    const tEnd = this.frames[this.frames.length - 1].t;
    const durationMs = Math.max(1, Math.round((tEnd - t0) * 1000));
    const profiles: ReplayActorProfile[] = [...this.actors.values()].map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.id === localId ? 'local' : 'remote',
      hat: a.hat,
      unusual: a.unusual,
      nameColor: a.nameColor,
      team: a.team,
    }));
    const data: ReplayData = {
      version: REPLAY_VERSION,
      hz: REPLAY_HZ,
      mapId,
      durationMs,
      localId,
      won: false,
      profiles,
      frames: this.frames.map((f) => ({
        t: Math.max(0, Math.round((f.t - t0) * 1000) / 1000),
        poses: f.poses,
      })),
      kills: this.kills.filter((k) => k.t >= t0).map((k) => ({ ...k, t: Math.max(0, k.t - t0) })),
      shots: this.shots.filter((s) => s.t >= t0).map((s) => ({ ...s, t: Math.max(0, s.t - t0) })),
    };
    try {
      return encodeReplay(data);
    } catch (err) {
      console.warn('[replay] encode failed:', err instanceof Error ? err.message : String(err));
      return null;
    }
  }
}
