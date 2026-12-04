// Bot brain for the native client — a port of src/game/bot-brain.ts.
//
// Faithful: the per-difficulty skill table and movement flavour (BOT_MOVE and
// KIND_COST from constants), perception (view cone + line of sight, near sense,
// gunfire hearing with near-miss detection, footstep memory, reaction delay,
// memory expiry, death → spawn read), target choice with stickiness, perceived
// target tracking (trackLag + lead) and the aim model (SmoothDamp, Ornstein-
// Uhlenbeck wobble, flick over/undershoot, feed-forward), trigger discipline
// (fireTol, click delay, patience, cooldown, no shooting into a wall), combat
// movement (strafe rhythm with jukes, range band with hysteresis, wall/ledge
// probing, hop/dodge/dash/boost rolls, tactical reposition onto higher ground
// that still sees the target), the navigation state machine (hunt / spawn watch
// / patrol power positions / local wander, holds and glances, string-pulled
// path following, jump/double-jump/boost traverses with air-jump timing,
// progress watchdog, link banning and repathing) and the physics integration
// (exp-smoothed velocity, air steering, gravity, movePlayer resolution, auto-hop
// over low obstacles).
//
// Simplified: the front-facing "glance at a long sightline" picks fewer
// candidates; the objective/bomb mode hook is omitted (offline deathmatch only);
// bot stats counters and taunts are omitted; memory/tracking use fixed arrays
// instead of maps (at most kMaxBots + 1 entities).
//
// Added guards (not in the web client, both for robustness in a real match):
//   • a rise link (jump/double/boost) may take off from wherever the body is
//     wedged when it cannot reach the link's take-off node — a box face can
//     stop the capsule short of the lattice point, which used to leave a bot
//     pushing into the ledge forever;
//   • if a bot has made no progress for 8 s — e.g. it fell into a pit the graph
//     cannot route out of — it is placed on the nearest core node rather than
//     standing there, so a match can always finish.
#define _USE_MATH_DEFINES
#include "bot.h"

#include "botnav.h"
#include "player.h"
#include "raycast.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

namespace lined {

namespace {

constexpr int kMaxTargets = 16;
constexpr float kChest = kBotHeight * 0.62f;
constexpr float kHead = kBotHeight * 0.90f;
constexpr float kEye = kBotHeight * kBotEyeFrac;
constexpr float kTargetR = kPlayerRadius;
constexpr float kPerceiveDt = 0.05f;
constexpr float kGroundRate = 12.0f;
constexpr float kTraverseAirRate = 9.0f;
constexpr float kRangeMin = 8.0f;
constexpr float kRangeMax = 20.0f;

struct BotMove {
  float decideInterval;
  float jumpChance;
  float dodgeReact;
  float airJumpChance;
  float dashChance;
  float boostChance;
  float boostCooldown;
  float airRate;
};

constexpr BotMove kBotMove[3] = {
    {0.5f, 0.18f, 0.22f, 0.20f, 0.10f, 0.04f, 6.0f, 2.5f},
    {0.38f, 0.30f, 0.42f, 0.40f, 0.22f, 0.08f, 4.0f, 4.0f},
    {0.30f, 0.40f, 0.60f, 0.55f, 0.32f, 0.12f, 3.0f, 6.0f},
};

constexpr float kKindCost[3][kLinkKindCount] = {
    {1.0f, 1.6f, 2.5f, 3.5f, 1.2f},
    {1.0f, 1.2f, 1.5f, 1.8f, 1.0f},
    {1.0f, 1.0f, 1.1f, 1.2f, 1.0f},
};

constexpr BotSkill kSkills[3] = {
    // easy
    {40.0f, 0.9f, 3.0f, 0.55f, 24.0f, 3.0f, 0.20f, 8.0f, 0.30f, 0.0f, 0.034f, 0.28f,
     0.5f, 0.12f, 0.30f, 0.5f, 2.2f, 6.5f, 5.0f, 1.2f, 2.8f, 0.1f},
    // medium
    {58.0f, 1.1f, 5.0f, 0.34f, 42.0f, 6.0f, 0.14f, 12.0f, 0.20f, 0.15f, 0.019f, 0.16f,
     0.22f, 0.06f, 0.16f, 0.9f, 1.7f, 8.0f, 6.5f, 0.6f, 1.6f, 0.5f},
    // hard
    {76.0f, 1.3f, 7.0f, 0.25f, 62.0f, 9.0f, 0.10f, 16.0f, 0.15f, 0.30f, 0.012f, 0.10f,
     0.10f, 0.03f, 0.09f, 1.3f, 1.4f, 9.0f, 7.5f, 0.35f, 1.1f, 0.9f},
};

inline float wrapAngle(float a) {
  while (a > kPi) a -= 2.0f * kPi;
  while (a < -kPi) a += 2.0f * kPi;
  return a;
}

inline float horiz(Vec3 v) { return std::sqrt(v.x * v.x + v.z * v.z); }

struct Rng {
  std::uint32_t s = 0x9e3779b9u;
  void seed(std::uint32_t v) { s = v ? v : 0x9e3779b9u; }
  std::uint32_t nextU() {
    s ^= s << 13;
    s ^= s >> 17;
    s ^= s << 5;
    return s;
  }
  float unit() { return static_cast<float>(nextU() >> 8) / 16777216.0f; }
  float range(float lo, float hi) { return lo + unit() * (hi - lo); }
  float gauss() {
    // Irwin-Hall approximation (sum of 4 uniforms), unit variance.
    return (unit() + unit() + unit() + unit() - 2.0f) * 1.732f;
  }
  float tri(float mag) { return (unit() + unit() - 1.0f) * mag; }
};

struct Memory {
  bool used = false;
  int id = -1;
  Vec3 pos;
  float t = 0.0f;
  bool visible = false;
  float noticeAt = 1e30f;
  bool seen = false;
  bool checked = false;
};

struct Track {
  bool used = false;
  int id = -1;
  Vec3 last;
  Vec3 vel;
  unsigned frame = 0;
};

enum GoalKind { kGoalPatrol = 0, kGoalHunt, kGoalSpawn, kGoalLocal };

struct Goal {
  bool active = false;
  GoalKind kind = kGoalPatrol;
  int node = -1;
  Vec3 look;
  bool hasLook = false;
  float hold = 0.0f;
  int id = -1;
};

struct Traverse {
  bool active = false;
  LinkKind kind = kLinkWalk;
  int to = -1;
  float t = 0.0f;
  bool airJumped = false;
};

struct Ban {
  long long key = 0;
  float expiry = 0.0f;
};

} // namespace

struct BotBrain {
  int id = 0;
  BotDifficulty diff = BotDifficulty::Medium;
  int team = 0;
  const BotSkill* skill = &kSkills[1];
  BotMove mv = kBotMove[1];

  Vec3 pos;
  Vec3 vel;
  bool onGround = false;
  float yaw = 0.0f;
  float pitch = 0.0f;
  float yawVel = 0.0f;
  float pitchVel = 0.0f;
  float sdVel = 0.0f;
  float ffYaw = 0.0f;
  float ffPitch = 0.0f;
  float ffYawRate = 0.0f;
  float ffPitchRate = 0.0f;
  bool ffValid = false;
  int ffId = -1;
  int engagedId = -1;
  bool frozen = false;

  float clock = 0.0f;
  unsigned frame = 0;
  const NavGraph* nav = nullptr;

  int airJumpsLeft = kAirJumps;
  float decideTimer = 0.0f;
  float dashTimer = 0.0f;
  float dashCooldown = 0.0f;
  Vec3 dashDir;
  float boostCooldown = 0.0f;
  float lastBoostAt = -1e9f;
  bool pendingAirJump = false;
  bool brakeAir = false;
  bool wasOnGround = true;

  float perceiveTimer = 0.0f;
  Memory mem[kMaxTargets];
  Track track[kMaxTargets];
  float shotAtTimer = 0.0f;
  float spawnReadAt = -1e9f;
  Vec3 deadAt[kMaxTargets];
  int deadCount = 0;

  int percId = -1;
  int percIdFF = -1;
  Vec3 perc;
  Vec3 percVel;
  float noiseYaw = 0.0f;
  float noisePitch = 0.0f;
  float flickYaw = 0.0f;
  float flickPitch = 0.0f;
  float clickT = -1.0f;
  float offTargetT = 0.0f;
  float shootCooldown = 0.0f;
  bool hasLook = false;
  Vec3 lookPoint;
  float glanceT = 0.0f;

  Goal goal;
  std::vector<int> path;
  int pathIdx = 0;
  int steerIdx = 0;
  float steerT = 0.0f;
  float holdT = 0.0f;
  Traverse trav;
  int travFails = 0;
  Ban bans[32];
  int banCount = 0;
  float progressBest = 1e30f;
  float progressT = 0.0f;
  float stallT = 0.0f; // grounded with no speed while a rise link is pending
  int goalFails = 0;
  Vec3 recentGoals[5];
  int recentCount = 0;

  int strafeSign = 1;
  float jukeT = 0.0f;
  float flipCd = 0.0f;
  int rangeMode = 0;
  float repositionT = 0.0f;
  bool combatPath = false;
  std::vector<int> scratchNear;

