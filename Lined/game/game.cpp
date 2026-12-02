#include "game.hpp"

#include <algorithm>
#include <cmath>

#include "../engine/core/log.hpp"
#include "../engine/physics/collide.hpp"

namespace lined {
namespace {

const char* kBotNames[] = {"Vex", "Kilo", "Rune", "Nyx", "Talon", "Echo", "Wisp", "Juno", "Onyx", "Sable"};

std::string botName(int i) {
  const size_t count = sizeof(kBotNames) / sizeof(kBotNames[0]);
  return std::string(kBotNames[static_cast<size_t>(i) % count]) + std::to_string(i / static_cast<int>(count) + 1);
}

}  // namespace

const char* modeName(Mode mode) {
  switch (mode) {
    case Mode::Ffa: return "Free-for-all";
    case Mode::Duel: return "Duel (1v1)";
    case Mode::Tdm: return "Team Deathmatch";
  }
  return "Free-for-all";
}

LinedGame::LinedGame(const EngineData& data, const std::string& mapId, Mode mode, int botCount,
                     const std::string& difficulty)
    : data_(&data), arena_(data.arena(mapId)), mapId_(mapId), difficulty_(difficulty), mode_(mode),
      player_(data.arena(mapId).spawn) {
  bots_.clear();
  const int count = mode == Mode::Duel ? 1 : std::max(0, std::min(botCount, data.tun.maxPlayers - 1));
  for (int i = 0; i < count; ++i) {
    Bot bot;
    bot.id = i + 1;
    bot.name = botName(i);
    bot.team = mode == Mode::Tdm ? (i % 2 == 0 ? 1 : 0) : 0;
    bot.spawnAt(arena_.spawn, 0.0f);
    bots_.push_back(bot);
  }
  restart();
}

void LinedGame::restart() {
  player_ = Player(arena_.spawn);
  player_.resetMotion();
  player_.health = player_.maxHealth = data_->tun.playerHealth;
  rail_ = Railgun{};
  shots_ = hits_ = headshots_ = 0;
  matchClock_ = 0.0f;
  countdown_ = data_->tun.localWarmupSec;
  live_ = false;
  over_ = false;
  winner_.clear();
  respawnTimer_ = 0.0f;
  invulnTimer_ = 0.0f;
  killcam_ = KillcamState{};
  beams_.clear();
  killfeed_.clear();
  scores_.clear();

  ScoreRow local;
  local.id = 0;
  local.name = "You";
  local.local = true;
  local.team = 0;
  scores_.push_back(local);
    for (Bot& bot : bots_) {
    bot.spawnAt(arena_.spawns.empty()
                    ? arena_.spawn
                    : arena_.spawns[(static_cast<size_t>(bot.id) * 3 + 2) % arena_.spawns.size()],
                0.0f);
    bot.health = bot.maxHealth = data_->tun.botHealth;
    ScoreRow row;
    row.id = bot.id;
    row.name = bot.name;
    row.team = bot.team;
    scores_.push_back(row);
  }
  // Keep the player on the map's own spawn point and spread the bots onto the
  // other hand-placed spots so nobody starts stacked, then arm the grace period.
  spawnPlayer(data_->tun.localRespawnInvulnSec);
  for (Bot& bot : bots_) {
    bot.spawnAt(pickSpawn(player_.pos), 0.0f);
  }
}

Vec3 LinedGame::pickSpawn(const Vec3& awayFrom) const {
  if (arena_.spawns.empty()) return arena_.spawn;
  float best = -1.0f;
  Vec3 bestSpawn = arena_.spawns.front();
  for (const Vec3& s : arena_.spawns) {
    const float d = length(s - awayFrom);
    if (d > best) {
      best = d;
      bestSpawn = s;
    }
  }
  return bestSpawn;
}

void LinedGame::spawnPlayer(float invuln) {
  player_ = Player(arena_.spawn);
  player_.resetMotion();
  player_.health = player_.maxHealth = data_->tun.playerHealth;
  invulnTimer_ = invuln;
  respawnTimer_ = 0.0f;
  killcam_ = KillcamState{};
  if (hooks_) hooks_->onRespawn(0, "You", true);
}

int LinedGame::fragLimit() const {
  if (fragLimitOverride_ > 0) return fragLimitOverride_;
  const Tunables& tun = data_->tun;
  return mode_ == Mode::Duel ? tun.duelFragLimit : (mode_ == Mode::Tdm ? tun.tdmFragLimit : tun.matchFragLimit);
}

bool LinedGame::fireWeapon(int id) {
  if (over_) return false;
  const Tunables& tun = data_->tun;
  if (id == 0) {
    if (respawnTimer_ > 0.0f || killcam_.active || !rail_.ready()) return false;
    const Vec3 eye{player_.pos.x, player_.pos.y + tun.eyeHeight, player_.pos.z};
    const float cp = std::cos(player_.pitch);
    const Vec3 dir{-std::sin(player_.yaw) * cp, std::sin(player_.pitch), -std::cos(player_.yaw) * cp};
    handleShot(0, rail_, eye, dir);
    return true;
  }
  for (Bot& bot : bots_) {
    if (bot.id != id) continue;
    if (!bot.alive || !bot.gun.ready()) return false;
    const Vec3 eye{bot.pos.x, bot.pos.y + tun.botHeight * tun.botEyeFrac, bot.pos.z};
    const float cp = std::cos(bot.pitch);
    const Vec3 dir{-std::sin(bot.yaw) * cp, std::sin(bot.pitch), -std::cos(bot.yaw) * cp};
    handleShot(bot.id, bot.gun, eye, dir);
    return true;
  }
  return false;
}

bool LinedGame::respawnEntity(int id) {
  if (id == 0) {
    spawnPlayer(data_->tun.localRespawnInvulnSec);
    return true;
  }
  for (Bot& bot : bots_) {
    if (bot.id != id) continue;
    bot.spawnAt(pickSpawn(player_.pos), 0.0f);
    bot.health = bot.maxHealth = data_->tun.botHealth;
    if (hooks_) hooks_->onRespawn(bot.id, bot.name, false);
    return true;
  }
  return false;
}

void LinedGame::look(float yawDelta, float pitchDelta, float sensitivity, const Tunables& tun) {
  player_.yaw -= yawDelta * sensitivity;
  player_.pitch = clampf(player_.pitch - pitchDelta * sensitivity, -tun.pitchLimit, tun.pitchLimit);
  while (player_.yaw > kPi) player_.yaw -= kTau;
  while (player_.yaw < -kPi) player_.yaw += kTau;
}

ScoreRow* LinedGame::mutableRow(int id) {
  for (ScoreRow& row : scores_) {
    if (row.id == id) return &row;
  }
  return nullptr;
}

const ScoreRow* LinedGame::rowFor(int id) const {
  for (const ScoreRow& row : scores_) {
    if (row.id == id) return &row;
  }
  return nullptr;
}

void LinedGame::step(const InputState& input, float dt) {
  const Tunables& tun = data_->tun;
  const float limit = static_cast<float>(fragLimit());
  // Scripts tick first so they can act on this exact step (aim, fire, move).
  if (hooks_) hooks_->onTick(dt);

  for (auto it = killfeed_.begin(); it != killfeed_.end();) {
    it->remaining -= dt;
    it = it->remaining <= 0.0f ? killfeed_.erase(it) : it + 1;
  }
  for (auto it = beams_.begin(); it != beams_.end();) {
    it->remaining -= dt;
    it = it->remaining <= 0.0f ? beams_.erase(it) : it + 1;
  }
  if (killcam_.active) {
    killcam_.remaining -= dt;
    if (killcam_.remaining <= 0.0f) killcam_.active = false;
  }
  if (invulnTimer_ > 0.0f) invulnTimer_ = std::max(0.0f, invulnTimer_ - dt);
  if (respawnTimer_ > 0.0f) {
    respawnTimer_ = std::max(0.0f, respawnTimer_ - dt);
    if (respawnTimer_ == 0.0f) spawnPlayer(tun.localRespawnInvulnSec);
  }
  rail_.update(dt, tun.railCooldown);

  if (over_) return;

  const BotSkill skill = data_->skills.count(difficulty_) ? data_->skills.at(difficulty_) : BotSkill{};

  // Pre-match countdown: everyone can look, no one can move or shoot yet.
  if (!live_) {
    countdown_ -= dt;
    if (countdown_ <= 0.0f) {
      countdown_ = 0.0f;
      live_ = true;
      invulnTimer_ = std::max(invulnTimer_, tun.localRespawnInvulnSec);
      if (hooks_) hooks_->onGameStart();
    }
    for (Bot& bot : bots_) {
      bot.step(skill, dt, arena_, tun, {}, true);
    }
    return;
  }

  matchClock_ += dt;
  const bool playerAlive = respawnTimer_ <= 0.0f && !killcam_.active;

  if (playerAlive) {
    player_.step(input, dt, arena_, tun);
    if (player_.didBoost) {
      beams_.push_back(RailBeam{player_.boostContact, player_.boostContact + Vec3{0.0f, -0.08f, 0.0f},
                                tun.railBeamDuration * 0.4f, tun.railBeamDuration * 0.4f, false, true});
      player_.didBoost = false;
    }
  }
  if (playerAlive && input.firePressed && rail_.ready()) {
    const Vec3 eye{player_.pos.x, player_.pos.y + tun.eyeHeight, player_.pos.z};
    const float cp = std::cos(player_.pitch);
    const Vec3 dir{-std::sin(player_.yaw) * cp, std::sin(player_.pitch), -std::cos(player_.yaw) * cp};
    handleShot(0, rail_, eye, dir);
  }

  // Every bot perceives every other combatant (bot-vs-bot duels happen).
  std::vector<TargetView> views;
  views.reserve(bots_.size() + 1);
  const Vec3 playerEye{player_.pos.x, player_.pos.y + tun.eyeHeight, player_.pos.z};
  for (Bot& bot : bots_) {
    if (!bot.alive) {
      bot.step(skill, dt, arena_, tun, {}, false);
      if (bot.respawnTimer <= 0.0f) {
        bot.spawnAt(pickSpawn(player_.pos), 0.0f);
        bot.health = bot.maxHealth = tun.botHealth;
        if (hooks_) hooks_->onRespawn(bot.id, bot.name, false);
      }
      continue;
    }
    views.clear();
    TargetView self;
    self.id = 0;
    self.pos = player_.pos;
    self.vel = player_.vel;
    self.eye = playerEye;
    self.alive = playerAlive;
    self.visible = playerAlive && clearLine(Vec3{bot.pos.x, bot.pos.y + tun.botHeight * tun.botEyeFrac, bot.pos.z},
                                            playerEye, arena_.boxes);
    views.push_back(self);
    for (const Bot& other : bots_) {
      if (other.id == bot.id || !other.alive) continue;
      TargetView view;
      view.id = other.id;
      view.pos = other.pos;
      view.vel = other.vel;
      view.eye = Vec3{other.pos.x, other.pos.y + tun.botHeight * tun.botEyeFrac, other.pos.z};
      view.alive = other.invulnTimer <= 0.0f;
      view.visible = clearLine(Vec3{bot.pos.x, bot.pos.y + tun.botHeight * tun.botEyeFrac, bot.pos.z}, view.eye,
                               arena_.boxes);
      views.push_back(view);
    }
    bot.step(skill, dt, arena_, tun, views, false);
    if (bot.wantsFire && bot.gun.ready()) {
      const Vec3 eye{bot.pos.x, bot.pos.y + tun.botHeight * tun.botEyeFrac, bot.pos.z};
      const float cp = std::cos(bot.pitch);
      const Vec3 dir{-std::sin(bot.yaw) * cp, std::sin(bot.pitch), -std::cos(bot.yaw) * cp};
      handleShot(bot.id, bot.gun, eye, dir);
    }
  }

  // Match over (the web server decides this; game-side here).
  if (mode_ == Mode::Tdm) {
    int teamFrags[2] = {0, 0};
    for (const ScoreRow& row : scores_) teamFrags[row.team == 0 ? 0 : 1] += row.frags;
    for (int t = 0; t < 2; ++t) {
      if (teamFrags[t] >= limit) {
        over_ = true;
        winner_ = t == 0 ? "Red" : "Blue";
        break;
      }
    }
  } else {
    for (const ScoreRow& row : scores_) {
      if (row.frags >= limit) {
        over_ = true;
        winner_ = row.name;
        break;
      }
    }
  }
  if (over_ && hooks_) hooks_->onMatchEnd(winner_);
}

void LinedGame::handleShot(int shooterId, Railgun& gun, const Vec3& eye, const Vec3& dir) {
  const Tunables& tun = data_->tun;
  std::vector<HitTarget> targets;
  targets.reserve(bots_.size() + 1);
  if (shooterId != 0 && respawnTimer_ <= 0.0f && !killcam_.active && invulnTimer_ <= 0.0f) {
    HitTarget target;
    target.id = 0;
    target.base = player_.pos;
    target.radius = tun.playerRadius;
    target.height = tun.playerHeight;
    targets.push_back(target);
  }
  for (const Bot& bot : bots_) {
    if (bot.id == shooterId || !bot.alive || bot.invulnTimer > 0.0f) continue;
    HitTarget target;
    target.id = bot.id;
    target.base = bot.pos;
    target.radius = tun.botRadius;
    target.height = tun.botHeight;
    targets.push_back(target);
  }

  const RailShot shot = gun.fire(eye, dir, arena_, targets, tun, false);
  if (!shot.fired) return;
  beams_.push_back(RailBeam{shot.origin, shot.hitPoint, tun.railBeamDuration, tun.railBeamDuration,
                            shot.headshot, shooterId == 0});
  if (shooterId == 0) {
    ++shots_;
    if (shot.victim >= 0) {
      ++hits_;
      if (shot.headshot) ++headshots_;
    }
  }
  if (shot.victim >= 0) applyDamage(shooterId, shot.victim, shot.headshot);
}

void LinedGame::applyDamage(int killerId, int victimId, bool headshot) {
  const Tunables& tun = data_->tun;

  // Health first: the rail deals a full bar by default (still one-shot), but a
  // script/editor can give an actor more health so a hit only wounds it.
  float* health = nullptr;
  float* maxHealth = nullptr;
  std::string damagedName = "?";
  if (victimId == 0) {
    health = &player_.health;
    maxHealth = &player_.maxHealth;
    damagedName = "You";
  } else {
    for (Bot& bot : bots_) {
      if (bot.id != victimId) continue;
      health = &bot.health;
      maxHealth = &bot.maxHealth;
      damagedName = bot.name;
      break;
    }
  }
  if (!health || !maxHealth) return;
  if (*health > *maxHealth) *health = *maxHealth;
  // Headshots are a medal in the browser game, not extra damage: the rail deals
  // a full bar either way, so this stays one-shot unless a script raises health.
  *health -= tun.railDamage;
  if (*health > 0.0f) {
    LINED_INFO("%s hit %s for %.0f — %.0f hp left", mutableRow(killerId) ? mutableRow(killerId)->name.c_str() : "?",
               damagedName.c_str(), static_cast<double>(tun.railDamage), static_cast<double>(*health));
    return;
  }
  *health = 0.0f;

  ScoreRow* killer = mutableRow(killerId);
  ScoreRow* victim = mutableRow(victimId);
  if (killer) {
    killer->frags += 1;
    killer->streak += 1;
    killer->bestStreak = std::max(killer->bestStreak, killer->streak);
  }
  if (victim) {
    victim->deaths += 1;
    victim->streak = 0;
  }
  const std::string killerName = killer ? killer->name : "?";
  const std::string victimName = victim ? victim->name : "?";

  KillfeedLine line;
  line.killer = killerName;
  line.victim = victimName;
  line.headshot = headshot;
  line.killerLocal = killerId == 0;
  line.remaining = 5.0f;
  line.total = 5.0f;
  killfeed_.push_back(std::move(line));
  if (killfeed_.size() > 6) killfeed_.erase(killfeed_.begin());

  if (victimId == 0) {
    respawnTimer_ = 1.25f;
    killcam_.active = true;
    killcam_.killer = killerName;
    killcam_.position = player_.pos;
    killcam_.victimPos = player_.pos;
    for (const Bot& bot : bots_) {
      if (bot.id == killerId) {
        killcam_.position = bot.pos;
        break;
      }
    }
    killcam_.total = 2.4f;
    killcam_.remaining = 2.4f;
    player_.didBoost = false;
    beams_.clear();
    player_.health = 0.0f;
  } else {
    for (Bot& bot : bots_) {
      if (bot.id != victimId) continue;
      bot.alive = false;
      bot.health = 0.0f;
      bot.respawnTimer = tun.botRespawnDelay;
      bot.vel = Vec3{};
      bot.wantsFire = false;
      break;
    }
  }
  if (hooks_) hooks_->onFrag(killerId, killerName, victimId, victimName, headshot);
}

HudSnapshot LinedGame::hud() const {
  const Tunables& tun = data_->tun;
  HudSnapshot hud;
  hud.mapName = arena_.name.empty() ? mapId_ : arena_.name;
  hud.modeLabel = modeName(mode_);
  hud.fragLimit = fragLimit();
  hud.speed = lengthXZ(player_.vel);
  hud.railCooldown = rail_.cooldownTimer;
  hud.railCooldownTotal = tun.railCooldown;
  hud.railCharge = rail_.charge(tun.railCooldown);
  hud.dashCooldown = player_.dashCooldown;
  hud.dashCooldownTotal = tun.dashCooldown;
  hud.airJumpsLeft = player_.airJumpsLeft;
  hud.boostReady = player_.boostInRange && player_.boostCooldown <= 0.0f;
  hud.dead = respawnTimer_ > 0.0f || killcam_.active;
  hud.respawnIn = respawnTimer_;
  hud.onGround = player_.onGround;
  hud.countdown = countdown_;
  hud.warmup = !live_;
  hud.over = over_;
  hud.winner = winner_;
  hud.localTeam = mode_ == Mode::Tdm ? 0 : -1;
  hud.shots = shots_;
  hud.hits = hits_;
  hud.headshots = headshots_;
  hud.accuracy = shots_ > 0 ? static_cast<float>(hits_) / static_cast<float>(shots_) : 0.0f;
  hud.scores = scores_;
  hud.killfeed = killfeed_;
  for (const ScoreRow& row : scores_) {
    if (row.local) {
      hud.frags = row.frags;
      hud.deaths = row.deaths;
      hud.streak = row.streak;
      hud.bestStreak = row.bestStreak;
    }
    if (mode_ == Mode::Tdm && row.team >= 0 && row.team < 2) hud.teamFrags[row.team] += row.frags;
  }
  return hud;
}

}  // namespace lined
