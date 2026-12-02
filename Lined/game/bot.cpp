#include "bot.hpp"

#include <algorithm>
#include <cmath>

#include "../engine/physics/collide.hpp"

namespace lined {
namespace {

// Aim at the chest, not the feet (bots aim where a player's upper body is).
constexpr float kAimHeightFrac = 0.72f;

}  // namespace

void Bot::spawnAt(const Vec3& at, float spawnYaw) {
  pos = at;
  vel = {0.0f, 0.0f, 0.0f};
  yaw = spawnYaw;
  pitch = 0.0f;
  aimYaw = spawnYaw;
  aimPitch = 0.0f;
  alive = true;
  invulnTimer = 0.35f;
  engaged = -1;
  timeSinceSeen = 1e9f;
  reactionTimer = 0.0f;
  fireCooldown = 0.0f;
  clickDelay = 0.0f;
  onGround = false;
  wanderTimer = 0.0f;
  jukeTimer = 0.0f;
  blockedTimer = 0.0f;
  wantsFire = false;
}

void Bot::step(const BotSkill& skill, float dt, const Arena& arena, const Tunables& tun,
               const std::vector<TargetView>& targets, bool frozen) {
  wantsFire = false;
  wobblePhase += dt;

  if (!alive) {
    respawnTimer = std::max(0.0f, respawnTimer - dt);
    return;
  }
  if (invulnTimer > 0.0f) invulnTimer = std::max(0.0f, invulnTimer - dt);
  if (fireCooldown > 0.0f) fireCooldown = std::max(0.0f, fireCooldown - dt);
  if (clickDelay > 0.0f) clickDelay = std::max(0.0f, clickDelay - dt);

  // ── Perception ─────────────────────────────────────────────────────────
  // Remember what we saw, then look for the nearest visible enemy: inside the
  // view cone (or the near-sense radius) and within sight range.
  int pick = -1;
  float pickDist = 1e9f;
  bool pickVisible = false;
  for (const TargetView& target : targets) {
    if (!target.alive || target.id == id) continue;
    const Vec3 to = target.pos - pos;
    const float dist = lengthXZ(to);
    if (dist > skill.sightRange && target.id != engaged) continue;
    const float toYaw = std::atan2(-to.x, -to.z);
    const float angleOff = std::fabs(wrapPi(toYaw - yaw));
    const bool inCone = angleOff <= skill.fov || dist <= skill.nearSense;
    if (!inCone) continue;
    // Sticky: keep the current target unless a much closer one shows up, so a
    // bot doesn't flip-flop between two enemies mid-duel.
    const float score = dist * (target.id == engaged ? 0.75f : 1.0f);
    if (score < pickDist) {
      pickDist = score;
      pick = target.id;
      pickVisible = target.visible;
    }
  }

  const TargetView* target = nullptr;
  for (const TargetView& t : targets) {
    if (t.id == pick) {
      target = &t;
      break;
    }
  }

  if (target && pickVisible && target->alive) {
    if (engaged != target->id) {
      // First sighting (or a switch) → start reacting; a human isn't instant.
      reactionTimer = skill.reaction * (0.75f + 0.5f * (0.5f + 0.5f * std::sin(wobblePhase * 7.3f)));
      engaged = target->id;
    }
    timeSinceSeen = 0.0f;
    lastKnown = target->pos;
  } else {
    timeSinceSeen += dt;
    if (timeSinceSeen > skill.memory) engaged = -1;
  }
  if (reactionTimer > 0.0f) reactionTimer = std::max(0.0f, reactionTimer - dt);

  const bool seesTarget = target != nullptr && pickVisible && target->alive;
  const bool tracking = engaged >= 0 && (seesTarget || timeSinceSeen <= skill.memory);

  // ── Aim: smoothed angle chasing a *perceived* target ────────────────────
  float desiredYaw = yaw;
  float desiredPitch = 0.0f;
  Vec3 aimAt;
  Vec3 aimVel{};
  if (seesTarget) {
    aimAt = target->eye;
    aimVel = target->vel;
  } else if (tracking) {
    aimAt = lastKnown + Vec3{0.0f, tun.botHeight * kAimHeightFrac, 0.0f};
  } else {
    aimAt = pos + Vec3{-std::sin(yaw) * 8.0f, 1.6f, -std::cos(yaw) * 8.0f};
  }
  if (tracking) {
    const Vec3 eye{pos.x, pos.y + tun.botHeight * tun.botEyeFrac, pos.z};
    // Perceived position trails the truth (trackLag); a good bot leads it.
    const Vec3 perceived = aimAt - aimVel * (skill.trackLag * (1.0f - skill.lead));
    const Vec3 delta = perceived - eye;
    desiredYaw = std::atan2(-delta.x, -delta.z);
    desiredPitch = std::atan2(delta.y, std::hypot(delta.x, delta.z));
    // Steady wobble, more while moving or airborne (skill.aimNoise).
    const float moveErr = clampf(lengthXZ(vel) / std::max(tun.walkSpeed, 0.1f), 0.0f, 1.4f);
    const float noise = skill.aimNoise * (1.0f + moveErr) * (onGround ? 1.0f : 1.5f) *
                        (std::sin(wobblePhase * 11.0f) * 0.6f + std::sin(wobblePhase * 4.3f + 1.7f) * 0.4f);
    desiredYaw += noise;
    desiredPitch += noise * 0.6f;
  }

  const float yawErr = wrapPi(desiredYaw - aimYaw);
  // aimTime is a response time constant → exponential smoothing rate.
  const float aimRate = std::max(1.0f, 1.0f / std::max(skill.aimTime, 0.01f));
  const float maxStep = skill.aimSpeed * dt;
  aimYaw = wrapPi(aimYaw + clampf(yawErr * (1.0f - std::exp(-aimRate * dt)), -maxStep, maxStep));
  aimPitch = approachf(aimPitch, clampf(desiredPitch, -tun.pitchLimit, tun.pitchLimit), aimRate, dt);
  yaw = aimYaw;
  pitch = clampf(aimPitch, -tun.pitchLimit, tun.pitchLimit);

  // ── Fire ───────────────────────────────────────────────────────────────
  if (seesTarget && reactionTimer <= 0.0f && fireCooldown <= 0.0f) {
    const Vec3 eye{pos.x, pos.y + tun.botHeight * tun.botEyeFrac, pos.z};
    const float cp = std::cos(pitch);
    const Vec3 aimDir{-std::sin(yaw) * cp, std::sin(pitch), -std::cos(yaw) * cp};
    const Vec3 toEye = target->eye - eye;
    const float range = std::max(0.1f, length(toEye));
    // Angular error expressed as a miss distance at the target's range.
    const float slack = length(cross(aimDir, toEye / range)) * range;
    if (slack < skill.fireTol && clickDelay <= 0.0f) {
      clickDelay = 0.5f * (skill.clickDelayMin + skill.clickDelayMax);
    }
    if (clickDelay <= 0.0f) {
      wantsFire = true;
      fireCooldown = std::max(skill.fireCooldown, tun.railCooldown);
      // A flick error after each shot: the next one has to settle again.
      aimYaw = wrapPi(aimYaw + skill.flickErr * (std::sin(wobblePhase * 13.0f) >= 0.0f ? 1.0f : -1.0f));
    }
  } else if (!seesTarget) {
    clickDelay = 0.0f;
  }

  // ── Movement ──────────────────────────────────────────────────────────
  jukeTimer -= dt;
  if (jukeTimer <= 0.0f) {
    strafeDir = -strafeDir;
    jukeTimer = 0.5f * (skill.jukeMin + skill.jukeMax);
  }

  Vec3 wish{0.0f, 0.0f, 0.0f};
  if (frozen) {
    wish = Vec3{};
  } else if (tracking) {
    const Vec3 goal = seesTarget ? target->pos : lastKnown;
    const Vec3 toGoal = goal - pos;
    const float goalDist = lengthXZ(toGoal);
    const Vec3 dir = normalize(Vec3{toGoal.x, 0.0f, toGoal.z});
    // Hold a fighting distance, strafing instead of standing still.
    const float approach = goalDist > 16.0f ? 1.0f : (goalDist < 6.0f ? -0.8f : 0.0f);
    const Vec3 side{dir.z * static_cast<float>(strafeDir), 0.0f, -dir.x * static_cast<float>(strafeDir)};
    wish = dir * (skill.strafeSpeed * approach) + side * skill.strafeSpeed;
  } else {
    // Wander: pick a spot near the arena centre now and then, walk to it.
    wanderTimer -= dt;
    if (wanderTimer <= 0.0f || lengthXZ(wanderGoal - pos) < 2.0f) {
      const float a = wobblePhase * 2.399963f;
      const float r = 10.0f + 8.0f * std::fabs(std::sin(wobblePhase * 0.7f));
      wanderGoal = Vec3{std::cos(a) * r, arena.bounds.min.y + 0.05f, std::sin(a) * r};
      wanderTimer = 4.0f;
    }
    wish = normalize(Vec3{wanderGoal.x - pos.x, 0.0f, wanderGoal.z - pos.z}) * skill.moveSpeed;
  }

  vel.x = wish.x;
  vel.z = wish.z;
  vel.y -= tun.gravity * dt;

  if (blockedTimer > 0.0f) blockedTimer = std::max(0.0f, blockedTimer - dt);
  const Vec3 size{tun.botRadius * 2.0f, tun.botHeight, tun.botRadius * 2.0f};
  const MoveResult result = movePlayer(pos, size, {vel.x * dt, vel.y * dt, vel.z * dt}, arena.boxes);
  const bool wasGround = onGround;
  pos = result.position;
  onGround = result.groundContact;
  if (result.blockedX || result.blockedZ) blockedTimer = 0.25f;
  if (result.blockedY) {
    if (result.groundContact) onGround = true;
    else if (vel.y > 0.0f) vel.y = 0.0f;
  }
  // Hop stairs and crates instead of walking into them (the arenas are
  // jump-stair maps by design, for players and bots alike).
  if (onGround && wasGround && blockedTimer > 0.0f) {
    vel.y = tun.jumpSpeed * 0.72f;
    onGround = false;
  }
  // Keep them in the world.
  if (pos.y < arena.bounds.min.y - 6.0f) {
    pos = arena.spawn;
    pos.y += 0.05f;
    vel = Vec3{};
  }
}

}  // namespace lined