  float idleT = 0.0f;
  float idleJumpT = 0.0f;
  Rng rng;
  bool hasBanned = false;
  std::vector<long long> bannedList;

  Vec3 eye() const { return {pos.x, pos.y + kEye, pos.z}; }

  Memory* memFor(int targetId) {
    for (Memory& m : mem) {
      if (m.used && m.id == targetId) return &m;
    }
    return nullptr;
  }
  const Memory* memFor(int targetId) const {
    for (const Memory& m : mem) {
      if (m.used && m.id == targetId) return &m;
    }
    return nullptr;
  }
  Memory* memAlloc(int targetId) {
    for (Memory& m : mem) {
      if (!m.used) {
        m = Memory{};
        m.used = true;
        m.id = targetId;
        return &m;
      }
    }
    return nullptr;
  }
  Track* trackFor(int targetId) {
    for (Track& t : track) {
      if (t.used && t.id == targetId) return &t;
    }
    return nullptr;
  }
  Track* trackAlloc(int targetId) {
    for (Track& t : track) {
      if (!t.used) {
        t = Track{};
        t.used = true;
        t.id = targetId;
        return &t;
      }
    }
    return nullptr;
  }

  void remember(int targetId, Vec3 p, bool seen) {
    Memory* m = memFor(targetId);
    if (!m) {
      m = memAlloc(targetId);
      if (!m) return;
      m->pos = p;
      m->t = clock;
      m->visible = false;
      m->noticeAt = 1e30f;
      m->seen = seen;
      m->checked = false;
      return;
    }
    if (m->visible) return;
    m->pos = p;
    m->t = clock;
    m->seen = seen;
    m->checked = false;
  }

  float smoothDamp(float cur, float target, float vel, float time, float maxSpeed, float dt) {
    const float t = std::fmax(1e-4f, time);
    const float omega = 2.0f / t;
    const float x = omega * dt;
    const float e = 1.0f / (1.0f + x + 0.48f * x * x + 0.235f * x * x * x);
    float change = cur - target;
    const float orig = target;
    const float maxChange = maxSpeed * t;
    change = std::fmax(-maxChange, std::fmin(maxChange, change));
    const float tgt = cur - change;
    const float temp = (vel + omega * change) * dt;
    float v = (vel - omega * temp) * e;
    float out = tgt + (change + temp) * e;
    const bool past = (orig - cur > 0.0f) == (out > orig);
    if (past) {
      out = orig;
      v = dt > 0.0f ? (out - orig) / dt : 0.0f;
    }
    sdVel = v;
    return out;
  }

  Vec3 aimDir() const {
    const float cp = std::cos(pitch);
    return {std::sin(yaw) * cp, std::sin(pitch), std::cos(yaw) * cp};
  }

  bool isFriendly(const BotTarget& e) const { return team > 0 && e.team == team; }

  // ── perception ────────────────────────────────────────────────────────────
  void perceive(float dt, const NavGraph& g, const BotTarget* enemies, int count) {
    const BotSkill& s = *skill;
    perceiveTimer -= dt;
    const bool doLos = perceiveTimer <= 0.0f;
    if (doLos) perceiveTimer = std::fmax(0.0f, perceiveTimer + kPerceiveDt);
    const Vec3 eyeP = eye();
    const float k = 1.0f - std::exp(-12.0f * dt);

    for (int ei = 0; ei < count; ++ei) {
      const BotTarget& e = enemies[ei];
      if (!e.alive) continue;
      if (e.id == id) continue;
      if (isFriendly(e)) continue;

      Track* tr = trackFor(e.id);
      if (!tr) {
        tr = trackAlloc(e.id);
        if (tr) {
          tr->last = e.pos;
          tr->vel = {};
          tr->frame = frame;
        }
      } else {
        const float jump = std::sqrt((e.pos.x - tr->last.x) * (e.pos.x - tr->last.x) +
                                     (e.pos.z - tr->last.z) * (e.pos.z - tr->last.z));
        if (jump > 6.0f) {
          tr->vel = {}; // respawn / teleport, not motion
        } else {
          const float dtSafe = dt > 1e-5f ? dt : 1e-5f;
          tr->vel.x += ((e.pos.x - tr->last.x) / dtSafe - tr->vel.x) * k;
          tr->vel.y += ((e.pos.y - tr->last.y) / dtSafe - tr->vel.y) * k;
          tr->vel.z += ((e.pos.z - tr->last.z) / dtSafe - tr->vel.z) * k;
        }
        tr->last = e.pos;
        tr->frame = frame;
      }

      Memory* m = memFor(e.id);
      if (m && m->visible) {
        m->pos = e.pos;
        m->t = clock;
      }
      if (!doLos) continue;

      const float dx = e.pos.x - pos.x;
      const float dz = e.pos.z - pos.z;
      const float ex = e.pos.x;
      const float ey = e.pos.y;
      const float ez = e.pos.z;
      const float dist = std::sqrt(dx * dx + (ey - pos.y) * (ey - pos.y) + dz * dz);
      bool vis = false;
      bool central = true;
      if (dist <= s.sightRange) {
        const float off = std::fabs(wrapAngle(std::atan2(dx, dz) - yaw));
        central = off <= s.fov * 0.5f;
        const bool inView = off <= s.fov || dist <= s.nearSense || (m && m->visible);
        if (inView) {
          const Vec3 chest = {ex, ey + kChest, ez};
          const Vec3 head = {ex, ey + kHead, ez};
          vis = g.index.segmentClear(eyeP, chest, 0.3f) || g.index.segmentClear(eyeP, head, 0.2f);
        }
      }
      if (vis) {
        Memory* mm = m;
        if (!mm) mm = memAlloc(e.id);
        if (mm) {
          if (!mm->visible) {
            const bool expecting = m != nullptr && clock - m->t < 1.5f;
            float r = s.reaction * rng.range(0.8f, 1.25f);
            if (expecting) r *= 0.65f;
            if (!central) r *= 1.35f;
            mm->noticeAt = clock + r;
          }
          mm->visible = true;
          mm->seen = true;
          mm->checked = false;
          mm->pos = e.pos;
          mm->t = clock;
        }
      } else {
        if (m) m->visible = false;
        // Footsteps: a running enemy close by is heard through walls.
        const float speed = tr ? horiz(tr->vel) : 0.0f;
        if (dist < s.nearSense * 2.0f && speed > 4.0f && std::fabs(tr ? tr->vel.y : 0.0f) < 2.0f) {
          remember(e.id, e.pos, false);
        }
      }
    }

    // Enemies gone from the roster died (or left): forget them and note the
    // death for a spawn read.
    for (Track& t : track) {
      if (!t.used) continue;
      if (t.frame == frame) continue;
      t.used = false;
      for (Memory& m : mem) {
        if (m.used && m.id == t.id) m.used = false;
      }
      spawnReadAt = clock;
      if (deadCount < kMaxTargets) deadAt[deadCount++] = t.last;
      if (engagedId == -1 && goal.active && (goal.kind == kGoalPatrol || goal.kind == kGoalLocal)) {
        goal.active = false;
      }
    }

    // Forget stale memories.
    for (Memory& m : mem) {
      if (m.used && !m.visible && clock - m.t > s.memory) m.used = false;
    }
  }

  const BotTarget* pickTarget(const BotTarget* enemies, int count) const {
    const BotTarget* best = nullptr;
    float bestScore = 1e30f;
    for (int i = 0; i < count; ++i) {
      const BotTarget& e = enemies[i];
      if (!e.alive) continue;
      if (isFriendly(e)) continue;
      const Memory* m = memFor(e.id);
      if (!m || !m->visible || clock < m->noticeAt) continue;
      const float dx = e.pos.x - pos.x;
      const float dz = e.pos.z - pos.z;
      const float dist = std::sqrt(dx * dx + (e.pos.y - pos.y) * (e.pos.y - pos.y) + dz * dz);
      const float off = std::fabs(wrapAngle(std::atan2(dx, dz) - yaw));
      float score = dist + off * 10.0f;
      if (e.id == engagedId) score -= 12.0f;
      if (score < bestScore) {
        bestScore = score;
        best = &e;
      }
    }
    return best;
  }

  void onEngage() {
    clickT = -1.0f;
    offTargetT = 0.0f;
    combatPath = false;
    repositionT = rng.range(1.2f, 3.0f);
    holdT = 0.0f;
  }

  void onDisengage() {
    goal.active = false;
    combatPath = false;
    path.clear();
    pathIdx = 0;
    trav.active = false;
  }

