#include "game.h"

#include "raycast.h"

#include <cmath>

namespace lined {
namespace {
constexpr float kPitchLimit = 1.5533f; // ~89 degrees
}

void Game::begin() {
  menuIndex = 0;
  arena = &arenaAt(0);
  screen = Screen::Menu;
  yaw = 0.0f;
  pitch = 0.0f;
  shots = 0;
  hits = 0;
  for (Tracer& t : tracers) t = Tracer{};
}

void Game::menuMove(int delta) {
  const int n = arenaCount();
  if (n <= 0) return;
  menuIndex = ((menuIndex + delta) % n + n) % n;
  arena = &arenaAt(menuIndex);
}

void Game::menuConfirm() {
  if (!arena) arena = &arenaAt(menuIndex);
  playerSpawn(player, *arena);
  screen = Screen::Playing;
  yaw = 0.0f;
  pitch = 0.0f;
  tickAccumulator = 0.0f;
  pending = InputState{};
  for (Tracer& t : tracers) t = Tracer{};
}

void Game::backToMenu() {
  screen = Screen::Menu;
  arena = &arenaAt(menuIndex);
  tickAccumulator = 0.0f;
  pending = InputState{};
}

void Game::look(float dxPixels, float dyPixels) {
  yaw += dxPixels * sensitivity;
  pitch -= dyPixels * sensitivity;
  if (yaw > 3.14159265f * 4) yaw -= 3.14159265f * 4;
  if (yaw < -3.14159265f * 4) yaw += 3.14159265f * 4;
  pitch = clampf(pitch, -kPitchLimit, kPitchLimit);
}

void Game::shoot() {
  if (screen != Screen::Playing || !arena) return;
  const Vec3 eye = playerEye(player);
  const Vec3 dir = dirFromAngles(yaw, pitch);
  const RayHit hit = castRay(*arena, eye, dir, kShotRange);

  Tracer& t = tracers[tracerCursor];
  tracerCursor = (tracerCursor + 1) % kMaxTracers;
  t.a = eye;
  t.b = hit.hit ? hit.point : eye + dir * kShotRange;
  t.live = kTracerLife;
  t.hit = hit.hit;

  shots += 1;
  if (hit.hit) hits += 1;
}

const Arena& Game::currentArena() const {
  if (arena) return *arena;
  return arenaAt(menuIndex);
}

void Game::update(float dt, const InputState& input) {
  for (Tracer& t : tracers) {
    if (t.live > 0.0f) t.live = std::fmax(0.0f, t.live - dt);
  }
  if (screen != Screen::Playing || !arena) return;

  // Queue button presses until a tick actually runs, so a press on a frame
  // that does not reach the next tick deadline is never lost.
  pending.jumpPressed = pending.jumpPressed || input.jumpPressed;
  pending.crouchPressed = pending.crouchPressed || input.crouchPressed;
  pending.dashPressed = pending.dashPressed || input.dashPressed;
  pending.boostPressed = pending.boostPressed || input.boostPressed;

  tickAccumulator += dt;
  int steps = 0;
  while (tickAccumulator >= kTickDt && steps < 5) {
    InputState tick = input;
    tick.jumpPressed = pending.jumpPressed;
    tick.crouchPressed = pending.crouchPressed;
    tick.dashPressed = pending.dashPressed;
    tick.boostPressed = pending.boostPressed;
    playerStep(player, tick, yaw, pitch, *arena, kTickDt);
    pending = InputState{};
    tickAccumulator -= kTickDt;
    ++steps;
  }
  if (steps == 5) tickAccumulator = 0.0f;
}

} // namespace lined
