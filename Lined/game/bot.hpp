// Native bots: the same shape as the web client's bot-brain — a bot only knows
// what it perceives (a view cone with line of sight, a near-sense radius, plus
// memory of where it last saw you), its crosshair is a smoothed aim that trails
// a moving target (minus the lead it compensates for), and it pulls the trigger
// with human timing. Every dangerous/human number comes from the shared export
// (BOT_DIFFICULTY in src/game/constants.ts), so a medium native bot aims and
// moves like a medium browser bot.
#pragma once

#include <string>
#include <vector>

#include "../engine/core/data.hpp"
#include "../engine/core/math.hpp"
#include "weapon.hpp"

namespace lined {

// One combatant as a bot can perceive it. `visible` = the game tested line of
// sight from the bot's eye to this target's eye this tick.
struct TargetView {
  int id = -1;
  Vec3 pos;
  Vec3 vel;
  Vec3 eye;
  bool alive = false;
  bool visible = false;
};

struct Bot {
  int id = -1;
  std::string name;
  int team = 0;

  Vec3 pos, vel;
  float yaw = 0.0f;
  float pitch = 0.0f;
  bool onGround = false;

  bool alive = true;
  float respawnTimer = 0.0f;
  float invulnTimer = 0.0f;
  float health = 100.0f;
  float maxHealth = 100.0f;

  // Perception.
  int engaged = -1;  // target id currently engaged, -1 = none
  Vec3 lastKnown;
  float timeSinceSeen = 1e9f;
  float reactionTimer = 0.0f;

  // Aim: a smoothed angle chasing a perceived (lagged, led) target.
  float aimYaw = 0.0f;
  float aimPitch = 0.0f;
  float wobblePhase = 0.0f;
  float fireCooldown = 0.0f;
  float clickDelay = 0.0f;

  // Movement.
  Vec3 wanderGoal;
  float wanderTimer = 0.0f;
  float jukeTimer = 0.0f;
  int strafeDir = 1;
  float blockedTimer = 0.0f;

  // Wants to pull the trigger at `engaged` this tick.
  bool wantsFire = false;

  // The bot's own railgun state (cooldown), independent of everyone else's.
  Railgun gun;

  void spawnAt(const Vec3& at, float spawnYaw);

  // `targets` is every other combatant in the match. `frozen` = pre-match
  // countdown (looks, no movement and no shots).
  void step(const BotSkill& skill, float dt, const Arena& arena, const Tunables& tun,
            const std::vector<TargetView>& targets, bool frozen);
};

}  // namespace lined
