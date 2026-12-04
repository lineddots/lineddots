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
#include "lightset.h"
#include "math3d.h"
#include "player.h"
#include "raycast.h"

namespace {

using namespace lined;

// Mirrors Renderer::kMaxLights without pulling the D3D renderer into the tests.
constexpr int RendererLightCount = 24;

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
// sky, one wall at z = 40, vertical faces around the perimeter, and a 0.5 m
// step slab off to the side.
struct FlatArena {
  Theme theme{};
  Box boxes[6]{};
  short slotIdx[6]{};
  float tints[18]{};
  float tops[6]{};
  float spawns[3] = {0.0f, 0.05f, 0.0f};
  Arena arena{};
};

const FlatArena& flatArena() {
  static const FlatArena f = [] {
    FlatArena a;
    a.boxes[0] = {-50.0f, -1.0f, -50.0f, 50.0f, 0.0f, 50.0f, 0};   // floor
    a.boxes[1] = {-50.0f, 30.0f, -50.0f, 50.0f, 31.0f, 50.0f, 0};  // ceiling (not drawn)
    a.boxes[2] = {-50.0f, 0.0f, 40.0f, 50.0f, 4.0f, 41.0f, 0};     // wall ahead
    a.boxes[3] = {-50.0f, 0.0f, -50.0f, 50.0f, 4.0f, -49.0f, 0};   // back wall
    a.boxes[4] = {-50.0f, 0.0f, -50.0f, -49.0f, 4.0f, 50.0f, 0};   // left wall
    a.boxes[5] = {6.0f, 0.0f, 4.0f, 10.0f, 0.5f, 6.0f, 0};         // step slab (off to the side)

    a.theme.exposure = 1.0f;
    a.theme.sunY = 1.0f;
    a.theme.sunIntensity = 1.0f;
    a.theme.fogFar = 400.0f;
    for (int i = 0; i < kSlotCount; ++i) a.theme.slots[i].tile = 4.0f;

    for (int i = 0; i < 6; ++i) {
      a.slotIdx[i] = static_cast<short>(i == 0 ? kSlotFloor : kSlotWall);
      a.tops[i] = a.boxes[i].maxY;
    }
    for (int i = 0; i < 18; ++i) a.tints[i] = 1.0f;

    a.arena.id = "flat";
    a.arena.label = "Flat";
    a.arena.minX = -50.0f;
    a.arena.minY = -1.0f;
    a.arena.minZ = -50.0f;
    a.arena.maxX = 50.0f;
    a.arena.maxY = 31.0f;
    a.arena.maxZ = 50.0f;
    a.arena.spawnX = 0.0f;
    a.arena.spawnY = 0.05f;
    a.arena.spawnZ = 0.0f;
    a.arena.killY = -7.0f;
    a.arena.openTop = true;
    a.arena.boxes = a.boxes;
    a.arena.boxCount = 6;
    a.arena.spawns = a.spawns;
    a.arena.spawnCount = 1;
    a.arena.theme = &a.theme;
    a.arena.boxSlot = a.slotIdx;
    a.arena.boxTint = a.tints;
    a.arena.boxDrawTop = a.tops;
    return a;
  }();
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

  // Every arena carries the theme exported from its look file.
  for (int i = 0; i < lined::arenaCount(); ++i) {
    const lined::Arena& a = lined::arenaAt(i);
    check(a.theme != nullptr, "arena has a world theme");
    if (!a.theme) continue;
    check(a.theme->exposure > 0.0f, "theme has exposure");
    check(a.boxSlot != nullptr && a.boxTint != nullptr && a.boxDrawTop != nullptr,
          "arena has per-box look data");
    check(a.theme->slots[lined::kSlotFloor].tile > 0.0f, "floor slot has a texture tile size");
    // Every slot must have been sampled from a real recipe (nothing black).
    for (int s = 0; s < lined::kSlotCount; ++s) {
      const lined::SlotStyle& slot = a.theme->slots[s];
      check(slot.baseR + slot.baseG + slot.baseB > 0.001f, "slot has a sampled albedo");
      check(slot.tile > 0.0f, "slot has a texture tile size");
    }
  }

  if (causeway) {
    check(causeway->theme != nullptr, "causeway theme exported");
    if (causeway->theme) {
      check(causeway->theme->openSky, "causeway is open-sky");
      check(causeway->theme->sky.mode == lined::kSkySpace, "causeway uses the space sky");
      check(causeway->theme->sunIntensity > 0.0f, "causeway has a sun");
      check(causeway->theme->fogFar > causeway->theme->fogNear, "causeway fog is a range");
      check(causeway->theme->trimIntensity > 0.0f, "causeway has accent trim");
      const lined::SlotStyle& deck = causeway->theme->slots[lined::kSlotPlatform];
      const lined::SlotStyle& stone = causeway->theme->slots[lined::kSlotTower];
      check(deck.baseR + deck.baseG + deck.baseB > stone.baseR + stone.baseG + stone.baseB,
            "causeway decks are lighter than its monoliths");
      check(causeway->lightCount > 300, "causeway exports its light rig");
      check(causeway->inlayCount >= 4, "causeway exports its floor inlays");
      check(causeway->propCount > 0, "causeway exports its skyline");
    }
    check(causeway->boxTint != nullptr && causeway->boxSlot != nullptr, "causeway per-box look data");
  }
}

void testLights() {
  using namespace lined;
  const Arena* causeway = findArena("causeway");
  if (!causeway) return;

  LightSample samples[RendererLightCount];
  const Vec3 nearCentre = {0.0f, 8.0f, 0.0f};
  const int n = selectLights(*causeway, nearCentre, RendererLightCount, samples);
  check(n > 0, "lights are selected near the hub");
  check(n <= RendererLightCount, "selection respects the cap");

  bool sorted = true;
  for (int i = 1; i < n; ++i) {
    const float a = length(samples[i - 1].pos - nearCentre);
    const float b = length(samples[i].pos - nearCentre);
    if (b < a - 1e-3f) sorted = false;
  }
  check(sorted, "lights come back nearest first");

  bool positive = true;
  for (int i = 0; i < n; ++i) positive = positive && samples[i].intensity > 0.0f && samples[i].range > 0.0f;
  check(positive, "fixture-only bands are never uploaded as lights");

  // Far outside the map nothing is selected.
  LightSample far[RendererLightCount];
  check(selectLights(*causeway, {0.0f, 900.0f, 0.0f}, RendererLightCount, far) == 0,
        "no lights are selected far outside the arena");

  // A tiny cap still yields the nearest ones.
  LightSample one[1];
  check(selectLights(*causeway, nearCentre, 1, one) == 1, "a cap of one still selects a light");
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

  // The renderer's world pass uses one combined matrix and a row-vector
  // convention, so it must be view * proj (apply view, then projection). With
  // the matrices the other way round the world projects to garbage and is
  // clipped, which is exactly the bug this guards against.
  const Mat4 view2 = viewLh({0, 0, 0}, {0, 0, 1});
  const Mat4 proj2 = perspectiveLh(radians(70.0f), 1.6f, 0.05f, 600.0f);
  auto project = [](const Mat4& m, Vec3 p) {
    const float x = p.x * m.at(0, 0) + p.y * m.at(1, 0) + p.z * m.at(2, 0) + m.at(3, 0);
    const float y = p.x * m.at(0, 1) + p.y * m.at(1, 1) + p.z * m.at(2, 1) + m.at(3, 1);
    const float z = p.x * m.at(0, 2) + p.y * m.at(1, 2) + p.z * m.at(2, 2) + m.at(3, 2);
    const float w = p.x * m.at(0, 3) + p.y * m.at(1, 3) + p.z * m.at(2, 3) + m.at(3, 3);
    return Vec3{x / w, y / w, z / w};
  };
  const Vec3 ndcAhead = project(view2 * proj2, {0, 0, 5});
  checkNear(ndcAhead.x, 0.0f, 1e-4f, "combined matrix: straight ahead is centred");
  checkNear(ndcAhead.y, 0.0f, 1e-4f, "combined matrix: straight ahead is centred in y");
  check(ndcAhead.z > 0.9f && ndcAhead.z < 1.0f, "combined matrix: 5 m ahead is inside the depth range");
  const Vec3 ndcRight = project(view2 * proj2, {4, 0, 5});
  check(ndcRight.x > 0.6f, "combined matrix: a point to the right lands on +x");
  const Vec3 ndcBehind = project(view2 * proj2, {0, 0, -5});
  check(ndcBehind.z < 0.0f || ndcBehind.z > 1.0f, "combined matrix: a point behind the camera is clipped");

  // The same maths the renderer uses for its camera, on real map geometry: the
  // floor a few metres in front of a Causeway spawn must land on screen. This
  // is what catches a world pass that draws nothing at all.
  if (const Arena* causeway = findArena("causeway")) {
    const Vec3 eye = {causeway->spawns[0], causeway->spawns[1] + kEyeHeight, causeway->spawns[2]};
    const Mat4 cam = viewLh(eye, {0, 0, 1});
    const Mat4 worldProj = perspectiveLh(radians(70.0f), 16.0f / 9.0f, 0.06f, 600.0f);
    const Vec3 floorAhead = project(cam * worldProj, {eye.x, 0.0f, eye.z + 5.0f});
    check(std::fabs(floorAhead.x) < 0.05f, "spawn view: floor straight ahead is centred");
    check(floorAhead.y < 0.2f, "spawn view: floor ahead is below the horizon");
    check(floorAhead.z > 0.0f && floorAhead.z < 1.0f, "spawn view: floor ahead is inside the depth range");
  }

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
  const FlatArena& flat = flatArena();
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
  const FlatArena& flat = flatArena();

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
  testLights();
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
