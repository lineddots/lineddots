// ── Exam practice clips ──────────────────────────────────────────────────────
// The entrance exam is generated, so there is no real match to record. It still
// has to teach the skill the job needs: reading movement, beams and frag pacing.
// This builds a short clip in the case's arena that SHOWS the dossier's claimed
// signal (a speed teleport, an off-body shot origin, a rapid-fire burst, frag
// spam) or a normal run for a clean case.
//
// It is constructed footage, not a player's match: real clips only ever go to
// verified reviewers, and exam takers are not vetted yet. The clip is built from
// the map's own spawn points so the arena and framing are real; every actor is
// synthetic and every event is scripted from the case's own method list.
import { EYE_HEIGHT } from '../src/game/constants';
import { arenaNet } from '../src/game/arena-data';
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

const HZ = 20;
const DURATION_SEC = 20;
const ACTOR_COUNT = 3;
const PEER_NAMES = ['Rook', 'Kilo', 'Nyx', 'Tarn'];

export type ExamReplayInput = {
  mapId: string;
  target: string;
  cheat: boolean;
  methods: string[];
};

type Actor = {
  id: string;
  name: string;
  base: { x: number; y: number; z: number };
  radius: number;
  phase: number;
  speed: number;
};

// The walk each actor follows: a slow circle around its spawn. Facing is the
// tangent, in the game's convention (forward = -sin(yaw), -cos(yaw)).
function poseAt(a: Actor, t: number): ReplayPose {
  const angle = a.phase + t * a.speed;
  const x = a.base.x + Math.cos(angle) * a.radius;
  const z = a.base.z + Math.sin(angle) * a.radius;
  const vx = -Math.sin(angle);
  const vz = Math.cos(angle);
  return { x, y: a.base.y, z, yaw: Math.atan2(-vx, -vz), pitch: 0, visible: true };
}

function eyeOf(pose: ReplayPose): { x: number; y: number; z: number } {
  return { x: pose.x, y: pose.y + EYE_HEIGHT, z: pose.z };
}

// Used only when an arena ships no spawn points: a small ring at the origin, so
// a dossier still gets a clip instead of a dead "no clip" card.
const FALLBACK_SPAWNS = [
  { x: 0, y: 0, z: 0 },
  { x: 6, y: 0, z: 0 },
  { x: -6, y: 0, z: 0 },
  { x: 0, y: 0, z: 6 },
];

