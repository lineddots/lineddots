#include "game.h"

#include "botnav.h"
#include "raycast.h"

#include <cmath>
#include <cstdio>
#include <cstring>

namespace lined {
namespace {

constexpr float kPitchLimit = 1.5533f; // ~89 degrees
constexpr float kKillFeedLife = 5.5f;
constexpr float kFootstepStride = 3.2f; // src/game/sfx/motion-tracker.ts
const char* const kBotNames[kMaxBots] = {"BOT 1", "BOT 2", "BOT 3", "BOT 4",
                                         "BOT 5", "BOT 6", "BOT 7"};
const char* const kDifficultyLabels[3] = {"EASY", "MEDIUM", "HARD"};

} // namespace

// ------------------------------------------------------------------ feed ---

void KillFeed::push(const char* killer, const char* victim, bool headshot) {
  for (int i = kMax - 1; i > 0; --i) entries[i] = entries[i - 1];
  std::snprintf(entries[0].killer, sizeof(entries[0].killer), "%s", killer);
  std::snprintf(entries[0].victim, sizeof(entries[0].victim), "%s", victim);
  entries[0].headshot = headshot;
  entries[0].age = 0.0f;
  if (count < kMax) ++count;
}

void KillFeed::advance(float dt) {
  int kept = 0;
  for (int i = 0; i < count; ++i) {
    entries[i].age += dt;
    if (entries[i].age < kKillFeedLife) {
      if (kept != i) entries[kept] = entries[i];
      ++kept;
    }
  }
  count = kept;
}

// -------------------------------------------------------------- lifecycle ---

void Game::begin() {
  menuIndex = 0;
  arena = &arenaAt(0);
  screen = Screen::Menu;
  botCount = 4;
  difficulty = BotDifficulty::Medium;
  yaw = 0.0f;
  pitch = 0.0f;
  shots = 0;
  hits = 0;
  for (Tracer& t : tracers) t = Tracer{};
  for (Bot& b : bots) b.brain = nullptr;
  sfx.clear();
}

void Game::menuMove(int delta) {
  const int n = arenaCount();
  if (n <= 0) return;
  menuIndex = ((menuIndex + delta) % n + n) % n;
  arena = &arenaAt(menuIndex);
}

void Game::menuBots(int delta) {
  botCount += delta;
  if (botCount < 0) botCount = 0;
  if (botCount > kMaxBots) botCount = kMaxBots;
}

void Game::menuDifficulty(int delta) {
  int d = static_cast<int>(difficulty) + delta;
  d = ((d % 3) + 3) % 3;
  difficulty = static_cast<BotDifficulty>(d);
}

const char* Game::difficultyLabel() const {
  return kDifficultyLabels[static_cast<int>(difficulty)];
}

void Game::menuConfirm() {
  if (!arena) arena = &arenaAt(menuIndex);
  restart();
}

void Game::restart() {
  if (!arena) arena = &arenaAt(menuIndex);
  // The nav graph is per arena and cached; build it while the match loads.
  botEnsureNav(*arena);

  for (Bot& b : bots) {
    if (b.brain) botDestroy(b);
  }

  frags = 0;
  deaths = 0;
  health = 100;
  alive = true;
  respawnTimer = 0.0f;
  invuln = kSpawnInvuln;
  cooldown = 0.0f;
  fragReady = true;
  fragRecharge = 0.0f;
  weapon = WeaponId::Rail;
  secondary = WeaponId::Rifle;
  player = Player{};
  playerSpawn(player, *arena, bestSpawnIndex(0));
  yaw = 0.0f;
  pitch = 0.0f;

  for (int i = 0; i < kMaxBots; ++i) {
    botHealth[i] = static_cast<int>(kPlayerMaxHp);
    botAlive[i] = i < botCount;
    botRespawn[i] = 0.0f;
    botFrags[i] = 0;
    botDeaths[i] = 0;
    if (i < botCount) {
      botSpawn(bots[i], *arena, difficulty, bestSpawnIndex(i + 1), i + 1);
    }
  }

  grenade = Grenade{};
  grenadeLive = false;
  hitMarker = 0.0f;
  damageFlash = 0.0f;
  feed = KillFeed{};
  matchTime = 0.0f;
  matchOver = false;
  winner = -1;
  endTimer = 0.0f;
  tickAccumulator = 0.0f;
  pending = InputState{};
  for (Tracer& t : tracers) t = Tracer{};
  tracerCursor = 0;
  sfx.clear();
  stepDist = kFootstepStride * 0.5f;
  for (int i = 0; i < kMaxBots; ++i) {
    botStepDist[i] = 0.0f;
    botWasGrounded[i] = false;
  }
  screen = Screen::Playing;
}

void Game::backToMenu() {
  for (Bot& b : bots) {
    if (b.brain) botDestroy(b);
  }
  screen = Screen::Menu;
  arena = &arenaAt(menuIndex);
  tickAccumulator = 0.0f;
  pending = InputState{};
  grenadeLive = false;
  sfx.clear();
}

const Arena& Game::currentArena() const {
  if (arena) return *arena;
  return arenaAt(menuIndex);
}

// ------------------------------------------------------------------ input ---

void Game::look(float dxPixels, float dyPixels) {
  yaw += dxPixels * sensitivity;
  pitch -= dyPixels * sensitivity;
  if (yaw > 3.14159265f * 4.0f) yaw -= 3.14159265f * 4.0f;
  if (yaw < -3.14159265f * 4.0f) yaw += 3.14159265f * 4.0f;
  pitch = clampf(pitch, -kPitchLimit, kPitchLimit);
}

const char* Game::weaponLabel() const { return weaponName(weapon); }

float Game::weaponCharge() const {
  const WeaponStats& st = weaponStats(weapon);
  if (st.cooldown <= 0.0f) return 1.0f;
  return clampf(1.0f - cooldown / st.cooldown, 0.0f, 1.0f);
}

void Game::selectWeapon(int slot) {
  switch (slot) {
    case 1: weapon = WeaponId::Rail; break;
    case 2: weapon = secondary; break;
    case 3: weapon = WeaponId::Shotgun; break;
    case 4: weapon = WeaponId::Blade; break;
    default: return;
  }
  // Switching cancels the old gun's lockout, like the site's slot swap.
  cooldown = 0.0f;
}

void Game::cycleWeapon(int delta) {
  static const WeaponId order[4] = {WeaponId::Rail, WeaponId::Rifle, WeaponId::Shotgun,
                                    WeaponId::Blade};
  int found = 0;
  for (int i = 0; i < 4; ++i) {
    if (order[i] == weapon) found = i;
  }
  found = ((found + delta) % 4 + 4) % 4;
  weapon = order[found];
  cooldown = 0.0f;
}

void Game::shoot() {
  if (screen != Screen::Playing || matchOver || !alive) return;
  if (cooldown > 0.0f) return;
  fireCurrent();
}

void Game::throwFrag() {
  if (screen != Screen::Playing || matchOver || !alive || !fragReady) return;
  grenadeThrow(grenade, playerEye(player), dirFromAngles(yaw, pitch));
  grenadeLive = true;
  fragReady = false;
  fragRecharge = kFragRecharge;
  // The web client plays its shot cue for a throw (game.ts throwGrenade).
  SfxEvent throwSfx;
  throwSfx.id = SfxId::RailShot;
  throwSfx.volume = 0.45f;
  sfx.push(throwSfx);
}

// ------------------------------------------------------------------- shots ---

void Game::collectBodies(int excludeSlot, HitBody* out, int* count) const {
  int n = 0;
  for (int slot = 0; slot < scoreboardSize(); ++slot) {
    if (slot == excludeSlot) continue;
    if (!scoreAlive(slot)) continue;
    HitBody& b = out[n];
    b.id = slot;
    b.pos = player.pos;
    if (slot > 0) {
      b.pos = botEye(bots[slot - 1]);
      b.pos.y -= kBotHeight * kBotEyeFrac; // back to feet
    }
    b.radius = (slot == 0) ? kPlayerRadius : kBotRadius;
    b.height = (slot == 0) ? kPlayerHeight : kBotHeight;
    b.alive = true;
    ++n;
  }
  *count = n;
}

void Game::fireCurrent() {
  const WeaponStats& st = weaponStats(weapon);
  cooldown = st.cooldown;
  ++shots;

  const Vec3 eye = playerEye(player);
  const Vec3 dir = dirFromAngles(yaw, pitch);
  HitBody bodies[kMaxBots + 1];
  int bodyCount = 0;
  collectBodies(0, bodies, &bodyCount);

  if (weapon == WeaponId::Shotgun) {
    Vec3 dirs[kShotgunPellets];
    const int n = shotgunDirections(dir, dirs);
    bool anyHit = false;
    for (int i = 0; i < n; ++i) {
      const ShotResult r = fireGun(*arena, eye, dirs[i], WeaponId::Shotgun, bodies, bodyCount);
      const bool hit = r.body >= 0;
      anyHit = anyHit || hit;
      Tracer& t = tracers[tracerCursor];
      tracerCursor = (tracerCursor + 1) % kMaxTracers;
      t.a = eye;
      t.b = r.end;
      t.live = kTracerLife * 0.45f;
      t.hit = hit;
      t.enemy = false;
      if (hit) {
        const float dmg = r.headshot ? st.headshotDamage : st.damage;
        damageBot(r.body - 1, dmg, 0, r.headshot);
      }
    }
    if (anyHit) ++hits;
  } else {
    const ShotResult r = fireGun(*arena, eye, dir, weapon, bodies, bodyCount);
    Tracer& t = tracers[tracerCursor];
    tracerCursor = (tracerCursor + 1) % kMaxTracers;
    t.a = eye;
    t.b = r.end;
    t.live = kTracerLife;
    t.hit = r.body >= 0;
    t.enemy = false;
    if (r.body >= 0) {
      const float dmg = r.headshot ? st.headshotDamage : st.damage;
      damageBot(r.body - 1, dmg, 0, r.headshot);
      ++hits;
    }
  }

  // Bots hear the shot (the web client routes gunfire to their hearing).
  // Sound: your own gun is a full, centred discharge at the web's 0.55 level
  // (0.3 for the blade's swing).
  SfxEvent fireSfx;
  fireSfx.id = SfxId::RailShot;
  fireSfx.volume = (weapon == WeaponId::Blade) ? 0.3f : 0.55f;
  sfx.push(fireSfx);

  const Vec3 end = eye + dir * st.range;
  for (int i = 0; i < botCount; ++i) {
    if (botAlive[i]) botHearShot(bots[i], eye, end, 0);
  }
}

void Game::damageBot(int index, float amount, int fromSlot, bool headshot) {
  if (index < 0 || index >= botCount || !botAlive[index]) return;
  botHealth[index] -= static_cast<int>(std::lround(amount));
  hitMarker = headshot ? 0.34f : 0.22f;
  if (fromSlot == 0) { // your hit confirm (bots shooting bots stay silent)
    SfxEvent tick;
    tick.id = SfxId::HitTick;
    tick.headshot = headshot;
    sfx.push(tick);
  }
  if (botHealth[index] <= 0) {
    botHealth[index] = 0;
    killEntity(index + 1, fromSlot, headshot);
  }
}

void Game::damageLocal(float amount, int fromSlot) {
  if (!alive || matchOver) return;
  if (invuln > 0.0f) return;
  health -= static_cast<int>(std::lround(amount));
  damageFlash = clampf(damageFlash + 0.35f + amount / 120.0f, 0.0f, 1.0f);
  if (health <= 0) {
    health = 0;
    killEntity(0, fromSlot, false);
  }
}

void Game::killEntity(int victimSlot, int killerSlot, bool headshot) {
  const char* killerName = (killerSlot == 0) ? "YOU" : scoreName(killerSlot);
  const char* victimName = (victimSlot == 0) ? "YOU" : scoreName(victimSlot);

  if (killerSlot != victimSlot) {
    if (killerSlot == 0) {
      ++frags;
    } else if (killerSlot > 0 && killerSlot <= botCount) {
      ++botFrags[killerSlot - 1];
    }
  }

  if (victimSlot == 0) {
    alive = false;
    respawnTimer = kRespawnDelay;
    ++deaths;
    damageFlash = 1.0f;
    player.vel = {};
  } else {
    const int i = victimSlot - 1;
    botAlive[i] = false;
    botRespawn[i] = kRespawnDelay;
    ++botDeaths[i];
    if (bots[i].brain) botFreeze(bots[i]);
  }

  feed.push(killerName, victimName, headshot);

  // Sound: your frag bursts centred, someone else's at the body, your own
  // death as the muffled power-down (weapon-sfx.ts gib/death).
  {
    SfxEvent e;
    if (victimSlot == 0) {
      e.id = SfxId::Death;
    } else {
      Vec3 at = botEye(bots[victimSlot - 1]);
      at.y += kBotHeight * (0.6f - kBotEyeFrac);
      e.pos = at;
      e.headshot = headshot;
      e.id = (killerSlot == 0) ? SfxId::KillGib : SfxId::KillGibAt;
      e.volume = (killerSlot == 0) ? 1.0f : 0.6f;
    }
    sfx.push(e);
  }

  const int killerScore = (killerSlot == 0) ? frags
                                            : (killerSlot > 0 && killerSlot <= botCount
                                                   ? botFrags[killerSlot - 1]
                                                   : 0);
  if (!matchOver && killerScore >= kFragLimitInt) {
    matchOver = true;
    winner = killerSlot;
    endTimer = 0.0f;
  }
  if (victimSlot == 0) hitMarker = 0.0f;
}

int Game::bestSpawnIndex(int avoidSlot) const {
  const int n = arena->spawnCount;
  if (n <= 0) return 0;
  int best = 0;
  float bestScore = -1.0f;
  for (int i = 0; i < n; ++i) {
    const float* s = arena->spawns + i * 3;
    const Vec3 spot = {s[0], s[1], s[2]};
    float nearest = 1e9f;
    for (int slot = 0; slot < scoreboardSize(); ++slot) {
      if (slot == avoidSlot || !scoreAlive(slot) || slot >= 1 + botCount) continue;
      Vec3 other = player.pos;
      if (slot > 0) {
        other = botEye(bots[slot - 1]);
        other.y -= kBotHeight * kBotEyeFrac;
      }
      const float d = length(spot - other);
      nearest = std::fmin(nearest, d);
    }
    if (nearest > bestScore) {
      bestScore = nearest;
      best = i;
    }
  }
  return best;
}

void Game::respawnLocal() {
  alive = true;
  health = 100;
  invuln = kSpawnInvuln;
  respawnTimer = 0.0f;
  player = Player{};
  playerSpawn(player, *arena, bestSpawnIndex(0));
  yaw = 0.0f;
  pitch = 0.0f;
  cooldown = 0.0f;
}

void Game::respawnBotAt(int index) {
  if (bots[index].brain) botDestroy(bots[index]);
  botSpawn(bots[index], *arena, difficulty, bestSpawnIndex(index + 1), index + 1);
  botHealth[index] = static_cast<int>(kPlayerMaxHp);
  botAlive[index] = true;
  botRespawn[index] = 0.0f;
  botWasGrounded[index] = false;
  botStepDist[index] = 0.0f;
}

void Game::explodeFrag() {
  grenadeLive = false;
  const Vec3 center = grenade.pos;
  SfxEvent blast;
  blast.id = SfxId::Explosion;
  blast.pos = center;
  sfx.push(blast);
  for (int i = 0; i < botCount; ++i) {
    if (!botAlive[i]) continue;
    Vec3 feet = botEye(bots[i]);
    feet.y -= kBotHeight * kBotEyeFrac;
    const Vec3 chest = {feet.x, feet.y + kBotHeight * 0.62f, feet.z};
    const float d = length(chest - center);
    const float dmg = fragDamage(d);
    if (dmg <= 0.0f) continue;
    // Blast needs a line: a frag behind a wall does not hurt through it.
    const RayHit los = castRay(*arena, center, normalize(chest - center), d);
    if (los.hit && los.t < d - 0.15f) continue;
    damageBot(i, dmg, 0, false);
  }
}

// -------------------------------------------------------------------- tick ---

void Game::tickBots(float dt) {
  for (int i = 0; i < botCount; ++i) {
    if (!botAlive[i]) continue;

    BotTarget targets[kMaxBots + 1];
    int count = 0;
    for (int slot = 0; slot < scoreboardSize(); ++slot) {
      if (slot == i + 1 || !scoreAlive(slot)) continue;
      BotTarget& t = targets[count];
      t.id = slot;
      t.pos = player.pos;
      if (slot > 0) {
        t.pos = botEye(bots[slot - 1]);
        t.pos.y -= kBotHeight * kBotEyeFrac;
      }
      t.radius = (slot == 0) ? kPlayerRadius : kBotRadius;
      t.height = (slot == 0) ? kPlayerHeight : kBotHeight;
      t.team = 0;
      t.alive = true;
      ++count;
    }

    const Vec3 prevVel = botVel(bots[i]);
    const bool wasGrounded = botGrounded(bots[i]);

    Vec3 from;
    Vec3 dir;
    const bool fired = botStep(bots[i], *arena, targets, count, dt, &from, &dir);

    // Bot movement audio, driven by its own simulated motion: landings, jumps
    // and footfalls at its feet (the web's remoteMove, motion-tracker.ts).
    {
      const Vec3 vel = botVel(bots[i]);
      const bool grounded = botGrounded(bots[i]);
      Vec3 feet = botEye(bots[i]);
      feet.y -= kBotHeight * kBotEyeFrac;
      auto emit = [&](SfxId id, float amount = 0.0f) {
        SfxEvent e;
        e.id = id;
        e.pos = feet;
        e.amount = amount;
        sfx.push(e);
      };
      if (grounded && !wasGrounded) {
        emit(SfxId::RemoteLand, std::fmax(4.0f, -prevVel.y));
        botStepDist[i] = kFootstepStride * 0.5f;
      } else if (!grounded && wasGrounded) {
        emit(SfxId::RemoteJump);
      }
      const float hs = std::sqrt(vel.x * vel.x + vel.z * vel.z);
      if (grounded && hs > 1.5f) {
        botStepDist[i] += hs * dt;
        if (botStepDist[i] >= kFootstepStride) {
          botStepDist[i] -= kFootstepStride;
          emit(SfxId::RemoteStep, hs);
        }
      } else if (!grounded) {
        botStepDist[i] = kFootstepStride * 0.5f;
      }
      botWasGrounded[i] = grounded;
    }
    if (!fired) continue;

    // Another combatant's rail, positional at its muzzle.
    {
      SfxEvent e;
      e.id = SfxId::RailShotAt;
      e.pos = from;
      e.volume = 0.5f;
      sfx.push(e);
    }

    HitBody bodies[kMaxBots + 1];
    int bodyCount = 0;
    collectBodies(i + 1, bodies, &bodyCount);
    const ShotResult r = fireGun(*arena, from, dir, WeaponId::Rail, bodies, bodyCount);

    Tracer& tr = tracers[tracerCursor];
    tracerCursor = (tracerCursor + 1) % kMaxTracers;
    tr.a = from;
    tr.b = r.end;
    tr.live = kTracerLife;
    tr.hit = r.body >= 0;
    tr.enemy = true;

    if (r.body >= 0) {
      const WeaponStats& rail = weaponStats(WeaponId::Rail);
      const float dmg = r.headshot ? rail.headshotDamage : rail.damage;
      if (r.body == 0) {
        damageLocal(dmg, i + 1);
      } else {
        damageBot(r.body - 1, dmg, i + 1, r.headshot);
      }
    }

    for (int j = 0; j < botCount; ++j) {
      if (j != i && botAlive[j]) botHearShot(bots[j], from, r.end, i + 1);
    }
  }
}

void Game::tick(const InputState& input) {
  const float dt = kTickDt;

  if (matchOver) {
    endTimer += dt;
    return;
  }
  matchTime += dt;

  if (alive) {
    playerStep(player, input, yaw, pitch, *arena, dt);
    emitPlayerSfx(dt);
    // Held fire still respects the gun's lockout, like the web's trigger: the
    // rail's 1.2 s cadence is what its shot sound is written for.
    if (input.fire && cooldown <= 0.0f) fireCurrent();
  } else {
    respawnTimer -= dt;
    if (respawnTimer <= 0.0f) respawnLocal();
  }

  if (invuln > 0.0f) invuln = std::fmax(0.0f, invuln - dt);
  if (cooldown > 0.0f) cooldown = std::fmax(0.0f, cooldown - dt);
  if (!fragReady) {
    fragRecharge -= dt;
    if (fragRecharge <= 0.0f) fragReady = true;
  }

  tickBots(dt);

  for (int i = 0; i < botCount; ++i) {
    if (botAlive[i]) continue;
    botRespawn[i] -= dt;
    if (botRespawn[i] <= 0.0f) respawnBotAt(i);
  }

  if (grenadeLive) {
    grenadeStep(grenade, *arena, dt);
    if (!grenade.live || grenade.fuse <= 0.0f) explodeFrag();
  }
}

// Local movement audio, driven by the Player's per-step events (game.ts
// movementSfx): jumps/landings/dash once each, footsteps per 3.2 m travelled,
// and no footstep cadence mid-dash or mid-slide (the whoosh covers those).
void Game::emitPlayerSfx(float dt) {
  const Player::Events& e = player.events;
  auto emit = [&](SfxId id, float amount = 0.0f) {
    SfxEvent ev;
    ev.id = id;
    ev.amount = amount;
    sfx.push(ev);
  };
  if (e.boosted) {
    emit(SfxId::Boost);
  } else if (e.wallJumped) {
    emit(SfxId::WallJump);
  } else if (e.airJumped) {
    emit(SfxId::AirJump);
  } else if (e.jumped) {
    emit(SfxId::Jump);
  }
  if (e.dashed) emit(SfxId::Dash);
  // A slide reuses the dash whoosh, centred, like the web client.
  if (e.slid) emit(SfxId::Slide);
  if (e.landed) {
    emit(SfxId::Land, e.impactSpeed);
    stepDist = kFootstepStride * 0.5f;
  }

  const float hs = std::sqrt(player.vel.x * player.vel.x + player.vel.z * player.vel.z);
  if (player.onGround && player.dashTimer <= 0.0f && player.slideTimer <= 0.0f && hs > 1.5f) {
    stepDist += hs * dt;
    if (stepDist >= kFootstepStride) {
      stepDist -= kFootstepStride;
      emit(SfxId::Step, hs);
    }
  } else if (!player.onGround) {
    stepDist = kFootstepStride * 0.5f;
  }
}

void Game::update(float dt, const InputState& input) {
  for (Tracer& t : tracers) {
    if (t.live > 0.0f) t.live = std::fmax(0.0f, t.live - dt);
  }
  hitMarker = std::fmax(0.0f, hitMarker - dt);
  damageFlash = std::fmax(0.0f, damageFlash - dt * 1.4f);
  feed.advance(dt);

  if (screen != Screen::Playing) return;

  if (input.weaponSlot > 0) selectWeapon(input.weaponSlot);
  if (input.fragPressed) throwFrag();
  if (matchOver && (input.jumpPressed || input.fire)) {
    restart();
    return;
  }

  pending.jumpPressed = pending.jumpPressed || input.jumpPressed;
  pending.crouchPressed = pending.crouchPressed || input.crouchPressed;
  pending.dashPressed = pending.dashPressed || input.dashPressed;
  pending.boostPressed = pending.boostPressed || input.boostPressed;

  tickAccumulator += dt;
  int steps = 0;
  while (tickAccumulator >= kTickDt && steps < 5) {
    InputState stepInput = input;
    stepInput.jumpPressed = pending.jumpPressed;
    stepInput.crouchPressed = pending.crouchPressed;
    stepInput.dashPressed = pending.dashPressed;
    stepInput.boostPressed = pending.boostPressed;
    tick(stepInput);
    pending = InputState{};
    tickAccumulator -= kTickDt;
    ++steps;
  }
  if (steps == 5) tickAccumulator = 0.0f;
}

// ----------------------------------------------------------------- queries ---

const char* Game::scoreName(int slot) const {
  if (slot <= 0) return "YOU";
  const int i = slot - 1;
  return (i >= 0 && i < kMaxBots) ? kBotNames[i] : "BOT";
}

int Game::scoreFrags(int slot) const {
  if (slot <= 0) return frags;
  const int i = slot - 1;
  return (i >= 0 && i < botCount) ? botFrags[i] : 0;
}

int Game::scoreDeaths(int slot) const {
  if (slot <= 0) return deaths;
  const int i = slot - 1;
  return (i >= 0 && i < botCount) ? botDeaths[i] : 0;
}

bool Game::scoreAlive(int slot) const {
  if (slot <= 0) return alive;
  const int i = slot - 1;
  return (i >= 0 && i < botCount) ? botAlive[i] : false;
}

int Game::livingBots() const {
  int n = 0;
  for (int i = 0; i < botCount; ++i) {
    if (botAlive[i]) ++n;
  }
  return n;
}

} // namespace lined
