// Headless match harness: runs the exact same game simulation the native client
// runs — same arenas, same movement, same railgun, same bots, same match rules —
// with no window, no GPU and no input device. This is how the engine is verified
// in CI, and it is the first step toward a dedicated server binary.
//
//   ./lined_headless --map causeway --mode ffa --bots 4 --difficulty medium --seconds 45
//
// The local player is driven by a scripted "operator": it aims at the nearest
// visible bot, strafes, jumps, dashes and fires when the rail is ready, so the
// run exercises the whole loop. Exit code 1 if the match produced no combat.
//
// --script <file.luau> runs a developer script inside the process instead: the
// operator steps aside as soon as the script subscribes to Tick, so whatever the
// match log shows was decided by the script through the Game API.
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#include "engine/core/data.hpp"
#include "engine/core/log.hpp"
#include "engine/core/math.hpp"
#include "engine/physics/collide.hpp"
#include "engine/script/script_runtime.hpp"
#include "game/game.hpp"

namespace {

float argFloat(int argc, char** argv, const char* name, float fallback) {
  for (int i = 1; i + 1 < argc; ++i) {
    if (std::strcmp(argv[i], name) == 0) return std::strtof(argv[i + 1], nullptr);
  }
  return fallback;
}

const char* argString(int argc, char** argv, const char* name, const char* fallback) {
  for (int i = 1; i + 1 < argc; ++i) {
    if (std::strcmp(argv[i], name) == 0) return argv[i + 1];
  }
  return fallback;
}

}  // namespace

int main(int argc, char** argv) {
  lined::log::init();
  const char* map = argString(argc, argv, "--map", "causeway");
  const char* modeArg = argString(argc, argv, "--mode", "ffa");
  const char* difficulty = argString(argc, argv, "--difficulty", "medium");
  const int bots = static_cast<int>(argFloat(argc, argv, "--bots", 4));
  const float seconds = argFloat(argc, argv, "--seconds", 30.0f);
  const char* scriptPath = argString(argc, argv, "--script", nullptr);

  lined::Mode mode = lined::Mode::Ffa;
  if (std::strcmp(modeArg, "duel") == 0) mode = lined::Mode::Duel;
  else if (std::strcmp(modeArg, "tdm") == 0) mode = lined::Mode::Tdm;

  lined::EngineData data;
  try {
    data = lined::EngineData::load();
  } catch (const std::exception& e) {
    LINED_ERROR("%s", e.what());
    return 1;
  }

  lined::LinedGame game(data, map, mode, bots, difficulty);
  const float dt = 1.0f / std::max(1.0f, data.tun.tickHz);
  const int ticks = static_cast<int>(seconds / dt);

  std::printf("map %s  mode %s  bots %d (%s)  %.1fs\n", game.mapId().c_str(), lined::modeName(mode), bots,
              difficulty, static_cast<double>(seconds));

  // The script is a system of the engine, not a wrapper around the binary: it is
  // loaded into this process, attached to this match, and gets the same ticks.
  lined::ScriptRuntime runtime(&game);
  if (scriptPath) {
    std::string error;
    if (runtime.load(scriptPath, error)) {
      game.setHooks(&runtime);
      std::printf("script %s loaded — %s\n", scriptPath,
                  runtime.drivesTick() ? "the script drives the local player"
                                       : "the built-in operator keeps the local player");
    } else {
      // A broken script is reported, not fatal: the match still runs.
      std::printf("script %s failed to load: %s\n", scriptPath, error.c_str());
    }
  }

  int firedShots = 0;
  int lastFrags = 0;
  for (int tick = 0; tick < ticks; ++tick) {
    const lined::Tunables& tun = data.tun;
    lined::InputState input;
    const float t = static_cast<float>(tick) * dt;

    // Scripted operator: aim at the nearest live bot with a clear line. When a
    // developer script owns Tick, it owns the player too — no operator input.
    const lined::Vec3 eye{game.player().pos.x, game.player().pos.y + tun.eyeHeight, game.player().pos.z};
    const lined::Bot* target = nullptr;
    float bestDist = 1e9f;
    if (!runtime.drivesTick()) {
      for (const lined::Bot& bot : game.bots()) {
        if (!bot.alive || bot.invulnTimer > 0.0f) continue;
        const lined::Vec3 botEye{bot.pos.x, bot.pos.y + tun.botHeight * tun.botEyeFrac, bot.pos.z};
        if (!lined::clearLine(eye, botEye, game.arena().boxes)) continue;
        const float d = lined::length(botEye - eye);
        if (d < bestDist) {
          bestDist = d;
          target = &bot;
        }
      }
      if (target) {
        const lined::Vec3 targetEye{target->pos.x, target->pos.y + tun.botHeight * tun.botEyeFrac, target->pos.z};
        const lined::Vec3 delta = targetEye - eye;
        const float desiredYaw = std::atan2(-delta.x, -delta.z);
        const float desiredPitch = std::atan2(delta.y, std::hypot(delta.x, delta.z));
        input.firePressed = bestDist < tun.railRange;
        // look() subtracts a right/down delta, so pass the negated angle error.
        game.look(-lined::wrapPi(desiredYaw - game.player().yaw), game.player().pitch - desiredPitch, 1.0f, tun);
      }

      // Move like a player: close the gap, strafe back and forth, hop the
      // jump-stairs when stuck, and dash now and then.
      const float cycle = std::fmod(t, 4.0f);
      input.forward = target == nullptr || bestDist > 14.0f;
      input.back = target != nullptr && bestDist < 6.0f;
      input.right = cycle < 2.0f;
      input.left = !input.right;
      const bool stuck = input.forward && lined::lengthXZ(game.player().vel) < 1.5f && game.player().onGround;
      input.jumpPressed = (tick % 27) == 0 || stuck;
      input.dashPressed = (tick % 90) == 0;
      input.boostPressed = (tick % 47) == 0;
    }

    game.step(input, dt);
    if (input.firePressed) ++firedShots;

    if ((tick + 1) % 64 == 0) {
      const lined::HudSnapshot hud = game.hud();
      std::printf("t=%4.0fs  frags %2d  deaths %2d  streak %d  acc %3.0f%%  speed %5.2f  live %d  over %d\n",
                  static_cast<double>(t), hud.frags, hud.deaths, hud.streak,
                  static_cast<double>(hud.accuracy * 100.0f), static_cast<double>(hud.speed),
                  hud.warmup ? 0 : 1, hud.over ? 1 : 0);
      lastFrags = hud.frags;
      if (hud.over) {
        std::printf("match over — winner: %s\n", hud.winner.c_str());
        break;
      }
    }
  }

  const lined::HudSnapshot hud = game.hud();
  std::printf("\nfinal scores\n");
  for (const lined::ScoreRow& row : hud.scores) {
    std::printf("  %-12s frags %2d  deaths %2d  best streak %d\n", row.name.c_str(), row.frags, row.deaths,
                row.bestStreak);
  }
  std::printf("local shots %d  hits %d  headshots %d  beams %zu\n", hud.shots, hud.hits, hud.headshots,
              game.beams().size());
  if (runtime.loaded()) {
    std::printf("script %s: %d error(s)%s%s\n", runtime.path().c_str(), runtime.errors(),
                runtime.errors() ? " — last: " : "", runtime.errors() ? runtime.lastError().c_str() : "");
  }

  const bool combat = lastFrags > 0 || hud.frags > 0;
  if (!combat) {
    LINED_ERROR("headless match produced no frags — the game loop is broken");
    return 1;
  }
  return 0;
}