// Build the exported replay, or null only when encoding fails.
export function buildExamReplay(input: ExamReplayInput): Uint8Array | null {
  const arena = arenaNet(input.mapId);
  const arenaSpawns = arena.spawns ?? [];
  const spawns = arenaSpawns.length > 0 ? arenaSpawns : FALLBACK_SPAWNS;

  const names = [input.target, ...PEER_NAMES.filter((n) => n !== input.target).slice(0, ACTOR_COUNT - 1)];
  const actors: Actor[] = names.map((name, i) => {
    const s = spawns[i % spawns.length];
    return {
      id: `exam-${i}`,
      name,
      base: { x: s.x, y: s.y, z: s.z },
      radius: 2.4 + i * 0.9,
      phase: (Math.PI * 2 * i) / ACTOR_COUNT,
      speed: 0.42 + i * 0.07,
    };
  });
  const target = actors[0];
  const peers = actors.slice(1);

  const poses = (t: number): Record<string, ReplayPose> => {
    const out: Record<string, ReplayPose> = Object.create(null);
    for (const a of actors) out[a.id] = poseAt(a, t);
    return out;
  };

  const shot = (t: number, origin: { x: number; y: number; z: number }, end: { x: number; y: number; z: number }): ReplayShot => ({
    t,
    killerId: target.id,
    origin,
    end,
  });
  const kill = (t: number, victim: Actor, headshot = false): ReplayKill => ({
    t,
    killerId: target.id,
    killerName: target.name,
    victimId: victim.id,
    victimName: victim.name,
    headshot,
  });

  const shots: ReplayShot[] = [];
  const kills: ReplayKill[] = [];

  if (input.cheat) {
    if (input.methods.includes('shot-origin')) {
      // Three beams that start metres off the body — the trace a wallbang or an
      // origin spoof produces, aimed at a peer.
      for (const t of [7.5, 9.5, 11.5]) {
        const from = eyeOf(poseAt(target, t));
        const at = eyeOf(poseAt(peers[t > 9 ? 1 : 0], t));
        shots.push(shot(t, { x: from.x + 6.2, y: from.y + 0.3, z: from.z + 1.4 }, at));
      }
      kills.push(kill(11.5, peers[0], true));
    }
    if (input.methods.includes('fire-rate')) {
      // A rail burst far faster than the weapon can cycle.
      for (let i = 0; i < 9; i++) {
        const t = 8 + i * 0.16;
        const from = eyeOf(poseAt(target, t));
        const at = eyeOf(poseAt(peers[0], t));
        shots.push(shot(t, from, at));
      }
      kills.push(kill(14.2, peers[0]));
    }
    if (input.methods.includes('frag-rate') || input.methods.includes('chat-rate') || input.methods.includes('msg-flood')) {
      // Frag spam: several kills back to back.
      kills.push(kill(9.2, peers[0]), kill(10.1, peers[1]), kill(11.4, peers[0], true));
    }
    if (input.methods.includes('move-speed')) {
      // (the teleports themselves are applied to the target's poses below)
    }
    // A case can be flagged for something with no visual (chat flooding). Keep
    // the clip watchable rather than empty: one ordinary trade.
    if (kills.length === 0 && shots.length === 0) {
      shots.push(shot(10, eyeOf(poseAt(target, 10)), eyeOf(poseAt(peers[0], 10))));
      kills.push(kill(10, peers[0]));
    }
  } else {
    // Clean: one ordinary beam that misses, one frag by a peer. The target never
    // trips anything, which is the call the reviewer has to make.
    const from = eyeOf(poseAt(target, 7.2));
    shots.push(shot(7.2, from, { x: from.x - 8, y: from.y, z: from.z + 6 }));
    kills.push({
      t: 12.4,
      killerId: peers[0].id,
      killerName: peers[0].name,
      victimId: peers[1].id,
      victimName: peers[1].name,
      headshot: false,
    });
  }

  shots.sort((a, b) => a.t - b.t);
  kills.sort((a, b) => a.t - b.t);

  // A speed hack shows as a jump the body could not have walked: the pose
  // teleports for a moment, then continues from the new spot.
  const teleport = (t: number): { x: number; z: number } => {
    if (!input.cheat || !input.methods.includes('move-speed')) return { x: 0, z: 0 };
    let dx = 0;
    let dz = 0;
    for (const at of [6.4, 12.6]) if (t >= at) {
      dx += 8.5;
      dz += at === 6.4 ? 4.2 : -5.1;
    }
    return { x: dx, z: dz };
  };

  const frames: ReplayFrame[] = [];
  const steps = Math.round(DURATION_SEC * HZ);
  for (let i = 0; i <= steps; i++) {
    const t = i / HZ;
    const framePoses = poses(t);
    const jump = teleport(t);
    if (jump.x !== 0 || jump.z !== 0) {
      const p = framePoses[target.id];
      framePoses[target.id] = { ...p, x: p.x + jump.x, z: p.z + jump.z };
    }
    frames.push({ t, poses: framePoses });
  }

  const profiles: ReplayActorProfile[] = actors.map((a, i) => ({
    id: a.id,
    name: a.name,
    kind: i === 0 ? 'local' : 'remote',
    hat: '',
    unusual: '',
    nameColor: '',
    team: null,
  }));

  const data: ReplayData = {
    version: REPLAY_VERSION,
    hz: HZ,
    mapId: input.mapId,
    durationMs: DURATION_SEC * 1000,
    localId: target.id,
    won: false,
    profiles,
    frames,
    kills,
    shots,
  };
  try {
    return encodeReplay(data);
  } catch (err) {
    console.warn('[verdict] could not build the exam clip:', err instanceof Error ? err.message : String(err));
    return null;
  }
}