  // ── aim ───────────────────────────────────────────────────────────────────
  void trackPerceived(float dt, const BotTarget& target) {
    const Track* tr = trackFor(target.id);
    const Vec3 v = tr ? tr->vel : Vec3{};
    if (percId != target.id) {
      percId = target.id;
      perc = target.pos;
      percVel = {v.x * 0.5f, 0.0f, v.z * 0.5f};
      const Vec3 eyeP = eye();
      const float dy = wrapAngle(std::atan2(target.pos.x - eyeP.x, target.pos.z - eyeP.z) - yaw);
      const float h = std::sqrt((target.pos.x - eyeP.x) * (target.pos.x - eyeP.x) +
                                (target.pos.z - eyeP.z) * (target.pos.z - eyeP.z));
      const float dp = std::atan2(target.pos.y + kChest - eyeP.y, h) - pitch;
      const float fe = skill->flickErr;
      flickYaw = -dy * fe * rng.range(-0.4f, 1.0f) + rng.tri(0.01f);
      flickPitch = -dp * fe * rng.range(-0.5f, 1.0f) + rng.tri(0.008f);
      return;
    }
    const float k = 1.0f - std::exp(-dt / skill->trackLag);
    perc.x += (target.pos.x - perc.x) * k;
    perc.y += (target.pos.y - perc.y) * k;
    perc.z += (target.pos.z - perc.z) * k;
    percVel.x += (v.x - percVel.x) * k;
    percVel.y += (v.y - percVel.y) * k;
    percVel.z += (v.z - percVel.z) * k;
  }

  Vec3 aimPoint() const {
    const float lead = skill->trackLag * skill->lead;
    return {perc.x + percVel.x * lead,
            perc.y + kChest + std::fmax(-2.0f, std::fmin(2.0f, percVel.y * lead * 0.5f)),
            perc.z + percVel.z * lead};
  }

  void updateAim(float dt, const BotTarget* target) {
    const BotSkill& s = *skill;
    const Vec3 eyeP = eye();
    const float selfSpeed = horiz(vel);
    const float shake =
        1.0f + std::fmin(1.0f, selfSpeed / 9.0f) * 0.35f + (onGround ? 0.0f : 0.5f) + (shotAtTimer > 0.0f ? 0.25f : 0.0f);
    const float theta = 3.0f;
    const float sigma = s.aimNoise * shake * std::sqrt(2.0f * theta);
    const float sq = std::sqrt(std::fmax(dt, 1e-5f));
    noiseYaw += -theta * noiseYaw * dt + sigma * sq * rng.gauss();
    noisePitch += -theta * noisePitch * dt + sigma * 0.7f * sq * rng.gauss();
    const float settle = std::exp((-0.7f / s.aimTime) * dt);
    flickYaw *= settle;
    flickPitch *= settle;

    float wantYaw = yaw;
    float wantPitch = 0.0f;
    float time = s.aimTime;
    float maxSpeed = s.aimSpeed;
    float ffY = 0.0f;
    float ffP = 0.0f;
    const Memory* m = target ? memFor(target->id) : nullptr;
    if (target && clock >= (m ? m->noticeAt : 1e30f)) {
      const Vec3 p = aimPoint();
      const float h = std::sqrt((p.x - eyeP.x) * (p.x - eyeP.x) + (p.z - eyeP.z) * (p.z - eyeP.z));
      const float cleanYaw = std::atan2(p.x - eyeP.x, p.z - eyeP.z);
      const float cleanPitch = std::atan2(p.y - eyeP.y, h);
      if (!ffValid || ffId != target->id) {
        ffYawRate = 0.0f;
        ffPitchRate = 0.0f;
        ffId = target->id;
      } else {
        const float k = 1.0f - std::exp(-20.0f * dt);
        ffYawRate += (wrapAngle(cleanYaw - ffYaw) / dt - ffYawRate) * k;
        ffPitchRate += ((cleanPitch - ffPitch) / dt - ffPitchRate) * k;
      }
      ffValid = true;
      ffYaw = cleanYaw;
      ffPitch = cleanPitch;
      ffY = std::fmax(-4.0f, std::fmin(4.0f, ffYawRate)) * time;
      ffP = std::fmax(-4.0f, std::fmin(4.0f, ffPitchRate)) * time;
      wantYaw = cleanYaw + noiseYaw + flickYaw;
      wantPitch = cleanPitch + noisePitch + flickPitch;
    } else {
      ffValid = false;
      time = std::fmax(0.22f, s.aimTime * 2.0f);
      maxSpeed = s.aimSpeed * 0.6f;
      if (glanceT > 0.0f) glanceT -= dt;
      const bool goalLook = goal.active && goal.hasLook;
      if (hasLook && (glanceT > 0.0f || goalLook || holdT > 0.0f)) {
        const float h = std::sqrt((lookPoint.x - eyeP.x) * (lookPoint.x - eyeP.x) +
                                  (lookPoint.z - eyeP.z) * (lookPoint.z - eyeP.z));
        if (h > 0.5f) {
          wantYaw = std::atan2(lookPoint.x - eyeP.x, lookPoint.z - eyeP.z) + noiseYaw;
          wantPitch = std::atan2(lookPoint.y - eyeP.y, h) * 0.8f;
        }
      } else {
        const Vec3 steer = steerPoint();
        const float sp = horiz(vel);
        if (steer.x != 0.0f || steer.z != 0.0f || steer.y != 0.0f) {
          const float h = std::sqrt((steer.x - eyeP.x) * (steer.x - eyeP.x) +
                                    (steer.z - eyeP.z) * (steer.z - eyeP.z));
          if (h > 1.0f) {
            wantYaw = std::atan2(steer.x - eyeP.x, steer.z - eyeP.z);
            wantPitch = std::fmax(-0.35f, std::fmin(0.35f, std::atan2(steer.y + kEye - eyeP.y, std::fmax(h, 6.0f)))) * 0.6f;
          }
        } else if (sp > 1.5f) {
          wantYaw = std::atan2(vel.x, vel.z);
        }
      }
    }
    const float targetYaw = yaw + wrapAngle(wantYaw + ffY - yaw);
    yaw = smoothDamp(yaw, targetYaw, yawVel, time, maxSpeed, dt);
    yawVel = sdVel;
    yaw = wrapAngle(yaw);
    wantPitch = std::fmax(-1.3f, std::fmin(1.3f, wantPitch + ffP));
    pitch = smoothDamp(pitch, wantPitch, pitchVel, time, maxSpeed, dt);
    pitchVel = sdVel;
  }

  bool maybeFire(float dt, const NavGraph& g, const BotTarget& target, Vec3* outDir) {
    const Memory* m = memFor(target.id);
    if (!m || clock < m->noticeAt) return false;
    if (shootCooldown > 0.0f) {
      clickT = -1.0f;
      offTargetT = 0.0f;
      return false;
    }
    const BotSkill& s = *skill;
    const Vec3 eyeP = eye();
    const Vec3 dir = aimDir();
    bool fire = false;
    if (clickT >= 0.0f) {
      clickT -= dt;
      if (clickT <= 0.0f) fire = true;
    } else {
      const float tol = s.fireTol;
      const Vec3 c = perc;
      Box box;
      box.minX = c.x - kTargetR - tol;
      box.minY = c.y - tol * 0.5f;
      box.minZ = c.z - kTargetR - tol;
      box.maxX = c.x + kTargetR + tol;
      box.maxY = c.y + kBotHeight + tol * 0.5f;
      box.maxZ = c.z + kTargetR + tol;
      box.tag = 0;
      RayHit hit;
      const bool onTarget = rayBox(eyeP, dir, box, 1e9f, hit, true);
      if (onTarget) {
        clickT = rng.range(s.clickDelayMin, s.clickDelayMax);
      } else {
        offTargetT += dt;
        if (offTargetT > s.patience) {
          const Vec3 p = aimPoint();
          const float d = std::sqrt((p.x - eyeP.x) * (p.x - eyeP.x) + (p.y - eyeP.y) * (p.y - eyeP.y) +
                                    (p.z - eyeP.z) * (p.z - eyeP.z));
          const float dd = d > 1e-5f ? d : 1e-5f;
          float cosErr = ((p.x - eyeP.x) * dir.x + (p.y - eyeP.y) * dir.y + (p.z - eyeP.z) * dir.z) / dd;
          cosErr = std::fmax(-1.0f, std::fmin(1.0f, cosErr));
          const float err = std::acos(cosErr);
          if (err < std::atan((kTargetR + tol) / dd) * 3.0f + 0.01f) fire = true;
        }
      }
    }
    if (!fire) return false;
    // Don't waste the shot into a wall that sprang up between us.
    const Vec3 ahead = {eyeP.x + dir.x * 2.0f, eyeP.y + dir.y * 2.0f, eyeP.z + dir.z * 2.0f};
    if (!g.index.segmentClear(eyeP, ahead, 0.0f)) {
      clickT = -1.0f;
      return false;
    }
    clickT = -1.0f;
    offTargetT = 0.0f;
    shootCooldown = s.fireCooldown * rng.range(0.92f, 1.12f);
    if (outDir) *outDir = dir;
    return true;
  }

