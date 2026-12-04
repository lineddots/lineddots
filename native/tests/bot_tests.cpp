// Tests for the native bot AI (botnav + bot): graph build and A*, movement,
// shooting at a visible target, and not shooting through a wall.
//
//   g++ -std=c++20 -I native/src/core native/tests/bot_tests.cpp
//       native/src/core/bot.cpp native/src/core/botnav.cpp native/src/core/player.cpp
//       native/src/core/arena.cpp native/src/core/raycast.cpp native/src/gen/arena_data.cpp
//   ./bot_tests
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>

#include "arena.h"
#include "bot.h"
#include "botnav.h"
#include "math3d.h"
#include "player.h"

namespace {

using namespace lined;

int g_failures = 0;

void check(bool ok, const char* what) {
  if (ok) return;
  ++g_failures;
  std::printf("FAIL: %s\n", what);
}

bool insideAnyBox(const Arena& a, Vec3 feet, float r, float h) {
  for (int i = 0; i < a.boxCount; ++i) {
    const Box& b = a.boxes[i];
    if (feet.x - r < b.maxX && feet.x + r > b.minX && feet.y < b.maxY && feet.y + h > b.minY &&
        feet.z - r < b.maxZ && feet.z + r > b.minZ) {
      return true;
    }
  }
  return false;
}

float dist2D(Vec3 a, Vec3 b) { return std::hypot(a.x - b.x, a.z - b.z); }

// A closed 40 x 40 room: floor, ceiling cap, four walls, and optionally a wall
// that splits it (used for the line-of-sight test).
struct Room {
  Box boxes[7];
  float spawns[3];
  Arena arena;
};

Room makeRoom(bool withSplit) {
  Room r{};
  r.boxes[0] = {-20.0f, -1.0f, -20.0f, 20.0f, 0.0f, 20.0f, 1};  // floor
  r.boxes[1] = {-20.0f, 10.0f, -20.0f, 20.0f, 11.0f, 20.0f, 2}; // cap
  r.boxes[2] = {-20.0f, 0.0f, 19.0f, 20.0f, 8.0f, 20.0f, 3};   // +z wall
  r.boxes[3] = {-20.0f, 0.0f, -20.0f, 20.0f, 8.0f, -19.0f, 3}; // -z wall
  r.boxes[4] = {-20.0f, 0.0f, -20.0f, -19.0f, 8.0f, 20.0f, 3}; // -x wall
  r.boxes[5] = {19.0f, 0.0f, -20.0f, 20.0f, 8.0f, 20.0f, 3};   // +x wall
  int count = 6;
  if (withSplit) {
    r.boxes[6] = {-20.0f, 0.0f, 5.0f, 20.0f, 8.0f, 6.0f, 3};
    count = 7;
  }
  r.spawns[0] = 0.0f;
  r.spawns[1] = 0.05f;
  r.spawns[2] = -10.0f;

  Arena& a = r.arena;
  a.id = withSplit ? "room-split" : "room";
  a.label = "Room";
  a.minX = -20.0f;
  a.minY = -1.0f;
  a.minZ = -20.0f;
  a.maxX = 20.0f;
  a.maxY = 11.0f;
  a.maxZ = 20.0f;
  a.spawnX = 0.0f;
  a.spawnY = 0.05f;
  a.spawnZ = -10.0f;
  a.killY = -7.0f;
  a.openTop = false;
  a.boxes = r.boxes;
  a.boxCount = count;
  a.spawns = r.spawns;
  a.spawnCount = 1;
  return r;
}

void testNavGraphs() {
  const char* ids[3] = {"causeway", "reactor", "nuketown"};
  for (const char* id : ids) {
    const Arena* arena = findArena(id);
    check(arena != nullptr, "arena exists");
    if (!arena) continue;
    const NavGraph& g = navFor(*arena);
    std::printf("nav %-10s nodes=%4d links=%5d core=%4d spawns=%d build=%.1f ms\n", id,
                static_cast<int>(g.nodes.size()), static_cast<int>(g.links.size()),
                static_cast<int>(g.core.size()), static_cast<int>(g.spawnNodes.size()), g.buildMs);
    check(g.nodes.size() > 50, "nav graph has nodes");
    check(g.links.size() > g.nodes.size(), "nodes are linked");
    check(!g.core.empty(), "some nodes are core (reachable both ways from spawns)");

    // Least one spawn maps onto the graph.
    bool spawnNode = false;
    for (int s : g.spawnNodes) spawnNode = spawnNode || s >= 0;
    check(spawnNode, "a spawn lands on a node");

    // Every node stands in free space, on its own floor height.
    bool sane = true;
    for (int i = 0; i < static_cast<int>(g.nodes.size()) && i < 400; ++i) {
      const NavNode& n = g.nodes[static_cast<size_t>(i)];
      if (!g.index.capsuleFree(n.x, n.y + 0.02f, n.z, kBotRadius, kNavStandHeight)) sane = false;
      if (std::fabs(g.index.groundBelow(n.x, n.z, n.y + 0.05f) - n.y) > 0.05f) sane = false;
    }
    check(sane, "nodes stand in free space on solid ground");
    if (g.core.size() >= 2) {
      std::vector<int> path;
      const std::vector<long long> noBans;
      check(g.findPath(g.core.front(), g.core.back(), nullptr, noBans, path),
            "A* finds a path between two core nodes");
      check(!path.empty() && path.front() == g.core.front() && path.back() == g.core.back(),
            "the path runs between the requested nodes");
    }
  }
}

void testBotMoves() {
  const Arena* arena = findArena("causeway");
  if (!arena) return;
  Bot bot;
  botSpawn(bot, *arena, BotDifficulty::Medium, 0, 1);
  const Vec3 start = botEye(bot);
  float timeInBox = 0.0f;
  int groundedTicks = 0;
  const float eyeUp = kBotHeight * kBotEyeFrac;
  const float dt = 1.0f / 64.0f;
  for (int i = 0; i < 640; ++i) { // 10 s
    botStep(bot, *arena, nullptr, 0, dt, nullptr, nullptr);
    const Vec3 feet = {botEye(bot).x, botEye(bot).y - eyeUp, botEye(bot).z};
    if (insideAnyBox(*arena, feet, kBotRadius * 0.95f, kBotHeight * 0.95f)) timeInBox += dt;
    if (botGrounded(bot)) ++groundedTicks;
  }
  const float moved = dist2D(start, botEye(bot));
  std::printf("bot moved %.2f m in 10 s, grounded %.0f%% of ticks, y=%.2f\n", moved,
              100.0f * static_cast<float>(groundedTicks) / 640.0f, botEye(bot).y);
  check(groundedTicks > 320, "bot is on the ground most of the time");
  check(moved > 3.0f, "a bot with no enemies moves around the map");
  check(timeInBox == 0.0f, "bot never ends a tick inside geometry");
  check(botEye(bot).y > arena->killY, "bot stays in the world");
  botDestroy(bot);
}

void testBotFires() {
  Room room = makeRoom(false);
  Bot bot;
  botSpawn(bot, room.arena, BotDifficulty::Hard, 0, 2);
  BotTarget target;
  target.id = 99;
  target.pos = {0.0f, 0.05f, 0.0f}; // 10 m straight in front of the spawn
  target.alive = true;

  const float dt = 1.0f / 64.0f;
  Vec3 origin;
  Vec3 dir;
  bool fired = false;
  float when = 0.0f;
  for (int i = 0; i < 256 && !fired; ++i) { // up to 4 s
    fired = botStep(bot, room.arena, &target, 1, dt, &origin, &dir);
    when += dt;
  }
  std::printf("hard bot fired=%d after %.2f s\n", fired ? 1 : 0, when);
  check(fired, "a hard bot fires at a target standing in the open");
  if (fired) {
    const Vec3 aim = {target.pos.x, target.pos.y + kBotHeight * 0.62f, target.pos.z};
    const Vec3 to = aim - origin;
    const float len = length(to);
    const float dotv = len > 1e-4f ? (to.x * dir.x + to.y * dir.y + to.z * dir.z) / len : 0.0f;
    check(dotv > 0.85f, "the shot points at the target");
  }
  botDestroy(bot);
}

void testBotNoWallShot() {
  Room room = makeRoom(true);
  Bot bot;
  botSpawn(bot, room.arena, BotDifficulty::Hard, 0, 3);
  BotTarget target;
  target.id = 100;
  target.pos = {0.0f, 0.05f, 12.0f}; // behind the 8 m wall at z = 5..6
  target.alive = true;

  const float dt = 1.0f / 64.0f;
  bool fired = false;
  for (int i = 0; i < 192; ++i) { // 3 s
    if (botStep(bot, room.arena, &target, 1, dt, nullptr, nullptr)) fired = true;
  }
  check(!fired, "a bot does not shoot a target it cannot see through a wall");
  botDestroy(bot);
}

void testEveryArena() {
  const float dt = 1.0f / 64.0f;
  const float eyeUp = kBotHeight * kBotEyeFrac;
  for (int ai = 0; ai < arenaCount(); ++ai) {
    const Arena& arena = arenaAt(ai);
    Bot bot;
    botSpawn(bot, arena, BotDifficulty::Easy, 1, 20 + ai);
    float inBox = 0.0f;
    bool belowKill = false;
    for (int i = 0; i < 320; ++i) { // 5 s
      botStep(bot, arena, nullptr, 0, dt, nullptr, nullptr);
      const Vec3 feet = {botEye(bot).x, botEye(bot).y - eyeUp, botEye(bot).z};
      if (insideAnyBox(arena, feet, kBotRadius * 0.95f, kBotHeight * 0.95f)) inBox += dt;
      if (feet.y < arena.killY) belowKill = true;
    }
    if (inBox > 0.0f) std::printf("  %-14s inside geometry %.2f s\n", arena.id, inBox);
    if (belowKill) std::printf("  %-14s fell out of the world\n", arena.id);
    check(inBox == 0.0f, "bot stays out of geometry on every arena");
    check(!belowKill, "bot stays in the world on every arena");
    botDestroy(bot);
  }
  std::printf("ran a bot on all %d arenas\n", arenaCount());
}

void testTickCost() {
  const Arena* arena = findArena("causeway");
  if (!arena) return;
  Bot bots[4];
  for (int i = 0; i < 4; ++i) botSpawn(bots[i], *arena, BotDifficulty::Medium, i, 10 + i);
  BotTarget targets[4];
  for (int i = 0; i < 4; ++i) {
    targets[i].id = 10 + i;
    targets[i].pos = {static_cast<float>(i * 4) - 6.0f, 0.05f, 4.0f};
    targets[i].alive = true;
  }
  const float dt = 1.0f / 64.0f;
  const int ticks = 512;
  const auto t0 = std::chrono::steady_clock::now();
  for (int t = 0; t < ticks; ++t) {
    for (int i = 0; i < 4; ++i) botStep(bots[i], *arena, targets, 4, dt, nullptr, nullptr);
  }
  const auto t1 = std::chrono::steady_clock::now();
  const double us = std::chrono::duration<double, std::micro>(t1 - t0).count();
  std::printf("4 bots: %.1f us per tick set (%.1f us per bot-tick)\n", us / ticks, us / (ticks * 4));
  for (Bot& b : bots) botDestroy(b);
}

} // namespace

int main() {
  testNavGraphs();
  testBotMoves();
  testBotFires();
  testBotNoWallShot();
  testEveryArena();
  testTickCost();
  if (g_failures == 0) {
    std::printf("bot tests: all passed\n");
    return 0;
  }
  std::printf("bot tests: %d failure(s)\n", g_failures);
  return 1;
}
