// The native match: the solo/offline slice of the web game's rules, with the
// same tunables — FFA / Duel / Team Deathmatch, pre-match countdown, frag
// limits, respawn timers and game-side hit resolution. The renderer and the UI
// read this object; they never mutate it.
//
// Combatant ids are shared with the HUD: 0 is the local player, 1..N are bots.
#pragma once

#include <string>
#include <vector>

#include "../engine/core/data.hpp"
#include "../engine/core/math.hpp"
#include "bot.hpp"
#include "player.hpp"
#include "script_hooks.hpp"
#include "weapon.hpp"

namespace lined {

enum class Mode { Ffa, Duel, Tdm };

const char* modeName(Mode mode);

struct ScoreRow {
  int id = -1;
  std::string name;
  bool local = false;
  int frags = 0;
  int deaths = 0;
  int streak = 0;
  int bestStreak = 0;
  int team = 0;
};

struct KillfeedLine {
  std::string killer;
  std::string victim;
  bool headshot = false;
  bool killerLocal = false;
  float remaining = 0.0f;
  float total = 0.0f;
};

// A live rail beam the renderer draws while `remaining` > 0.
struct RailBeam {
  Vec3 from, to;
  float remaining = 0.0f;
  float total = 0.0f;
  bool headshot = false;
  bool local = false;
};

struct KillcamState {
  bool active = false;
  std::string killer;
  Vec3 position;     // where the killer was
  Vec3 victimPos;     // where you died
  float remaining = 0.0f;
  float total = 0.0f;
};

struct HudSnapshot {
  int frags = 0;
  int deaths = 0;
  int streak = 0;
  int bestStreak = 0;
  float speed = 0.0f;
  float railCooldown = 0.0f;
  float railCooldownTotal = 1.2f;
  float railCharge = 1.0f;
  float dashCooldown = 0.0f;
  float dashCooldownTotal = 2.5f;
  int airJumpsLeft = 1;
  bool boostReady = false;
  bool dead = false;
  bool onGround = false;
  float respawnIn = 0.0f;
  float countdown = 0.0f;
  bool warmup = false;
  bool over = false;
  std::string winner;
  std::string mapName;
  std::string modeLabel;
  int fragLimit = 0;
  int localTeam = -1;
  int teamFrags[2] = {0, 0};
  int shots = 0;
  int hits = 0;
  int headshots = 0;
  float accuracy = 0.0f;  // 0..1, 0 when no shots yet
  std::vector<ScoreRow> scores;
  std::vector<KillfeedLine> killfeed;
};

class LinedGame {
 public:
  LinedGame(const EngineData& data, const std::string& mapId, Mode mode, int botCount,
             const std::string& difficulty);
  void restart();

  // Fixed sim tick (TICK_HZ).
  void step(const InputState& input, float dt);

  // Look is applied per render frame by the client (smooth aim), clamped to
  // PITCH_LIMIT exactly like the browser client.
  void look(float yawDelta, float pitchDelta, float sensitivity, const Tunables& tun);

  const Arena& arena() const { return arena_; }
  const EngineData& data() const { return *data_; }
  // True while the local player is in the match (not waiting on the respawn
  // timer, not watching a killcam, match not over). The script API reports it
  // as Player:IsAlive().
  bool localAlive() const { return respawnTimer_ <= 0.0f && !killcam_.active && !over_; }
  Player& player() { return player_; }
  const Player& player() const { return player_; }
  std::vector<Bot>& bots() { return bots_; }
  const std::vector<Bot>& bots() const { return bots_; }
  const std::vector<RailBeam>& beams() const { return beams_; }
  const KillcamState& killcam() const { return killcam_; }
  const std::string& mapId() const { return mapId_; }
  Mode mode() const { return mode_; }
  float matchClock() const { return matchClock_; }

  HudSnapshot hud() const;

  // ── Script/editor control surface ────────────────────────────────────────
  // `game/` stays script-language agnostic: a runtime implements GameScriptHooks
  // and drives the match only through these calls.
  void setHooks(GameScriptHooks* hooks) { hooks_ = hooks; }
  GameScriptHooks* hooks() const { return hooks_; }
  const std::vector<ScoreRow>& scores() const { return scores_; }
  const ScoreRow* rowFor(int id) const;

  // Fire a combatant's railgun right now (cooldown/alive rules still apply).
  bool fireWeapon(int id);
  // Put a dead combatant back in the match immediately (script "revive").
  bool respawnEntity(int id);
  // Gameplay configuration from a script/editor: 0 restores the mode default.
  void setFragLimitOverride(int limit) { fragLimitOverride_ = limit; }
  int fragLimit() const;

 private:
  Vec3 pickSpawn(const Vec3& awayFrom) const;
  void spawnPlayer(float invuln);
  void handleShot(int shooterId, Railgun& gun, const Vec3& eye, const Vec3& dir);
  void applyDamage(int killerId, int victimId, bool headshot);
  ScoreRow* mutableRow(int id);

  GameScriptHooks* hooks_ = nullptr;
  int fragLimitOverride_ = 0;

  const EngineData* data_ = nullptr;
  Arena arena_;
  std::string mapId_;
  std::string difficulty_ = "medium";
  Mode mode_ = Mode::Ffa;

  Player player_;
  std::vector<Bot> bots_;
  Railgun rail_;

  float matchClock_ = 0.0f;
  float countdown_ = 3.0f;
  bool live_ = false;
  bool over_ = false;
  std::string winner_;

  float respawnTimer_ = 0.0f;
  float invulnTimer_ = 0.0f;
  KillcamState killcam_;

  int shots_ = 0;
  int hits_ = 0;
  int headshots_ = 0;

  std::vector<RailBeam> beams_;
  std::vector<KillfeedLine> killfeed_;
  std::vector<ScoreRow> scores_;
};

}  // namespace lined