  // ── combat movement ───────────────────────────────────────────────────────
  void combatWish(float dt, const NavGraph& g, const BotTarget& target, float& outX, float& outZ) {
    const BotSkill& s = *skill;
    const float toX = target.pos.x - pos.x;
    const float toZ = target.pos.z - pos.z;
    const float dist = std::fmax(1e-3f, std::sqrt(toX * toX + toZ * toZ));
    const float rx = toX / dist;
    const float rz = toZ / dist;

    repositionT -= dt;
    if (combatPath) {
      if (pathIdx >= static_cast<int>(path.size())) {
        combatPath = false;
      } else {
        followPath(dt, g, s.strafeSpeed + 1.0f, outX, outZ);
        if (combatPath) return;
      }
    } else if (repositionT <= 0.0f && onGround) {
      repositionT = rng.range(2.5f, 4.5f);
      if (rng.unit() < s.tactics * 0.6f && planReposition(g, target)) {
        followPath(dt, g, s.strafeSpeed + 1.0f, outX, outZ);
        return;
      }
    }

    // Range band with hysteresis.
    if (rangeMode == 0) {
      if (dist > kRangeMax + 3.0f) rangeMode = 1;
      else if (dist < kRangeMin - 1.5f) rangeMode = -1;
    } else if (rangeMode == 1 && dist < kRangeMax - 1.0f) {
      rangeMode = 0;
    } else if (rangeMode == -1 && dist > kRangeMin + 1.5f) {
      rangeMode = 0;
    }

    jukeT -= dt;
    if (jukeT <= 0.0f) {
      strafeSign = -strafeSign;
      jukeT = rng.range(s.jukeMin, s.jukeMax);
    }

    auto dirFor = [&](int sign, float& x, float& z) {
      x = -rz * static_cast<float>(sign) * 0.85f + rx * static_cast<float>(rangeMode) * 0.75f;
      z = rx * static_cast<float>(sign) * 0.85f + rz * static_cast<float>(rangeMode) * 0.75f;
      const float l = std::sqrt(x * x + z * z);
      if (l > 1e-6f) {
        x /= l;
        z /= l;
      }
    };
    float dx = 0.0f;
    float dz = 0.0f;
    dirFor(strafeSign, dx, dz);
    if (!moveSafe(g, dx, dz)) {
      float fx = 0.0f;
      float fz = 0.0f;
      dirFor(-strafeSign, fx, fz);
      if (flipCd <= 0.0f && moveSafe(g, fx, fz)) {
        strafeSign = -strafeSign;
        jukeT = rng.range(s.jukeMin, s.jukeMax);
        flipCd = 0.4f;
        dx = fx;
        dz = fz;
      } else if (rangeMode != 0 && moveSafe(g, rx * static_cast<float>(rangeMode), rz * static_cast<float>(rangeMode))) {
        dx = rx * static_cast<float>(rangeMode);
        dz = rz * static_cast<float>(rangeMode);
      } else {
        dx = 0.0f;
        dz = 0.0f;
      }
    }
    decideCombatMove(g, dist, rx, rz, dx, dz);
    outX = dx * s.strafeSpeed;
    outZ = dz * s.strafeSpeed;
  }

  bool planReposition(const NavGraph& g, const BotTarget& target) {
    const int here = g.nearestNode(pos, 4.0f);
    if (here < 0) return false;
    const float heightNow = pos.y - target.pos.y;
    g.nodesNear(pos.x, pos.z, 12.0f, scratchNear);
    if (scratchNear.empty()) return false;
    int best = -1;
    float bestScore = std::fmax(0.0f, heightNow) * 1.2f + 1.5f;
    const Vec3 tc = {target.pos.x, target.pos.y + kChest, target.pos.z};
    const int tries = std::min<int>(14, static_cast<int>(scratchNear.size()));
    for (int k = 0; k < tries; ++k) {
      const int pick = scratchNear[static_cast<size_t>(rng.unit() * static_cast<float>(scratchNear.size())) %
                                   scratchNear.size()];
      const NavNode& n = g.nodes[static_cast<size_t>(pick)];
      if (!n.core) continue;
      const float dy = n.y - target.pos.y;
      const float r = std::sqrt((n.x - target.pos.x) * (n.x - target.pos.x) + (n.z - target.pos.z) * (n.z - target.pos.z));
      if (r < kRangeMin || r > kRangeMax + 10.0f) continue;
      const float score = std::fmax(0.0f, std::fmin(6.0f, dy)) * 1.2f + n.vis * 1.5f - std::fabs(r - 15.0f) * 0.05f;
      if (score <= bestScore) continue;
      const Vec3 from = {n.x, n.y + kEye, n.z};
      if (!g.index.segmentClear(from, tc, 0.3f)) continue;
      best = pick;
      bestScore = score;
    }
    if (best < 0) return false;
    std::vector<int> p;
    if (!g.findPath(here, best, kKindCost[static_cast<int>(diff)], bannedList, p, 600)) return false;
    if (p.size() < 2) return false;
    setPath(p);
    combatPath = true;
    return true;
  }

  bool moveSafe(const NavGraph& g, float dx, float dz) {
    if (!onGround) return true;
    if (dx == 0.0f && dz == 0.0f) return true;
    const float px = pos.x + dx * 1.3f;
    const float pz = pos.z + dz * 1.3f;
    if (!g.index.capsuleFree(px, pos.y + 0.05f, pz, kBotRadius * 0.9f, kBotHeight - 0.1f)) return false;
    const float ground = g.index.groundBelow(px, pz, pos.y + 0.05f, kBotRadius * 0.4f);
    return pos.y - ground < 1.2f;
  }

  void decideCombatMove(const NavGraph& g, float dist, float rx, float rz, float mx, float mz) {
    const bool threatened = (dist > kRangeMin && dist < kRangeMax * 1.4f) || shotAtTimer > 0.0f;
    if (!onGround) {
      if (decideTimer <= 0.0f && vel.y < kJumpSpeed * 0.45f && airJumpsLeft > 0 && rng.unit() < mv.airJumpChance) {
        decideTimer = mv.decideInterval * rng.range(0.7f, 1.3f);
        doAirJump(mx, mz);
      }
      return;
    }
    if (decideTimer > 0.0f) return;
    decideTimer = mv.decideInterval * rng.range(0.7f, 1.3f);
    const bool moving = mx != 0.0f || mz != 0.0f;
    const float dodge = shotAtTimer > 0.0f ? mv.dodgeReact : mv.dodgeReact * 0.5f;
    if (threatened && moving && rng.unit() < dodge) {
      doJump();
      return;
    }
    if (dashCooldown <= 0.0f && dashTimer <= 0.0f && rng.unit() < mv.dashChance) {
      const bool far = dist > kRangeMax;
      const float ddx = far ? rx : mx;
      const float ddz = far ? rz : mz;
      if ((ddx != 0.0f || ddz != 0.0f) && dashSafe(g, ddx, ddz)) {
        doDash(ddx, ddz);
        return;
      }
    }
    if (boostCooldown <= 0.0f && rng.unit() < mv.boostChance) {
      const bool away = dist < kRangeMin;
      const float bx = moving ? mx : (away ? -rx : rx);
      const float bz = moving ? mz : (away ? -rz : rz);
      if (g.index.capsuleFree(pos.x, pos.y + 0.05f, pos.z, kBotRadius, kBotHeight + 6.0f)) {
        doBoost(bx, bz);
        return;
      }
    }
    if (moving && rng.unit() < mv.jumpChance) doJump();
  }

  bool dashSafe(const NavGraph& g, float dx, float dz) {
    const float l = std::fmax(1e-4f, std::sqrt(dx * dx + dz * dz));
    const float reach = kDashSpeed * kDashDuration + 0.6f;
    const float fracs[2] = {0.5f, 1.0f};
    for (float f : fracs) {
      const float px = pos.x + (dx / l) * reach * f;
      const float pz = pos.z + (dz / l) * reach * f;
      if (!g.index.capsuleFree(px, pos.y + 0.05f, pz, kBotRadius * 0.9f, kBotHeight - 0.1f)) return false;
      if (pos.y - g.index.groundBelow(px, pz, pos.y + 0.05f, kBotRadius * 0.4f) > 1.2f) return false;
    }
    return true;
  }

  // ── navigation ────────────────────────────────────────────────────────────
  void navigate(float dt, const NavGraph& g, float& outX, float& outZ) {
    outX = 0.0f;
    outZ = 0.0f;
    if (holdT > 0.0f) {
      holdT -= dt;
      glanceT -= dt;
      if (glanceT <= 0.0f) pickGlance(g);
      if (holdT > 0.0f) return;
      goal.active = false;
    }
    if (!goal.active || pathIdx >= static_cast<int>(path.size())) {
      if (goal.active) arrive(g);
      if (holdT > 0.0f) return;
      chooseGoal(g);
      if (!goal.active) return;
    }
    Goal& gl = goal;
    if (gl.kind == kGoalHunt && gl.id >= 0) {
      const Memory* m = memFor(gl.id);
      if (!m) {
        goal.active = false;
        return;
      }
      const NavNode& gn = g.nodes[static_cast<size_t>(gl.node)];
      if (std::sqrt((m->pos.x - gn.x) * (m->pos.x - gn.x) + (m->pos.z - gn.z) * (m->pos.z - gn.z)) > 6.0f &&
          onGround) {
        goal.active = false;
        return;
      }
      if (skill->tactics >= 0.35f) {
        gl.look = {m->pos.x, m->pos.y + kChest, m->pos.z};
        gl.hasLook = true;
      }
    }
    // Pre-aim: look at where trouble is expected once it is roughly ahead.
    if (gl.hasLook && skill->tactics >= 0.35f) {
      const float dx = gl.look.x - pos.x;
      const float dz = gl.look.z - pos.z;
      const float d = std::sqrt(dx * dx + dz * dz);
      const float mvYaw = horiz(vel) > 1.0f ? std::atan2(vel.x, vel.z) : yaw;
      const bool ahead = std::fabs(wrapAngle(std::atan2(dx, dz) - mvYaw)) < 1.6f;
      if (ahead && d < 45.0f) {
        lookPoint = gl.look;
        hasLook = true;
      } else if (glanceT <= 0.0f) {
        hasLook = false;
      }
    } else if (glanceT <= 0.0f) {
      hasLook = false;
    }
    const float speed = (gl.kind == kGoalPatrol || gl.kind == kGoalLocal) ? skill->moveSpeed * 0.9f : skill->moveSpeed;
    followPath(dt, g, speed, outX, outZ);
  }

