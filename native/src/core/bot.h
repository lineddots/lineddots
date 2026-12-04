// Bots for the native client: a port of the browser client's bot AI
// (src/game/bot-brain.ts, driven by src/game/bot-nav.ts and the BOT_* constants
// in src/game/constants.ts). Bots only know what they perceive — a view cone with
// line of sight, gunfire they hear, memory of where an enemy was — and their
// crosshair chases a *perceived*, lagging target, so they miss like humans do.
//
// Navigation runs on a graph built from the arena's own collision boxes, with
// walk/jump/double-jump/boost/drop links, so bots take the same routes a player
// can: they jump the maps' stairs, hop ledges and reload their air jump.
//
// The caller owns health and damage: `botStep` reports a shot (origin and
// direction) and the match resolves it with fireGun()/damage, exactly like the
// player's shots. That keeps one authority for hits in the native client.
#pragma once

#include "arena.h"
#include "math3d.h"

namespace lined {

enum class BotDifficulty { Easy = 0, Medium, Hard };

// Per-difficulty knobs (src/game/constants.ts BOT_DIFFICULTY). Times in seconds,
// ranges in metres, angles in radians.
struct BotSkill {
  float sightRange;
  float fov;
  float nearSense;
  float reaction;
  float hearing;
  float memory;
  float aimTime;
  float aimSpeed;
  float trackLag;
  float lead;
  float aimNoise;
  float flickErr;
  float fireTol;
  float clickDelayMin;
  float clickDelayMax;
  float patience;
  float fireCooldown;
  float moveSpeed;
  float strafeSpeed;
  float jukeMin;
  float jukeMax;
  float tactics;
};

const BotSkill& botSkill(BotDifficulty difficulty);
const char* botDifficultyName(BotDifficulty difficulty);

constexpr float kBotRadius = 0.45f;
constexpr float kBotHeight = 1.8f;
constexpr float kBotEyeFrac = 0.85f;
constexpr int kMaxBots = 7;

// One enemy a bot can perceive.
struct BotTarget {
  int id = -1;
  Vec3 pos;          // feet
  float radius = 0.4f;
  float height = 1.8f;
  int team = 0;
  bool alive = true;
};

// Opaque brain state (fixed-size so no allocation is needed per bot).
struct BotBrain;

struct Bot {
  int id = 0;
  BotDifficulty difficulty = BotDifficulty::Medium;
  int team = 0;
  BotBrain* brain = nullptr;
};

// Build the nav graph for an arena (cached per arena pointer) — called lazily by
// botStep; exposed so a host can warm it up during a menu.
void botEnsureNav(const Arena& arena);

// Create / reset a bot at a spawn point. `id` is the caller's entity id.
void botSpawn(Bot& bot, const Arena& arena, BotDifficulty difficulty, int spawnIndex, int id = 0);
void botFreeze(Bot& bot); // freeze during a countdown (aims, does not move/shoot)
void botRespawn(Bot& bot, const Arena& arena, int spawnIndex);

// Advance one 64 Hz tick. Returns true and fills `shotOrigin`/`shotDir` when the
// bot pulls the trigger this tick (a rail shot along its crosshair).
bool botStep(Bot& bot, const Arena& arena, const BotTarget* targets, int targetCount, float dt,
             Vec3* shotOrigin, Vec3* shotDir);

// Also TRUE once after a bot decides to hear a shot (so the host can route the
// sound); call botHearShot when a gun goes off near a bot.
void botHearShot(Bot& bot, Vec3 origin, Vec3 end, int shooterId);

Vec3 botEye(const Bot& bot);
Vec3 botVel(const Bot& bot);
bool botGrounded(const Bot& bot);
float botYaw(const Bot& bot);
float botPitch(const Bot& bot);
int botEngagedId(const Bot& bot); // -1 when navigating

void botDestroy(Bot& bot);

} // namespace lined
