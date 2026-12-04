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
  for (Tracer& t : tracers) t = Tracer{};
}

void Game::backToMenu() {
  screen = Screen::Menu;
  arena = &arenaAt(menuIndex);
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

void Game::update(float dt, const MoveInput& input) {
  for (Tracer& t : tracers) {
    if (t.live > 0.0f) t.live = std::fmax(0.0f, t.live - dt);
  }
  if (screen != Screen::Playing || !arena) return;
  playerStep(player, input, yaw, *arena, dt);
}

} // namespace lined