  void chooseGoal(const NavGraph& g) {
    const BotSkill& s = *skill;
    const int here = g.nearestNode(pos, 5.0f);
    if (here < 0) {
      const int near = g.nearestNode(pos, 14.0f);
      if (near >= 0) {
        Goal gl;
        gl.active = true;
        gl.kind = kGoalLocal;
        gl.node = near;
        gl.hold = 0.0f;
        std::vector<int> p = {near};
        setGoal(gl, p);
      }
      return;
    }

    // 1) Hunt the freshest unchecked memory.
    const Memory* best = nullptr;
    for (const Memory& m : mem) {
      if (!m.used || m.visible || m.checked) continue;
      if (!best || m.t > best->t) best = &m;
    }
    if (best) {
      const int node = g.nearestNode(best->pos, 6.0f, true);
      if (node >= 0) {
        Goal gl;
        gl.active = true;
        gl.kind = kGoalHunt;
        gl.node = node;
        gl.look = {best->pos.x, best->pos.y + kChest, best->pos.z};
        gl.hasLook = true;
        gl.hold = rng.range(0.4f, 1.2f);
        gl.id = best->id;
        if (planTo(g, here, node, gl)) return;
      }
      for (Memory& m : mem) {
        if (m.used && best && m.id == best->id) m.checked = true;
      }
    }

    // 2) Spawn read: an enemy just died — cover where they will reappear.
    if (clock - spawnReadAt < 5.0f && rng.unit() < s.tactics * 0.75f) {
      spawnReadAt = -1e9f;
      if (planSpawnWatch(g, here)) return;
    }

    // 3) Patrol: power positions for thinkers, anywhere for the rest.
    for (int tries = 0; tries < 3; ++tries) {
      const int node = pickPatrol(g);
      if (node < 0) break;
      const NavNode& n = g.nodes[static_cast<size_t>(node)];
      Goal gl;
      gl.active = true;
      gl.kind = kGoalPatrol;
      gl.node = node;
      gl.hold = rng.range(0.2f, 0.7f) + s.tactics * n.vis * rng.range(0.8f, 2.4f);
      if (planTo(g, here, node, gl)) return;
    }

    // Nothing plannable: a short local wander.
    g.nodesNear(pos.x, pos.z, 10.0f, scratchNear);
    int pick = -1;
    if (!scratchNear.empty()) {
      for (int k = 0; k < 8; ++k) {
        const int cand = scratchNear[static_cast<size_t>(rng.unit() * static_cast<float>(scratchNear.size())) %
                                     scratchNear.size()];
        if (g.nodes[static_cast<size_t>(cand)].core) {
          pick = cand;
          break;
        }
      }
    }
    if (pick >= 0) {
      Goal gl;
      gl.active = true;
      gl.kind = kGoalLocal;
      gl.node = pick;
      gl.hold = 0.3f;
      planTo(g, here, pick, gl);
    }
  }

  bool planTo(const NavGraph& g, int from, int to, const Goal& gl) {
    std::vector<int> p;
    if (!g.findPath(from, to, kKindCost[static_cast<int>(diff)], bannedList, p)) {
      ++goalFails;
      return false;
    }
    goalFails = 0;
    setGoal(gl, p);
    return true;
  }

  void setGoal(const Goal& gl, const std::vector<int>& p) {
    goal = gl;
    setPath(p);
    if (gl.kind == kGoalPatrol || gl.kind == kGoalSpawn) {
      if (nav && gl.node >= 0 && gl.node < static_cast<int>(nav->nodes.size())) {
        const NavNode& n = nav->nodes[static_cast<size_t>(gl.node)];
        if (recentCount < 5) {
          recentGoals[recentCount++] = {n.x, n.y, n.z};
        } else {
          for (int i = 1; i < 5; ++i) recentGoals[i - 1] = recentGoals[i];
          recentGoals[4] = {n.x, n.y, n.z};
        }
      }
    }
  }

  void setPath(const std::vector<int>& p) {
    path = p;
    pathIdx = 0;
    if (nav && path.size() > 1) {
      const NavNode& n0 = nav->nodes[static_cast<size_t>(path[0])];
      if (std::sqrt((n0.x - pos.x) * (n0.x - pos.x) + (n0.z - pos.z) * (n0.z - pos.z)) < 1.6f &&
          std::fabs(n0.y - pos.y) < 0.5f) {
        pathIdx = 1;
      }
    }
    steerIdx = pathIdx;
    steerT = 0.0f;
    trav.active = false;
    travFails = 0;
    progressBest = 1e30f;
    progressT = 0.0f;
    stallT = 0.0f;
  }

  void arrive(const NavGraph& g) {
    const Goal gl = goal;
    goal.active = false;
    path.clear();
    if (gl.kind == kGoalHunt && gl.id >= 0) {
      Memory* m = memFor(gl.id);
      if (m) m->checked = true;
    }
    holdT = gl.hold;
    if (gl.kind == kGoalSpawn && gl.hasLook) {
      lookPoint = gl.look;
      hasLook = true;
      glanceT = gl.hold;
    } else if (gl.hold > 0.3f) {
      pickGlance(g);
    }
  }

  void pickGlance(const NavGraph& g) {
    const Vec3 eyeP = eye();
    if (!g.power.empty()) {
      const int pool = std::min<int>(200, static_cast<int>(g.power.size()));
      for (int k = 0; k < 8; ++k) {
        const int id = g.power[static_cast<size_t>(rng.unit() * static_cast<float>(pool)) % static_cast<size_t>(pool)];
        const NavNode& n = g.nodes[static_cast<size_t>(id)];
        const float d = std::sqrt((n.x - eyeP.x) * (n.x - eyeP.x) + (n.z - eyeP.z) * (n.z - eyeP.z));
        if (d < 8.0f || d > 55.0f) continue;
        const Vec3 p = {n.x, n.y + kChest, n.z};
        if (!g.index.segmentClear(eyeP, p, 0.3f)) continue;
        lookPoint = p;
        hasLook = true;
        glanceT = rng.range(0.7f, 1.8f);
        return;
      }
    }
    const float a = yaw + rng.range(-2.0f, 2.0f);
    lookPoint = {eyeP.x + std::sin(a) * 10.0f, eyeP.y, eyeP.z + std::cos(a) * 10.0f};
    hasLook = true;
    glanceT = rng.range(0.6f, 1.4f);
  }

