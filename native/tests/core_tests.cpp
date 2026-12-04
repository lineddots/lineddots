// Portable tests for the native client's core (math, arena data, collision,
// movement, shooting, font). No framework: the same file builds under g++ and
// MSVC, so CI can run it on Windows and it can be run locally in any C++ toolchain.
//
//   g++ -std=c++20 -I native/src/core native/src/core/*.cpp
//       native/src/gen/arena_data.cpp native/tests/core_tests.cpp -o core_tests
//   ./core_tests
#include <cmath>
#include <cstdio>
#include <cstring>

#include "arena.h"
#include "font.h"
#include "game.h"
#include "math3d.h"
#include "player.h"
#include "raycast.h"

namespace {

int g_failures = 0;

void check(bool ok, const char* what) {
  if (ok) return;
  ++g_failures;
  std::printf("FAIL: %s\n", what);
}

void checkNear(float actual, float expected, float eps, const char* what) {
  if (std::fabs(actual - expected) <= eps) return;
  ++g_failures;
  std::printf("FAIL: %s (got %.4f, want %.4f)\n", what, actual, expected);
}

// A deterministic arena for physics tests: a 100x100 m floor at y = 0, open
// sky, one wall at z = 8, and all vertical faces of the perimeter.
struct FlatArena {
  lined::Box boxes[6];
  float spawns[3] = {0.0f, 0.05f, 0.0f};
  lined::Arena arena;
};

FlatArena makeFlat() {
  FlatArena f;
  f.boxes[0] = {-50.0f, -1.0f, -50.0f, 50.0f, 0.0f, 50.0f, 0};   // floor
  f.boxes[1] = {-50.0f, 0.0f, 40.0f, 50.0f, 4.0f, 41.0f, 0};     // wall ahead
  f.boxes[2] = {-50.0f, 0.0f, -50.0f, 50.0f, 4.0f, -49.0f, 0};   // back wall
  f.boxes[3] = {-50.0f, 0.0f, -50.0f, -49.0f, 4.0f, 50.0f, 0};   // left wall
  f.boxes[4] = {49.0f, 0.0f, -50.0f, 50.0f, 4.0f, 50.0f, 0};     // right wall
  f.boxes[5] = {6.0f, 0.0f, 4.0f, 10.0f, 0.5f, 6.0f, 0};         // step slab (off to the side)
  f.arena = {"flat", "Flat", -50.0f, -1.0f, -50.0f, 50.0f, 20.0f, 50.0f,
             0.0f, 0.05f, 0.0f, -7.0f, true, f.boxes, 6, f.spawns, 1};
  return f;
}

void testArenaData() {
  check(lined::arenaCount() == 10, "ten arenas exported");
  const lined::Arena* causeway = lined::findArena("causeway");
  check(causeway != nullptr, "causeway exists");
  if (causeway) {
    check(causeway->boxCount > 100, "causeway has its collision boxes");
    check(causeway->spawnCount > 0, "causeway has spawn points");
    check(causeway->openTop, "causeway is open-top");
    check(std::strcmp(lined::arenaTagName(causeway->boxes[0].tag), "floor") == 0,
          "first box is the floor slab");
  }
  check(lined::findArena("nope") == nullptr, "unknown arena is null");
}

void testMath() {
  using namespace lined;
  const Mat4 view = viewLh({0, 0, 0}, {0, 0, 1});
  const Vec3 v = transformPoint(view, {0, 0, 5});
  checkNear(v.x, 0.0f, 1e-5f, "view x");
  checkNear(v.y, 0.0f, 1e-5f, "view y");
  checkNear(v.z, 5.0f, 1e-5f, "view z ahead of the camera");

  const Vec3 r = transformPoint(view, {2, 0, 5});
  checkNear(r.x, 2.0f, 1e-5f, "right is +x");

  const Mat4 proj = perspectiveLh(radians(70.0f), 16.0f / 9.0f, 0.05f, 300.0f);
  const Vec3 onNear = transformPoint(proj, {0, 0, 0.05f});
  checkNear(onNear.z, 0.0f, 1e-4f, "near plane maps to depth 0");
  const Vec3 onFar = transformPoint(proj, {0, 0, 300.0f});
  checkNear(onFar.z, 300.0f, 1e-2f, "far plane maps to depth z = w");

  const Mat4 ortho = orthoLh(800.0f, 600.0f);
  const Vec3 tl = transformPoint(ortho, {0, 0, 0});
  checkNear(tl.x, -1.0f, 1e-5f, "ortho left");
  checkNear(tl.y, 1.0f, 1e-5f, "ortho top");
  const Vec3 br = transformPoint(ortho, {800, 600, 0});
  checkNear(br.x, 1.0f, 1e-5f, "ortho right");
  checkNear(br.y, -1.0f, 1e-5f, "ortho bottom");

  checkNear(length({3, 4, 0}), 5.0f, 1e-5f, "length 3-4-5");
  checkNear(dirFromAngles(0.0f, 0.0f).z, 1.0f, 1e-5f, "yaw 0 looks down +z");
  checkNear(dirFromAngles(radians(90.0f), 0.0f).x, 1.0f, 1e-4f, "yaw 90 looks down +x");
}

void testRaycast() {
  using namespace lined;

  // Deterministic slab + wall behaviour.
  const FlatArena flat = makeFlat();
  const RayHit down = castRay(flat.arena, {10, 3, 0}, {0, -1, 0}, 50.0f);
  check(down.hit, "downward ray hits the floor");
  checkNear(down.point.y, 0.0f, 1e-3f, "floor hit at y = 0");
  checkNear(down.t, 3.0f, 1e-3f, "floor distance");
  check(down.normal.y > 0.5f, "floor normal points up");

  const RayHit wall = castRay(flat.arena, {0, 1.6f, 0}, {0, 0, 1}, 100.0f);
  check(wall.hit, "forward ray hits the wall");
  checkNear(wall.t, 40.0f, 1e-3f, "wall distance");
  checkNear(wall.normal.z, -1.0f, 1e-5f, "wall normal faces the shooter");

  const Box unit = {-0.5f, -0.5f, 1.5f, 0.5f, 0.5f, 2.5f, 0};
  RayHit hit;
  check(rayBox({0, 0, 0}, {0, 0, 1}, unit, 10.0f, hit), "ray hits unit box");
  checkNear(hit.t, 1.5f, 1e-5f, "unit box entry distance");
  checkNear(hit.normal.z, -1.0f, 1e-5f, "entry normal faces the ray");
  check(!rayBox({0, 0, 0}, {0, 0, -1}, unit, 10.0f, hit), "ray away from the box misses");
  check(!rayBox({0, 0, 2}, {0, 0, 1}, unit, 10.0f, hit), "inside starts are rejected");
  check(!rayBox({0, 0, 0}, {0, 0, 1}, unit, 1.0f, hit), "max distance caps the hit");

  // Real map invariant: a downward ray lands on the top face of the box it
  // reports, and the reported distance matches the drop to that point.
  const Arena* causeway = findArena("causeway");
  if (causeway) {
    const RayHit real = castRay(*causeway, {0, 20, 0}, {0, -1, 0}, 60.0f);
    check(real.hit, "downward ray into a real arena hits geometry");
    check(real.boxIndex >= 0 && real.boxIndex < causeway->boxCount, "hit names a real box");
    if (real.hit) {
      const Box& b = causeway->boxes[real.boxIndex];
      checkNear(real.point.y, b.maxY, 1e-3f, "hit point sits on the box top");
      checkNear(real.t, 20.0f - real.point.y, 1e-3f, "distance matches the drop");
    }
    const RayHit side = castRay(*causeway, {0, 1.6f, 0}, {1, 0, 0}, 200.0f);
    check(side.hit, "sideways ray hits the perimeter");
    check(side.t > 10.0f && side.t < 60.0f, "perimeter distance is plausible");
  }
}

void testPlayerMovement() {
  using namespace lined;
  const float dt = 1.0f / 64.0f;
  const FlatArena flat = makeFlat();

  Player p;
  playerSpawn(p, flat.arena, 0);
  for (int i = 0; i < 64; ++i) playerStep(p, MoveInput{}, 0.0f, flat.arena, dt);
  check(p.onGround, "player lands on the ground");
  checkNear(p.pos.y, 0.0f, 0.01f, "feet rest on the floor");
  check(!playerBlocked(p, flat.arena), "spawn is not inside geometry");
  check(std::fabs(p.vel.y) < 0.5f, "vertical velocity settles when grounded");

  // Running forward for a second reaches walking speed and covers ground.
  const Vec3 start = p.pos;
  MoveInput run;
  run.forward = true;
  float maxSpeed = 0.0f;
  for (int i = 0; i < 64; ++i) {
    playerStep(p, run, 0.0f, flat.arena, dt);
    maxSpeed = std::fmax(maxSpeed, std::hypot(p.vel.x, p.vel.z));
  }
  const float moved = std::hypot(p.pos.x - start.x, p.pos.z - start.z);
  check(moved > 8.0f && moved < 11.0f, "one second of running covers ~10 m");
  check(maxSpeed > 9.0f && maxSpeed <= 10.01f, "ground speed is walk speed");
  check(!playerBlocked(p, flat.arena), "running never leaves the player inside a box");

  // Jump: up, then back to the floor.
  MoveInput jump;
  jump.jump = true;
  playerStep(p, jump, 0.0f, flat.arena, dt);
  check(p.vel.y > 8.0f, "jump gives upward velocity");
  float apex = p.pos.y;
  for (int i = 0; i < 160; ++i) {
    playerStep(p, MoveInput{}, 0.0f, flat.arena, dt);
    apex = std::fmax(apex, p.pos.y);
  }
  check(apex > 1.2f && apex < 2.0f, "jump apex is about 1.6 m");
  check(p.onGround && std::fabs(p.pos.y) < 0.02f, "jump lands back on the floor");

  // Walking into the wall stops at the wall face (z = 40, radius 0.4).
  Player w;
  playerSpawn(w, flat.arena, 0);
  w.pos = {0.0f, 0.05f, 34.0f};
  for (int i = 0; i < 64; ++i) playerStep(w, MoveInput{}, 0.0f, flat.arena, dt);
  MoveInput intoWall;
  intoWall.forward = true;
  for (int i = 0; i < 200; ++i) playerStep(w, intoWall, 0.0f, flat.arena, dt);
  check(w.pos.z <= 40.0f - kPlayerRadius + 0.02f, "wall stops forward movement");
  check(!playerBlocked(w, flat.arena), "wall contact leaves the player outside it");

  // Slide: tops up a run, keeps most of its speed, dips the camera, ends on
  // release with a cooldown.
  Player s;
  playerSpawn(s, flat.arena, 0);
  for (int i = 0; i < 64; ++i) playerStep(s, MoveInput{}, 0.0f, flat.arena, dt);
  MoveInput back;
  back.back = true; // run away from the wall
  for (int i = 0; i < 48; ++i) playerStep(s, back, 0.0f, flat.arena, dt);
  MoveInput slide;
  slide.back = true;
  slide.crouch = true;
  playerStep(s, slide, 0.0f, flat.arena, dt);
  check(s.sliding, "crouch while running starts a slide");
  check(std::hypot(s.vel.x, s.vel.z) > 15.0f, "slide tops the run up to ~17 m/s");
  checkNear(s.eyeDip, kSlideEyeDip, 1e-5f, "camera dips during a slide");
  for (int i = 0; i < 32; ++i) playerStep(s, slide, 0.0f, flat.arena, dt);
  check(std::hypot(s.vel.x, s.vel.z) > 10.0f, "slide keeps most of its speed after half a second");
  check(s.pos.y >= -0.01f && !playerBlocked(s, flat.arena), "slide stays on the floor");
  MoveInput release;
  release.back = true;
  playerStep(s, release, 0.0f, flat.arena, dt);
  check(!s.sliding, "releasing crouch ends the slide");
  check(s.slideCooldown > 0.0f, "slide applies a cooldown");

  // Falling out of the world respawns.
  Player f;
  playerSpawn(f, flat.arena, 0);
  f.pos = {0.0f, -20.0f, 0.0f};
  playerStep(f, MoveInput{}, 0.0f, flat.arena, dt);
  check(f.pos.y > -7.0f, "falling below killY respawns the player");

  // The step slab (0.5 m) is walkable without jumping.
  Player st;
  playerSpawn(st, flat.arena, 0);
  st.pos = {8.0f, 0.05f, 2.0f};
  for (int i = 0; i < 64; ++i) playerStep(st, MoveInput{}, 0.0f, flat.arena, dt);
  MoveInput up;
  up.forward = true;
  float walkedTop = 0.0f;
  for (int i = 0; i < 90; ++i) {
    playerStep(st, up, 0.0f, flat.arena, dt);
    walkedTop = std::fmax(walkedTop, st.pos.y);
  }
  checkNear(walkedTop, 0.5f, 0.03f, "step-up walks onto a 0.5 m slab");
  check(st.pos.y < 0.05f, "walking off the slab drops back to the floor");
}

void testShooting() {
  using namespace lined;
  Game g;
  g.begin();
  check(g.screen == Screen::Menu, "starts in the menu");
  check(g.arena != nullptr, "menu previews an arena");
  g.menuConfirm();
  check(g.playing(), "confirm starts the sandbox");

  g.shoot();
  check(g.shots == 1, "shooting counts a shot");
  check(g.hits == 1, "a shot into the arena hits geometry");
  bool live = false;
  for (const Tracer& t : g.tracers) live = live || t.live > 0.0f;
  check(live, "shot leaves a tracer");
  g.update(1.0f, MoveInput{});
  bool expired = true;
  for (const Tracer& t : g.tracers) expired = expired && t.live == 0.0f;
  check(expired, "tracers expire");

  g.backToMenu();
  check(g.screen == Screen::Menu, "escape returns to the menu");
  g.shoot();
  check(g.shots == 1, "shooting in the menu is ignored");
}

void testMenu() {
  lined::Game g;
  g.begin();
  const int first = g.menuIndex;
  g.menuMove(1);
  check(g.menuIndex != first, "menu selection moves");
  g.menuMove(-1);
  check(g.menuIndex == first, "menu selection wraps back");
  g.menuMove(-1);
  check(g.menuIndex == lined::arenaCount() - 1, "menu wraps upward");
  g.menuMove(lined::arenaCount());
  check(g.menuIndex == lined::arenaCount() - 1, "full-circle move returns to the same entry");
}

void testFont() {
  using namespace lined;
  checkNear(textWidth("AB", 2.0f), 22.0f, 1e-4f, "text width tracks two glyphs");
  TextQuad quads[256];
  const int n = layoutText("LINED 1.0", 0, 0, 2.0f, quads, 256);
  check(n > 20, "text lays out quads");
  check(layoutText("LINED", 0, 0, 2.0f, quads, 2) == -1, "layout reports overflow");
  unsigned char rows[7];
  check(glyphRows('a', rows), "lowercase folds to a glyph");
  check(!glyphRows('#', rows), "unknown glyph is reported");
}

} // namespace

int main() {
  testArenaData();
  testMath();
  testRaycast();
  testPlayerMovement();
  testShooting();
  testMenu();
  testFont();
  if (g_failures == 0) {
    std::printf("core tests: all passed\n");
    return 0;
  }
  std::printf("core tests: %d failure(s)\n", g_failures);
  return 1;
}
