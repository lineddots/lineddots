// Engine data: the arenas and the tunables, loaded from the export the web
// client and this native client share (`Lined/data/linengine.txt`, written by
// `scripts/export-native-data.ts` from `src/game/**`).
//
// Nothing in here touches OpenGL: the game server half of the engine and the
// headless harness link this without a renderer, exactly like the THREE-free
// modules on the web side.
#pragma once

#include <string>
#include <unordered_map>
#include <vector>

#include "math.hpp"

namespace lined {

struct Box {
  Vec3 min, max;
  std::string tag;
};

// A placeable spawn: open, standing room (y = surface top + 0.05).
using Spawn = Vec3;

struct Arena {
  std::string id;
  std::string label;
  std::string name;
  AABB bounds;
  std::vector<Box> boxes;
  std::vector<Spawn> spawns;
  Vec3 spawn;
  Color accent = Color(0.36f, 0.88f, 1.0f);
  bool openTop = false;
  bool drawCap = true;  // openTop arenas keep the ceiling collidable but unseen
};

// One difficulty's bot tuning, copied from BOT_DIFFICULTY in the web game so a
// native bot aims/moves exactly like the browser one at the same difficulty.
struct BotSkill {
  std::string name = "medium";
  float sightRange = 58, fov = 1.1f, nearSense = 5, reaction = 0.34f, hearing = 42, memory = 6;
  float aimTime = 0.14f, aimSpeed = 12, trackLag = 0.2f, lead = 0.15f, aimNoise = 0.019f;
  float flickErr = 0.16f, fireTol = 0.22f;
  float clickDelayMin = 0.06f, clickDelayMax = 0.16f, patience = 0.9f, fireCooldown = 1.7f;
  float moveSpeed = 8, strafeSpeed = 6.5f;
  float jukeMin = 0.6f, jukeMax = 1.6f, tactics = 0.5f;
};

// Movement, weapon and match tuning (src/game/constants.ts).
struct Tunables {
  float tickHz = 64;
  float playerRadius = 0.4f, playerHeight = 1.8f, eyeHeight = 1.6f;
  float walkSpeed = 10, groundAccel = 14, airAccel = 12, airWishspeedCap = 1.6f, airControl = 0.35f;
  float friction = 6, stopSpeed = 3, gravity = 25, jumpSpeed = 9, maxHorizontalSpeed = 50;
  int airJumps = 1;
  float dashSpeed = 22, dashDuration = 0.15f, dashCooldown = 2.5f;
  float wallJumpNormal = 8, wallJumpUp = 7, wallJumpGrace = 0.18f;
  float boostRange = 4, boostImpulse = 20, boostForwardBias = 0.5f;
  float boostAirCtrlBonus = 0.4f, boostAirCtrlTime = 0.4f, boostCooldown = 0.3f;
  float railCooldown = 1.2f, railBeamDuration = 0.9f, railRange = 200;
  float railCoreRadius = 0.035f, railGlowRadius = 0.11f;
  // Engine health + damage: the rail deals a full bar, so the browser game
  // stays one-shot while scripting/editor builds can change health.
  float playerHealth = 100, botHealth = 100, railDamage = 100;
  float railHelixRadius = 0.17f, railHelixTurnLen = 0.7f;
  float mouseSens = 0.0022f, mYawDeg = 0.022f, pitchLimit = kPi / 2 - 0.01f, fovDeg = 90;
  float defaultSensitivity = 2.5f, defaultDpi = 800.0f, defaultFov = 90, minFov = 60, maxFov = 110;
  int numBots = 4;
  float botRadius = 0.45f, botHeight = 1.8f, botEyeFrac = 0.85f, botHeadshotThreshold = 0.72f;
  float botRespawnDelay = 1.5f;
  int maxPlayers = 8, matchFragLimit = 25, duelFragLimit = 15, tdmFragLimit = 40;
  float localRespawnInvulnSec = 1.5f, localWarmupSec = 3, multikillWindowSec = 3.5f;
  float shakeFire = 0.025f, shakeKill = 0.05f, shakeDeath = 0.12f;
  Color railCoreColor = Color(0.84f, 0.96f, 1.0f);
  Color railHelixColor = Color(0.216f, 0.651f, 1.0f);
  Color teamColors[2] = {Color(1.0f, 0.353f, 0.353f), Color(0.353f, 0.608f, 1.0f)};
};

struct EngineData {
  Tunables tun;
  std::vector<Arena> arenas;
  std::unordered_map<std::string, size_t> byId;
  std::unordered_map<std::string, BotSkill> skills;
  std::string defaultSkill = "medium";

  // Loads the export. Throws std::runtime_error with the offending line when
  // the file is malformed, so a stale export fails loudly instead of booting an
  // empty arena.
  static EngineData loadFile(const std::string& path);
  // Searches the usual places (LINED_DATA_DIR, next to the executable, ./data).
  static EngineData load();

  const Arena& arena(const std::string& id) const;
};

}  // namespace lined