  int pickPatrol(const NavGraph& g) {
    const BotSkill& s = *skill;
    if (g.core.empty()) return -1;
    const bool powerPool = s.tactics > 0.3f && rng.unit() < s.tactics && !g.power.empty();
    const int poolSize = powerPool
                             ? std::min<int>(static_cast<int>(g.power.size()),
                                             std::max(40, static_cast<int>(static_cast<float>(g.power.size()) * 0.15f)))
                             : static_cast<int>(g.core.size());
    const std::vector<int>& pool = powerPool ? g.power : g.core;
    int best = -1;
    float bestScore = -1e30f;
    for (int k = 0; k < 14; ++k) {
      const int id = pool[static_cast<size_t>(rng.unit() * static_cast<float>(poolSize)) % static_cast<size_t>(poolSize)];
      const NavNode& n = g.nodes[static_cast<size_t>(id)];
      const float d = std::sqrt((n.x - pos.x) * (n.x - pos.x) + (n.z - pos.z) * (n.z - pos.z));
      float score = rng.unit() * 1.5f +
                    s.tactics * (n.vis * 2.5f + std::fmin(1.0f, (n.y - g.index.floorY) / 8.0f));
      if (d < 10.0f) score -= 2.5f;
      if (d > 55.0f) score -= (d - 55.0f) * 0.06f;
      for (int i = 0; i < recentCount; ++i) {
        if (std::sqrt((recentGoals[i].x - n.x) * (recentGoals[i].x - n.x) +
                      (recentGoals[i].z - n.z) * (recentGoals[i].z - n.z)) < 12.0f) {
          score -= 1.5f;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        best = id;
      }
    }
    return best;
  }

  bool planSpawnWatch(const NavGraph& g, int here) {
    Vec3 avoid[kMaxTargets * 2];
    int avoidCount = 0;
    avoid[avoidCount++] = pos;
    if (skill->tactics >= 0.8f) {
      for (const Track& t : track) {
        if (t.used && avoidCount < kMaxTargets * 2) avoid[avoidCount++] = t.last;
      }
    } else {
      for (const Memory& m : mem) {
        if (m.used && avoidCount < kMaxTargets * 2) avoid[avoidCount++] = m.pos;
      }
    }
    for (int i = 0; i < deadCount && avoidCount < kMaxTargets * 2; ++i) avoid[avoidCount++] = deadAt[i];
    deadCount = 0;

    std::vector<Vec3> ranked;
    rankSpawns(*g.arena, avoid, avoidCount, ranked);
    if (ranked.empty()) return false;
    if (ranked.size() > 3) ranked.resize(3);
    std::sort(ranked.begin(), ranked.end(), [&](Vec3 a, Vec3 b) {
      const float da = std::sqrt((a.x - pos.x) * (a.x - pos.x) + (a.z - pos.z) * (a.z - pos.z));
      const float db = std::sqrt((b.x - pos.x) * (b.x - pos.x) + (b.z - pos.z) * (b.z - pos.z));
      return da < db;
    });
    const Vec3 sp = ranked[0];
    const Vec3 sc = {sp.x, sp.y + kChest, sp.z};
    g.nodesNear(sp.x, sp.z, 24.0f, scratchNear);
    int best = -1;
    float bestScore = -1e30f;
    if (!scratchNear.empty()) {
      for (int k = 0; k < 40; ++k) {
        const int id = scratchNear[static_cast<size_t>(rng.unit() * static_cast<float>(scratchNear.size())) %
                                   scratchNear.size()];
        const NavNode& n = g.nodes[static_cast<size_t>(id)];
        if (!n.core) continue;
        const float r = std::sqrt((n.x - sp.x) * (n.x - sp.x) + (n.z - sp.z) * (n.z - sp.z));
        if (r < 9.0f) continue;
        const float score = n.vis * 1.5f + std::fmin(4.0f, std::fmax(0.0f, n.y - sp.y)) * 0.3f -
                            std::fabs(r - 15.0f) * 0.1f -
                            std::sqrt((n.x - pos.x) * (n.x - pos.x) + (n.z - pos.z) * (n.z - pos.z)) * 0.02f;
        if (score <= bestScore) continue;
        const Vec3 from = {n.x, n.y + kEye, n.z};
        if (!g.index.segmentClear(from, sc, 0.3f)) continue;
        best = id;
        bestScore = score;
      }
    }
    if (best < 0) return false;
    Goal gl;
    gl.active = true;
    gl.kind = kGoalSpawn;
    gl.node = best;
    gl.look = sc;
    gl.hasLook = true;
    gl.hold = rng.range(1.5f, 3.5f);
    return planTo(g, here, best, gl);
  }

  // Returns false when the path is gone (so combat movement can fall through to
  // strafing instead of standing still).
  bool followPath(float dt, const NavGraph& g, float speed, float& outX, float& outZ) {
    outX = 0.0f;
    outZ = 0.0f;
    if (pathIdx >= static_cast<int>(path.size())) return false;
    const std::vector<NavNode>& nodes = g.nodes;
    LinkKind kind = pathIdx > 0 ? g.linkKindBetween(path[static_cast<size_t>(pathIdx - 1)],
                                                    path[static_cast<size_t>(pathIdx)])
                                : kLinkWalk;

    steerT -= dt;
    if (steerT <= 0.0f || steerIdx < pathIdx) {
      steerT = 0.2f;
      steerIdx = pathIdx;
      if (kind == kLinkWalk && onGround && !trav.active) {
        const int end = std::min<int>(static_cast<int>(path.size()), pathIdx + 7);
        for (int j = pathIdx + 1; j < end; ++j) {
          if (g.linkKindBetween(path[static_cast<size_t>(j - 1)], path[static_cast<size_t>(j)]) != kLinkWalk) break;
          const Vec3 target = {nodes[static_cast<size_t>(path[static_cast<size_t>(j)])].x,
                               nodes[static_cast<size_t>(path[static_cast<size_t>(j)])].y,
                               nodes[static_cast<size_t>(path[static_cast<size_t>(j)])].z};
          if (!g.walkable(pos, target)) break;
          steerIdx = j;
        }
      }
    }
    const NavNode& steerNode = nodes[static_cast<size_t>(path[static_cast<size_t>(steerIdx)])];
    Vec3 target = {steerNode.x, steerNode.y, steerNode.z};

    float dx = target.x - pos.x;
    float dz = target.z - pos.z;
    float dist = std::sqrt(dx * dx + dz * dz);
    bool last = steerIdx == static_cast<int>(path.size()) - 1;
    const float arriveR = last ? 0.7f : 1.1f;
    const float dyT = pos.y - target.y;
    if (dist < arriveR && dyT > -0.35f && dyT < 1.2f && (onGround || dyT < 0.4f)) {
      if (trav.active) endTraverse(true);
      pathIdx = steerIdx + 1;
      steerIdx = pathIdx;
      steerT = 0.0f;
      progressBest = 1e30f;
      progressT = 0.0f;
      if (pathIdx >= static_cast<int>(path.size())) {
        combatPath = false;
        return false;
      }
      kind = g.linkKindBetween(path[static_cast<size_t>(pathIdx - 1)], path[static_cast<size_t>(pathIdx)]);
      const NavNode& next = nodes[static_cast<size_t>(path[static_cast<size_t>(pathIdx)])];
      target = {next.x, next.y, next.z};
      dx = target.x - pos.x;
      dz = target.z - pos.z;
      dist = std::sqrt(dx * dx + dz * dz);
      last = steerIdx == static_cast<int>(path.size()) - 1;
    }

    const float rise = target.y - pos.y;
    if (trav.active) {
      trav.t += dt;
      if (!onGround) {
        const bool needAir = (trav.kind == kLinkDouble || trav.kind == kLinkBoost) && !trav.airJumped;
        if (needAir && vel.y < 1.5f && pos.y < target.y + 0.3f && airJumpsLeft > 0) {
          doAirJump(0.0f, 0.0f);
          trav.airJumped = true;
        }
        if (rise > -0.05f && dist > 1e-3f) {
          const float look = 0.5f + horiz(vel) * 0.15f;
          const float px = pos.x + (dx / dist) * look;
          const float pz = pos.z + (dz / dist) * look;
          if (!g.index.capsuleFree(px, pos.y + 0.02f, pz, kBotRadius * 1.15f, rise + kBotHeight + 0.1f)) {
            brakeAir = true;
            return true;
          }
        }
      } else if (trav.t > 0.2f) {
        if (rise > 0.3f) endTraverse(false);
        else endTraverse(true);
      }
    } else if ((kind == kLinkDouble || kind == kLinkBoost || kind == kLinkJump) && onGround) {
      bool go = false;
      if (kind == kLinkJump && rise <= 0.3f) {
        const float l = std::fmax(1e-4f, dist);
        const float ahead = g.index.groundBelow(pos.x + (dx / l) * 0.7f, pos.z + (dz / l) * 0.7f, pos.y + 0.05f, 0.0f);
        go = pos.y - ahead > 0.3f || dist < 1.2f;
      } else if (rise > 0.3f) {
        const NavNode* a = pathIdx > 0 ? &nodes[static_cast<size_t>(path[static_cast<size_t>(pathIdx - 1)])] : nullptr;
        const bool atA = a && std::sqrt((a->x - pos.x) * (a->x - pos.x) + (a->z - pos.z) * (a->z - pos.z)) < 0.9f;
        // A ledge can stop the body just short of the take-off node (the box
        // face, not the node, is where the capsule stops). If we are wedged
        // there with no speed, take off from where we stand — the map's own
        // geometry is the take-off pad.
        if (onGround && horiz(vel) < 0.6f) {
          stallT += dt;
        } else {
          stallT = std::fmax(0.0f, stallT - dt * 2.0f);
        }
        go = atA || dist < (kind == kLinkBoost ? 3.2f : (kind == kLinkDouble ? 2.6f : 2.2f)) || stallT > 0.35f;
        if (go && !atA && a &&
            !g.index.capsuleFree(pos.x, pos.y + 0.02f, pos.z, kBotRadius * 0.9f, rise + kBotHeight + 0.1f)) {
          const float ax = a->x - pos.x;
          const float az = a->z - pos.z;
          const float al = std::fmax(1e-4f, std::sqrt(ax * ax + az * az));
          outX = (ax / al) * speed * 0.6f;
          outZ = (az / al) * speed * 0.6f;
          return true;
        }
      }
      if (go && kind == kLinkBoost && clock - lastBoostAt < 0.6f) {
        return true; // the boost is recharging: wait at the take-off
      }
      if (go) {
        const float l = std::fmax(1e-4f, dist);
        const bool clearAhead = g.index.capsuleFree(pos.x + (dx / l) * 1.2f, pos.y + 0.02f,
                                                    pos.z + (dz / l) * 1.2f, kBotRadius * 1.1f,
                                                    rise + kBotHeight);
        if (kind == kLinkBoost) doBoost(clearAhead ? dx : 0.0f, clearAhead ? dz : 0.0f);
        else doJump();
        trav = Traverse{};
        trav.active = true;
        trav.kind = kind;
        trav.to = path[static_cast<size_t>(pathIdx)];
      }
    }

    // Progress watchdog: hop, then re-plan, then give up on this goal.
    const float d3 = dist + std::fmax(0.0f, rise) * 0.5f;
    if (d3 < progressBest - 0.4f) {
      progressBest = d3;
      progressT = 0.0f;
    } else {
      progressT += dt;
      if (progressT > 0.9f && onGround && !trav.active && rng.unit() < dt * 4.0f) doJump();
      if (progressT > 2.2f) {
        progressT = 0.0f;
        progressBest = 1e30f;
        if (pathIdx > 0) ban(path[static_cast<size_t>(pathIdx - 1)], path[static_cast<size_t>(pathIdx)]);
        const int here = g.nearestNode(pos, 5.0f);
        const int goalNode = path.back();
        std::vector<int> p;
        const bool ok = here >= 0 && g.findPath(here, goalNode, kKindCost[static_cast<int>(diff)], bannedList, p);
        if (ok && p.size() > 1 && goalFails < 2) {
          ++goalFails;
          setPath(p);
        } else {
          goalFails = 0;
          goal.active = false;
          path.clear();
          combatPath = false;
          return false;
        }
      }
    }
    // Knocked far off the route (fell, got boosted): re-plan.
    if (pathIdx < static_cast<int>(path.size())) {
      const NavNode& routeNode = nodes[static_cast<size_t>(path[static_cast<size_t>(pathIdx)])];
      const float routeDist = std::sqrt((routeNode.x - pos.x) * (routeNode.x - pos.x) +
                                        (routeNode.z - pos.z) * (routeNode.z - pos.z));
      if (routeDist > 9.0f || (kind == kLinkWalk && std::fabs(rise) > 2.5f)) {
        if (onGround && !trav.active) {
          goal.active = false;
          path.clear();
          combatPath = false;
          return false;
        }
      }
    }

    if (dist < 1e-3f) return true;
    const float sp = last ? speed * std::fmin(1.0f, 0.35f + dist / 2.5f) : speed;
    outX = (dx / dist) * sp;
    outZ = (dz / dist) * sp;
    return true;
  }

  void endTraverse(bool ok) {
    trav.active = false;
    if (ok) {
      travFails = 0;
      return;
    }
    ++travFails;
    if (travFails >= 2 && pathIdx > 0) {
      ban(path[static_cast<size_t>(pathIdx - 1)], path[static_cast<size_t>(pathIdx)]);
      travFails = 0;
      goal.active = false;
      path.clear();
      combatPath = false;
    }
  }

  void ban(int from, int to) {
    const long long key = linkKey(from, to);
    if (banCount < 32) {
      bans[banCount].key = key;
      bans[banCount].expiry = clock + 20.0f;
      ++banCount;
    } else {
      for (int i = 1; i < 32; ++i) bans[i - 1] = bans[i];
      bans[31].key = key;
      bans[31].expiry = clock + 20.0f;
    }
    hasBanned = true;
  }

  Vec3 steerPoint() const {
    if (!nav || steerIdx >= static_cast<int>(path.size())) return {};
    const NavNode& n = nav->nodes[static_cast<size_t>(path[static_cast<size_t>(steerIdx)])];
    return {n.x, n.y, n.z};
  }

  void doJump() {
    vel.y = kJumpSpeed;
    onGround = false;
  }

  void doAirJump(float dirX, float dirZ) {
    if (airJumpsLeft <= 0) return;
    --airJumpsLeft;
    vel.y = kJumpSpeed;
    if (dirX != 0.0f || dirZ != 0.0f) {
      const float len = std::fmax(1e-4f, std::sqrt(dirX * dirX + dirZ * dirZ));
      const float sp = std::fmax(skill->strafeSpeed * 0.8f, horiz(vel));
      vel.x = (dirX / len) * sp;
      vel.z = (dirZ / len) * sp;
    }
  }

  void doDash(float dx, float dz) {
    const float len = std::sqrt(dx * dx + dz * dz);
    if (len < 1e-4f) return;
    dashDir = {dx / len, 0.0f, dz / len};
    dashTimer = kDashDuration;
    dashCooldown = kDashCooldown;
  }

  void doBoost(float hx, float hz) {
    if (vel.y < 0.0f) vel.y = 0.0f;
    const float len = std::fmax(1e-4f, std::sqrt(hx * hx + hz * hz));
    float dx = kBoostForwardBias * (hx / len);
    float dy = 1.0f;
    float dz = kBoostForwardBias * (hz / len);
    const float dl = std::fmax(1e-4f, std::sqrt(dx * dx + dy * dy + dz * dz));
    dx /= dl;
    dy /= dl;
    dz /= dl;
    vel.x = vel.x * 0.4f + dx * kBoostImpulse;
    vel.y += dy * kBoostImpulse;
    vel.z = vel.z * 0.4f + dz * kBoostImpulse;
    onGround = false;
    airJumpsLeft = kAirJumps;
    boostCooldown = mv.boostCooldown;
    lastBoostAt = clock;
  }

  void integrate(float dt, const Arena& arena, const NavGraph& g, float wishX, float wishZ, float airRate) {
    if (dashTimer > 0.0f) {
      vel.x = dashDir.x * kDashSpeed;
      vel.z = dashDir.z * kDashSpeed;
    } else if (onGround) {
      const float k = 1.0f - std::exp(-kGroundRate * dt);
      vel.x += (wishX - vel.x) * k;
      vel.z += (wishZ - vel.z) * k;
    } else if (brakeAir) {
      const float k = 1.0f - std::exp(-25.0f * dt);
      vel.x -= vel.x * k;
      vel.z -= vel.z * k;
    } else if (wishX != 0.0f || wishZ != 0.0f) {
      const float k = 1.0f - std::exp(-airRate * dt);
      vel.x += (wishX - vel.x) * k;
      vel.z += (wishZ - vel.z) * k;
    }
    brakeAir = false;

    const float h = horiz(vel);
    if (h > kMaxHorizontalSpeed) {
      vel.x *= kMaxHorizontalSpeed / h;
      vel.z *= kMaxHorizontalSpeed / h;
    }
    if (dashTimer > 0.0f) vel.y = 0.0f;
    else vel.y -= kGravity * dt;

    const Vec3 size = {kBotRadius * 2.0f, kBotHeight, kBotRadius * 2.0f};
    const CollisionResult r = movePlayer(pos, size, {vel.x * dt, vel.y * dt, vel.z * dt}, arena);
    const bool blocked = r.blockedX || r.blockedZ;
    if (r.blockedX) vel.x = 0.0f;
    if (r.blockedZ) vel.z = 0.0f;
    pos = r.position;
    if (r.groundContact) {
      vel.y = 0.0f;
      onGround = true;
    } else {
      if (r.blockedY && vel.y > 0.0f) vel.y = 0.0f;
      onGround = false;
    }
    if (onGround && !wasOnGround) {
      airJumpsLeft = kAirJumps;
      pendingAirJump = false;
    }
    wasOnGround = onGround;

    // Walked into something low: hop it like a player would (no step-up).
    const float wl = std::sqrt(wishX * wishX + wishZ * wishZ);
    if (blocked && onGround && wl > 0.5f && !trav.active) {
      const float fx = pos.x + (wishX / wl) * (kBotRadius + 0.4f);
      const float fz = pos.z + (wishZ / wl) * (kBotRadius + 0.4f);
      const float top = g.index.groundBelow(fx, fz, pos.y + 3.2f);
      const float rise = top - pos.y;
      if (rise > 0.05f && rise <= 1.45f) {
        doJump();
      } else if (rise > 1.45f && rise <= 3.0f) {
        doJump();
        pendingAirJump = true;
      }
    }
    if (pendingAirJump && !onGround && vel.y < 1.5f) {
      pendingAirJump = false;
      doAirJump(0.0f, 0.0f);
    }
  }
};

// ── public interface ────────────────────────────────────────────────────────

const BotSkill& botSkill(BotDifficulty difficulty) {
  const int i = std::max(0, std::min(2, static_cast<int>(difficulty)));
  return kSkills[i];
}

const char* botDifficultyName(BotDifficulty difficulty) {
  switch (difficulty) {
    case BotDifficulty::Easy: return "easy";
    case BotDifficulty::Hard: return "hard";
    default: return "medium";
  }
}

void botEnsureNav(const Arena& arena) { (void)navFor(arena); }

void botSpawn(Bot& bot, const Arena& arena, BotDifficulty difficulty, int spawnIndex, int id) {
  if (!bot.brain) bot.brain = new BotBrain();
  BotBrain& b = *bot.brain;
  b.id = id;
  b.diff = difficulty;
  const int di = std::max(0, std::min(2, static_cast<int>(difficulty)));
  b.skill = &kSkills[di];
  b.mv = kBotMove[di];
  bot.id = id;
  bot.difficulty = difficulty;
  // Deterministic per bot: the id (and difficulty) picks the stream, so a
  // match replays identically and two bots never share flinches.
  b.rng.seed(0x51ed270bu ^ static_cast<std::uint32_t>(id * 2654435761u + di * 40503u));
  b.nav = &navFor(arena);
  b.pos = {0.0f, 0.0f, 0.0f};
  botRespawn(bot, arena, spawnIndex);
}

void botRespawn(Bot& bot, const Arena& arena, int spawnIndex) {
  if (!bot.brain) return;
  BotBrain& b = *bot.brain;
  b.nav = &navFor(arena);
  int idx = spawnIndex;
  if (arena.spawnCount > 0) idx = ((idx % arena.spawnCount) + arena.spawnCount) % arena.spawnCount;
  if (arena.spawnCount > 0) {
    b.pos = {arena.spawns[idx * 3], arena.spawns[idx * 3 + 1], arena.spawns[idx * 3 + 2]};
  } else {
    b.pos = {arena.spawnX, arena.spawnY, arena.spawnZ};
  }
  b.vel = {};
  b.onGround = false;
  b.wasOnGround = true;
  b.airJumpsLeft = kAirJumps;
  b.dashTimer = 0.0f;
  b.dashCooldown = 0.0f;
  b.boostCooldown = 0.0f;
  b.pendingAirJump = false;
  b.shotAtTimer = 0.0f;
  b.decideTimer = b.rng.range(0.0f, b.mv.decideInterval);
  b.perceiveTimer = b.rng.range(0.0f, kPerceiveDt);
  b.jukeT = b.rng.range(b.skill->jukeMin, b.skill->jukeMax);
  b.repositionT = b.rng.range(1.5f, 3.5f);
  for (Memory& m : b.mem) m = Memory{};
  for (Track& t : b.track) t = Track{};
  b.deadCount = 0;
  b.spawnReadAt = -1e9f;
  b.engagedId = -1;
  b.percId = -1;
  b.percIdFF = -1;
  b.ffValid = false;
  b.ffId = -1;
  b.clickT = -1.0f;
  b.offTargetT = 0.0f;
  b.shootCooldown = 0.0f;
  b.goal = Goal{};
  b.path.clear();
  b.pathIdx = 0;
  b.trav = Traverse{};
  b.holdT = 0.0f;
  b.combatPath = false;
  b.hasLook = false;
  b.banCount = 0;
  b.hasBanned = false;
  b.bannedList.clear();
  b.idleT = 0.0f;
  b.recentCount = 0;
  b.rangeMode = 0;
  // Face into the map (with a little variety), like the web client.
  const float cx = (arena.minX + arena.maxX) * 0.5f;
  const float cz = (arena.minZ + arena.maxZ) * 0.5f;
  b.yaw = std::atan2(cx - b.pos.x, cz - b.pos.z) + b.rng.range(-0.6f, 0.6f);
  b.pitch = 0.0f;
  b.yawVel = 0.0f;
  b.pitchVel = 0.0f;
  b.strafeSign = b.rng.unit() < 0.5f ? -1 : 1;
}

void botFreeze(Bot& bot) {
  if (!bot.brain) return;
  bot.brain->vel = {};
  bot.brain->frozen = true;
}

bool botStep(Bot& bot, const Arena& arena, const BotTarget* targets, int targetCount, float dt,
             Vec3* shotOrigin, Vec3* shotDir) {
  if (!bot.brain || dt <= 0.0f) return false;
  BotBrain& b = *bot.brain;
  const NavGraph& g = navFor(arena);
  b.nav = &g;
  if (b.frozen) {
    b.vel = {};
    b.frozen = false;
    return false;
  }
  b.clock += dt;
  ++b.frame;

  if (b.shootCooldown > 0.0f) b.shootCooldown = std::fmax(0.0f, b.shootCooldown - dt);
  if (b.dashTimer > 0.0f) b.dashTimer = std::fmax(0.0f, b.dashTimer - dt);
  if (b.dashCooldown > 0.0f) b.dashCooldown = std::fmax(0.0f, b.dashCooldown - dt);
  if (b.boostCooldown > 0.0f) b.boostCooldown = std::fmax(0.0f, b.boostCooldown - dt);
  if (b.shotAtTimer > 0.0f) b.shotAtTimer = std::fmax(0.0f, b.shotAtTimer - dt);
  if (b.flipCd > 0.0f) b.flipCd -= dt;
  if (b.decideTimer > 0.0f) b.decideTimer -= dt;

  // Expire banned links.
  for (int i = 0; i < b.banCount; ++i) {
    if (b.bans[i].expiry < b.clock) {
      b.bans[i] = b.bans[b.banCount - 1];
      --b.banCount;
      --i;
    }
  }
  b.bannedList.clear();
  for (int i = 0; i < b.banCount; ++i) b.bannedList.push_back(b.bans[i].key);

  b.perceive(dt, g, targets, targetCount);
  const BotTarget* target = b.pickTarget(targets, targetCount);

  float wishX = 0.0f;
  float wishZ = 0.0f;
  float airRate = b.mv.airRate;
  if (target) {
    if (b.engagedId != target->id) b.onEngage();
    b.engagedId = target->id;
    b.trackPerceived(dt, *target);
    b.combatWish(dt, g, *target, wishX, wishZ);
    if (b.combatPath && b.trav.active) airRate = kTraverseAirRate;
  } else {
    if (b.engagedId != -1) b.onDisengage();
    b.engagedId = -1;
    b.percId = -1;
    b.navigate(dt, g, wishX, wishZ);
    if (b.trav.active) airRate = kTraverseAirRate;
  }

  b.updateAim(dt, target);
  b.integrate(dt, arena, g, wishX, wishZ, airRate);

  // Ant-stuck guard (see the file header): hop, then relocate.
  if (!target) {
    const float speed = horiz(b.vel);
    if (speed < 0.35f && b.onGround) {
      b.idleT += dt;
      b.idleJumpT += dt;
      if (b.idleJumpT > 1.5f) {
        b.idleJumpT = 0.0f;
        b.doJump();
      }
      if (b.idleT > 8.0f) {
        const int node = g.nearestNode(b.pos, 30.0f, true);
        if (node >= 0) {
          const NavNode& n = g.nodes[static_cast<size_t>(node)];
          b.pos = {n.x, n.y, n.z};
          b.vel = {};
          b.goal = Goal{};
          b.path.clear();
          b.pathIdx = 0;
        }
        b.idleT = 0.0f;
      }
    } else {
      b.idleT = 0.0f;
    }
  } else {
    b.idleT = 0.0f;
  }

  if (!target) return false;
  Vec3 dir;
  if (!b.maybeFire(dt, g, *target, &dir)) return false;
  if (shotOrigin) *shotOrigin = b.eye();
  if (shotDir) *shotDir = dir;
  return true;
}

void botHearShot(Bot& bot, Vec3 origin, Vec3 end, int shooterId) {
  if (!bot.brain) return;
  BotBrain& b = *bot.brain;
  if (shooterId == b.id) return;
  const float dx = origin.x - b.pos.x;
  const float dy = origin.y - b.pos.y;
  const float dz = origin.z - b.pos.z;
  const float d = std::sqrt(dx * dx + dy * dy + dz * dz);
  const Vec3 c = {b.pos.x, b.pos.y + kBotHeight * 0.5f, b.pos.z};
  const float sx = end.x - origin.x;
  const float sy = end.y - origin.y;
  const float sz = end.z - origin.z;
  const float l2 = std::fmax(1e-6f, sx * sx + sy * sy + sz * sz);
  float t = ((c.x - origin.x) * sx + (c.y - origin.y) * sy + (c.z - origin.z) * sz) / l2;
  t = std::fmax(0.0f, std::fmin(1.0f, t));
  const float mx = origin.x + sx * t - c.x;
  const float my = origin.y + sy * t - c.y;
  const float mz = origin.z + sz * t - c.z;
  const float miss = std::sqrt(mx * mx + my * my + mz * mz);
  const bool nearMiss = miss < 2.5f && d > 1.0f;
  if (!nearMiss && d > b.skill->hearing) return;
  if (nearMiss) b.shotAtTimer = 1.2f;
  const float fuzz = (1.0f - b.skill->tactics) * std::fmin(6.0f, d * 0.08f);
  const Vec3 heard = {origin.x + b.rng.range(-fuzz, fuzz), origin.y - kEye, origin.z + b.rng.range(-fuzz, fuzz)};
  b.remember(shooterId, heard, false);
  if (b.engagedId == -1 && (nearMiss || b.rng.unit() < 0.3f + b.skill->tactics * 0.6f)) {
    b.lookPoint = origin;
    b.hasLook = true;
    b.glanceT = b.rng.range(0.8f, 1.6f);
    if (b.goal.active && (b.goal.kind == kGoalPatrol || b.goal.kind == kGoalLocal)) b.goal.active = false;
  }
}

Vec3 botEye(const Bot& bot) { return bot.brain ? bot.brain->eye() : Vec3{}; }
Vec3 botVel(const Bot& bot) { return bot.brain ? bot.brain->vel : Vec3{}; }
bool botGrounded(const Bot& bot) { return bot.brain ? bot.brain->onGround : false; }
float botYaw(const Bot& bot) { return bot.brain ? bot.brain->yaw : 0.0f; }
float botPitch(const Bot& bot) { return bot.brain ? bot.brain->pitch : 0.0f; }
int botEngagedId(const Bot& bot) { return bot.brain ? bot.brain->engagedId : -1; }

void botDestroy(Bot& bot) {
  delete bot.brain;
  bot.brain = nullptr;
}

} // namespace lined
