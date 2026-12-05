// Bot navigation graph, ported from the browser client's src/game/bot-nav.ts.
//
// Every arena is a list of axis-aligned boxes, so the graph is built straight
// from them the first time bots play a map (cached per arena):
//
//   • nodes — standing spots sampled on a 2 m lattice over the floor and over
//             every walkable box top, each with a full standing capsule clear;
//   • links — walk / jump / double jump / boost / drop, classified by the same
//             movement rules the player has (no step-up: every rise is a jump);
//   • core  — nodes reachable from the spawns AND able to return, so a bot never
//             plans a goal it would strand itself on;
//   • vis   — the share of the map a node sees (sampled), used for power spots.
//
// A* runs over the links with per-difficulty kind costs; the brain string-pulls
// runs of walk links so bots move in straight lines instead of zig-zagging.
//
// Simplification vs. the TypeScript: the box spatial index is a brute-force
// scan of the arena's boxes instead of a uniform grid. The arenas have 140-250
// boxes, so the results are identical and the build stays fast; only the
// constant factor differs.
#pragma once

#include "arena.h"
#include "math3d.h"

#include <string>
#include <vector>

namespace lined {

enum LinkKind { kLinkWalk = 0, kLinkJump, kLinkDouble, kLinkBoost, kLinkDrop, kLinkKindCount };

constexpr float kNavCell = 2.0f;
constexpr float kNavStandHeight = 1.75f; // BOT_HEIGHT - 0.05

struct NavNode {
  float x = 0.0f;
  float y = 0.0f;
  float z = 0.0f;
  float vis = 0.0f; // 0..1 sampled share of the map this spot sees
  bool core = false;
  int firstLink = 0;
  int linkCount = 0;
};

struct NavLink {
  int to = -1;
  unsigned char kind = kLinkWalk;
  float cost = 0.0f;
};

// Solid geometry of an arena: the floor slab (boxes[0]) and ceiling cap
// (boxes[1]) are kept as the vertical range, exactly like the web client's
// BoxIndex, so queries only test the real boxes.
struct BoxIndex {
  float floorY = 0.0f;
  float ceilY = 0.0f;
  const Box* solids = nullptr;
  int count = 0;

  bool capsuleFree(float x, float y, float z, float r, float h) const;
  float groundBelow(float x, float z, float y, float r = 0.0f) const;
  bool segmentClear(Vec3 a, Vec3 b, float endPad = 0.0f) const;
};

struct NavGraph {
  const Arena* arena = nullptr;
  // The arena's id, owned: the cache is keyed on it rather than on the arena's
  // address, which a caller can reuse for a different arena.
  std::string id;
  BoxIndex index;
  std::vector<NavNode> nodes;
  std::vector<NavLink> links; // links of node i are [firstLink, firstLink+linkCount)
  std::vector<int> core;
  std::vector<int> power;
  std::vector<int> spawnNodes;

  // Spatial hash over node XZ (2 m cells).
  std::vector<int> bucketHead;
  std::vector<int> bucketNext;
  int nx = 1;
  int nz = 1;
  float gx0 = 0.0f;
  float gz0 = 0.0f;

  // A* scratch, reused between searches.
  mutable std::vector<float> scratchG;
  mutable std::vector<int> scratchCame;
  mutable std::vector<unsigned char> scratchSeen;
  mutable std::vector<unsigned char> scratchClosed;
  mutable unsigned int mask = 0;

  float buildMs = 0.0f;

  int bucketAt(float x, float z) const;
  int nearestNode(Vec3 p, float maxR, bool coreOnly = false) const;
  void nodesNear(float x, float z, float r, std::vector<int>& out) const;
  LinkKind linkKindBetween(int from, int to) const;
  bool walkable(Vec3 a, Vec3 b) const;
  // A* with optional per-kind multipliers (linkKindCount values) and banned
  // links (`linkKey(from, to)`, each costing +60).
  bool findPath(int start, int goal, const float* kindCost, const std::vector<long long>& banned,
                std::vector<int>& out, int maxExpand = 8000) const;
};

const NavGraph& navFor(const Arena& arena);

long long linkKey(int from, int to);

// Spawns ranked by distance to the nearest avoid point (safest first).
void rankSpawns(const Arena& arena, const Vec3* avoid, int avoidCount, std::vector<Vec3>& out);

} // namespace lined
