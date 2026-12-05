// The native client's match state machine: menu → offline deathmatch → menu.
//
// This is the offline "Solo vs Bots" game the site runs: you and up to seven
// bots in free-for-all, first to the frag limit, with the site's weapons
// (railgun, pulse rifle, shotgun, blade and the thrown frag), 100 HP, no regen,
// respawns after a short delay with spawn points chosen away from living
// enemies, and a spawn shield for the local player.
//
// Authority lives here: bots only report where they shoot, and every shot —
// yours or theirs — is resolved through the same weapons module, so damage,
// headshots and kills follow one rule set. The simulation ticks at a fixed
// 64 Hz from an accumulator, like the web client.
#pragma once

#include "arena.h"
#include "bot.h"
#include "player.h"
#include "sfx.h"
#include "weapons.h"

namespace lined {

enum class Screen { Menu, Playing };

// Short kill feed, newest first.
struct KillFeed {
  static constexpr int kMax = 5;
  struct Entry {
    char killer[24] = {};
    char victim[24] = {};
    bool headshot = false;
    float age = 0.0f;
  };
  Entry entries[kMax];
  int count = 0;
  void push(const char* killer, const char* victim, bool headshot);
  void advance(float dt);
};

struct Game {
  // Tuning (src/game/constants.ts).
  static constexpr float kFragLimit = 25.0f;
  static constexpr int kFragLimitInt = 25;
  static constexpr float kRespawnDelay = 1.5f;  // BOT_RESPAWN_DELAY
  static constexpr float kSpawnInvuln = 1.5f;   // LOCAL_RESPAWN_INVULN_SEC
  static constexpr float kFragRecharge = 14.0f; // FRAG_RECHARGE_S
  static constexpr float kPlayerMaxHp = 100.0f;
  static constexpr int kMaxTracers = 48;
  static constexpr float kTracerLife = 0.9f; // RAIL_BEAM_DURATION
  static constexpr float kShotRange = 250.0f;

  Screen screen = Screen::Menu;
  int menuIndex = 0;
  const Arena* arena = nullptr;
  int botCount = 4;
  BotDifficulty difficulty = BotDifficulty::Medium;

  // ── local player ─────────────────────────────────────────────────────────
  Player player;
  int health = 100;
  bool alive = true;
  float respawnTimer = 0.0f;
  float invuln = 0.0f;
  int frags = 0;
  int deaths = 0;
  WeaponId weapon = WeaponId::Rail;
  WeaponId secondary = WeaponId::Rifle;
  float cooldown = 0.0f;
  bool fragReady = true;
  float fragRecharge = 0.0f;

  // ── bots ─────────────────────────────────────────────────────────────────
  Bot bots[kMaxBots];
  int botHealth[kMaxBots] = {};
  bool botAlive[kMaxBots] = {};
  float botRespawn[kMaxBots] = {};
  int botFrags[kMaxBots] = {};
  int botDeaths[kMaxBots] = {};

  // ── effects / match state ────────────────────────────────────────────────
  struct Tracer {
    Vec3 a;
    Vec3 b;
    float live = 0.0f;
    bool hit = false;
    bool enemy = false; // fired by a bot
  };
  Tracer tracers[kMaxTracers];
  int tracerCursor = 0;
  Grenade grenade;
  bool grenadeLive = false;
  float hitMarker = 0.0f;
  float damageFlash = 0.0f;
  KillFeed feed;
  float matchTime = 0.0f;
  bool matchOver = false;
  int winner = -1;
  float endTimer = 0.0f;

  // ── audio ────────────────────────────────────────────────────────────────
  // The match queues procedural sound events as they happen; the host drains
  // this after update() into the mixer (see sfx.h).
  SfxQueue sfx;
  float stepDist = 1.6f;                 // local footstep travel accumulator
  float botStepDist[kMaxBots] = {};      // per-bot footstep accumulators
  bool botWasGrounded[kMaxBots] = {};

  // ── camera / input ───────────────────────────────────────────────────────
  float yaw = 0.0f;
  float pitch = 0.0f;
  float sensitivity = 0.0022f; // radians per mouse pixel
  float tickAccumulator = 0.0f;
  InputState pending; // one-shot presses waiting for the next tick
  int shots = 0;
  int hits = 0;
  bool quitRequested = false;

  // ── lifecycle ────────────────────────────────────────────────────────────
  void begin();
  void menuMove(int delta);        // arena selection (wraps)
  void menuBots(int delta);        // 0..kMaxBots
  void menuDifficulty(int delta);  // easy/medium/hard
  void menuConfirm();              // start the match on the highlighted arena
  void restart();                  // replay the same match
  void backToMenu();

  // ── input ────────────────────────────────────────────────────────────────
  void look(float dxPixels, float dyPixels);
  void shoot();                    // fire the equipped weapon once
  void selectWeapon(int slot);     // 1 = primary, 2 = secondary, 3 = shotgun, 4 = blade
  void cycleWeapon(int delta);
  void throwFrag();
  void update(float dt, const InputState& input);

  // ── queries (HUD) ────────────────────────────────────────────────────────
  const Arena& currentArena() const;
  bool playing() const { return screen == Screen::Playing; }
  int scoreboardSize() const { return 1 + botCount; }
  const char* scoreName(int slot) const;   // 0 = you, 1.. = bots
  int scoreFrags(int slot) const;
  int scoreDeaths(int slot) const;
  bool scoreAlive(int slot) const;
  bool scoreLocal(int slot) const { return slot == 0; }
  const char* difficultyLabel() const;
  const char* weaponLabel() const;
  float weaponCharge() const;      // 0 = just fired … 1 = ready
  int livingBots() const;

 private:
  void tick(const InputState& input);
  void tickBots(float dt);
  void fireCurrent();
  void emitPlayerSfx(float dt);
  void resolvePlayerShot(WeaponId weaponId);
  void damageBot(int index, float amount, int fromSlot, bool headshot);
  void damageLocal(float amount, int fromSlot);
  void killEntity(int victimSlot, int killerSlot, bool headshot);
  void respawnLocal();
  void respawnBotAt(int index);
  void explodeFrag();
  int bestSpawnIndex(int avoidSlot) const;
  int localSlotFromId(int id) const; // id 0 = player, 1.. = bot index + 1
  void collectBodies(int excludeSlot, HitBody* out, int* count) const;
};

} // namespace lined
