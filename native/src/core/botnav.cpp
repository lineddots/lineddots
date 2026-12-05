#include "botnav.h"

#include "bot.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <limits>
#include <memory>
#include <utility>

namespace lined {
namespace {

// Movement envelope (mirrors the web client's bot-nav).
constexpr float kJumpRise = 1.45f;
constexpr float kDoubleRise = 3.0f;
constexpr float kBoostRise = 6.6f;
constexpr float kMaxDrop = 16.0f;
constexpr float kReach[kLinkKindCount] = {2.95f, 3.0f, 3.4f, 4.6f, 3.0f};
constexpr float kKindPenalty[kLinkKindCount] = {0.0f, 0.8f, 2.0f, 4.0f, 0.4f};
constexpr float kHashCell = 2.0f;
constexpr float kBotEyeUp = kBotHeight * 0.85f;

inline float dist2(float ax, float az, float bx, float bz) {
  const float dx = bx - ax;
  const float dz = bz - az;
  return dx * dx + dz * dz;
}

// Ray vs box, returning `t` in metres clamped at 0 (the web client's rayAabb).
bool slabT(Vec3 o, Vec3 d, const Box& b, float& outT) {
  float tmin = -std::numeric_limits<float>::infinity();
  float tmax = std::numeric_limits<float>::infinity();
  const float origin[3] = {o.x, o.y, o.z};
  const float dir[3] = {d.x, d.y, d.z};
  const float lo[3] = {b.minX, b.minY, b.minZ};
  const float hi[3] = {b.maxX, b.maxY, b.maxZ};
  for (int a = 0; a < 3; ++a) {
    if (std::fabs(dir[a]) < 1e-9f) {
      if (origin[a] < lo[a] || origin[a] > hi[a]) return false;
    } else {
      float t1 = (lo[a] - origin[a]) / dir[a];
      float t2 = (hi[a] - origin[a]) / dir[a];
      if (t1 > t2) {
        const float tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return false;
    }
  }
  if (tmax < 0.0f) return false;
  outT = tmin < 0.0f ? 0.0f : tmin;
  return true;
}

// Deterministic PRNG so vis sampling and the graph are reproducible.
struct Rng {
  std::uint32_t a = 1;
  explicit Rng(std::uint32_t seed) : a(seed ? seed : 1u) {}
  float next() {
    a += 0x6d2b79f5u;
    std::uint32_t t = a;
    t = (t ^ (t >> 15)) * (t | 1u);
    t ^= t + (t ^ (t >> 7)) * (t | 61u);
    return static_cast<float>((t ^ (t >> 14))) / 4294967296.0f;
  }
};

// Even samples across [lo, hi] at ~kNavCell spacing, inset so a body centred on
// one is well supported.
void axisSamples(float lo, float hi, std::vector<float>& out) {
  out.clear();
  const float w = hi - lo;
  const float inset = std::fmin(0.5f, w * 0.5f);
  const float span = w - inset * 2.0f;
  const int n = std::max(1, static_cast<int>(std::lround(span / kNavCell)) + 1);
  if (n == 1) {
    out.push_back((lo + hi) * 0.5f);
    return;
  }
  for (int i = 0; i < n; ++i) out.push_back(lo + inset + (span * static_cast<float>(i)) / static_cast<float>(n - 1));
}

bool isPerimeter(const Arena& a, const Box& b) {
  const float e = 1e-3f;
  return b.maxY - b.minY >= 4.0f &&
         (b.minX <= a.minX + e || b.maxX >= a.maxX - e || b.minZ <= a.minZ + e || b.maxZ >= a.maxZ - e);
}

struct BuildNode {
  float x, y, z;
  bool core;
  float vis;
  std::vector<NavLink> out;
};

struct Builder {
  const Arena& arena;
  BoxIndex index;
  std::vector<BuildNode> nodes;
  std::vector<std::vector<int>> buckets;
  int nx = 1;
  int nz = 1;
  float gx0 = 0.0f;
  float gz0 = 0.0f;

  explicit Builder(const Arena& a) : arena(a) {
    index.floorY = a.boxCount > 0 ? a.boxes[0].maxY : 0.0f;
    index.ceilY = a.boxCount > 1 ? a.boxes[1].minY : a.maxY;
    index.solids = a.boxCount > 2 ? a.boxes + 2 : nullptr;
    index.count = a.boxCount > 2 ? a.boxCount - 2 : 0;

    gx0 = a.minX;
    gz0 = a.minZ;
    nx = std::max(1, static_cast<int>(std::ceil((a.maxX - a.minX) / kHashCell)));
    nz = std::max(1, static_cast<int>(std::ceil((a.maxZ - a.minZ) / kHashCell)));
    buckets.assign(static_cast<size_t>(nx) * static_cast<size_t>(nz), {});
  }

  int bucketAt(float x, float z) const {
    int cx = static_cast<int>(std::floor((x - gx0) / kHashCell));
    int cz = static_cast<int>(std::floor((z - gz0) / kHashCell));
    cx = std::max(0, std::min(nx - 1, cx));
    cz = std::max(0, std::min(nz - 1, cz));
    return cz * nx + cx;
  }

  void addNode(float x, float y, float z) {
    BuildNode n;
    n.x = x;
    n.y = y;
    n.z = z;
    n.core = false;
    n.vis = 0.0f;
    const int id = static_cast<int>(nodes.size());
    nodes.push_back(std::move(n));
    buckets[static_cast<size_t>(bucketAt(x, z))].push_back(id);
  }

  void tryPlace(float x, float z, float top, const Box* lo) {
    static const float kNudge[5][2] = {{0.0f, 0.0f}, {0.6f, 0.0f}, {-0.6f, 0.0f}, {0.0f, 0.6f}, {0.0f, -0.6f}};
    for (const auto& n : kNudge) {
      const float px = x + n[0];
      const float pz = z + n[1];
      if (lo && (px < lo->minX || px > lo->maxX || pz < lo->minZ || pz > lo->maxZ)) continue;
      if (!index.capsuleFree(px, top + 0.02f, pz, kBotRadius, kNavStandHeight)) continue;
      if (std::fabs(index.groundBelow(px, pz, top + 0.05f) - top) > 0.03f) continue;
      addNode(px, top, pz);
      return;
    }
  }

  bool sweep(float ax, float az, float bx, float bz, float y, float h, bool needY, float needYValue) {
    const float len = std::sqrt(dist2(ax, az, bx, bz));
    const int n = std::max(1, static_cast<int>(std::ceil(len / 0.4f)));
    for (int s = 1; s <= n; ++s) {
      const float t = static_cast<float>(s) / static_cast<float>(n);
      const float px = ax + (bx - ax) * t;
      const float pz = az + (bz - az) * t;
      if (!index.capsuleFree(px, y, pz, kBotRadius * 0.9f, h)) return false;
      if (needY && std::fabs(index.groundBelow(px, pz, needYValue + 0.05f, kBotRadius * 0.5f) - needYValue) > 0.06f) {
        return false;
      }
    }
    return true;
  }

  void link(int a, int c, LinkKind kind) {
    const BuildNode& na = nodes[static_cast<size_t>(a)];
    const BuildNode& nc = nodes[static_cast<size_t>(c)];
    const float dx = nc.x - na.x;
    const float dy = nc.y - na.y;
    const float dz = nc.z - na.z;
    NavLink l;
    l.to = c;
    l.kind = static_cast<unsigned char>(kind);
    l.cost = std::sqrt(dx * dx + dy * dy + dz * dz) + kKindPenalty[kind];
    nodes[static_cast<size_t>(a)].out.push_back(l);
  }
};

} // namespace

// ── BoxIndex ─────────────────────────────────────────────────────────────────

bool BoxIndex::capsuleFree(float x, float y, float z, float r, float h) const {
  if (y < floorY - 1e-3f || y + h > ceilY) return false;
  const float x0 = x - r;
  const float x1 = x + r;
  const float z0 = z - r;
  const float z1 = z + r;
  const float y1 = y + h;
  for (int i = 0; i < count; ++i) {
    const Box& b = solids[i];
    if (x0 < b.maxX && x1 > b.minX && z0 < b.maxZ && z1 > b.minZ && y < b.maxY && y1 > b.minY) return false;
  }
  return true;
}

float BoxIndex::groundBelow(float x, float z, float y, float r) const {
  float best = floorY;
  for (int i = 0; i < count; ++i) {
    const Box& b = solids[i];
    if (x + r < b.minX || x - r > b.maxX || z + r < b.minZ || z - r > b.maxZ) continue;
    if (b.maxY <= y + 0.02f && b.maxY > best) best = b.maxY;
  }
  return best;
}

bool BoxIndex::segmentClear(Vec3 a, Vec3 b, float endPad) const {
  const float lo = floorY - 1e-3f;
  if (a.y < lo || b.y < lo || a.y > ceilY || b.y > ceilY) return false;
  const float dx = b.x - a.x;
  const float dy = b.y - a.y;
  const float dz = b.z - a.z;
  const float len = std::sqrt(dx * dx + dy * dy + dz * dz);
  if (len < 1e-4f) return true;
  const Vec3 dir = {dx / len, dy / len, dz / len};
  const float limit = len - endPad;
  for (int i = 0; i < count; ++i) {
    float t = 0.0f;
    if (!slabT(a, dir, solids[i], t)) continue;
    if (t < limit) return false;
  }
  return true;
}

// ── graph queries ────────────────────────────────────────────────────────────

int NavGraph::bucketAt(float x, float z) const {
  int cx = static_cast<int>(std::floor((x - gx0) / kHashCell));
  int cz = static_cast<int>(std::floor((z - gz0) / kHashCell));
  cx = std::max(0, std::min(nx - 1, cx));
  cz = std::max(0, std::min(nz - 1, cz));
  return cz * nx + cx;
}

int NavGraph::nearestNode(Vec3 p, float maxR, bool coreOnly) const {
  int best = -1;
  float bestScore = std::numeric_limits<float>::infinity();
  const int span = std::max(1, static_cast<int>(std::ceil(maxR / kHashCell)));
  int cx = static_cast<int>(std::floor((p.x - gx0) / kHashCell));
  int cz = static_cast<int>(std::floor((p.z - gz0) / kHashCell));
  for (int dz = -span; dz <= span; ++dz) {
    const int z = cz + dz;
    if (z < 0 || z >= nz) continue;
    for (int dx = -span; dx <= span; ++dx) {
      const int x = cx + dx;
      if (x < 0 || x >= nx) continue;
      const int cell = z * nx + x;
      for (int i = bucketHead[static_cast<size_t>(cell)]; i >= 0; i = bucketNext[static_cast<size_t>(i)]) {
        const NavNode& n = nodes[static_cast<size_t>(i)];
        if (coreOnly && !n.core) continue;
        const float h2 = dist2(n.x, n.z, p.x, p.z);
        if (h2 > maxR * maxR) continue;
        const float dy = n.y - p.y;
        float s = h2 + dy * dy * 4.0f;
        if (dy > 0.8f) s += 60.0f + dy * 10.0f;
        if (!n.core) s += 6.0f;
        if (s < bestScore) {
          bestScore = s;
          best = i;
        }
      }
    }
  }
  return best;
}

void NavGraph::nodesNear(float x, float z, float r, std::vector<int>& out) const {
  out.clear();
  const int span = std::max(1, static_cast<int>(std::ceil(r / kHashCell)));
  const int cx = static_cast<int>(std::floor((x - gx0) / kHashCell));
  const int cz = static_cast<int>(std::floor((z - gz0) / kHashCell));
  for (int dz = -span; dz <= span; ++dz) {
    const int zz = cz + dz;
    if (zz < 0 || zz >= nz) continue;
    for (int dx = -span; dx <= span; ++dx) {
      const int xx = cx + dx;
      if (xx < 0 || xx >= nx) continue;
      const int cell = zz * nx + xx;
      for (int i = bucketHead[static_cast<size_t>(cell)]; i >= 0; i = bucketNext[static_cast<size_t>(i)]) {
        const NavNode& n = nodes[static_cast<size_t>(i)];
        if (dist2(n.x, n.z, x, z) <= r * r) out.push_back(i);
      }
    }
  }
}

LinkKind NavGraph::linkKindBetween(int from, int to) const {
  if (from < 0 || from >= static_cast<int>(nodes.size())) return kLinkWalk;
  const NavNode& n = nodes[static_cast<size_t>(from)];
  for (int k = 0; k < n.linkCount; ++k) {
    const NavLink& l = links[static_cast<size_t>(n.firstLink + k)];
    if (l.to == to) return static_cast<LinkKind>(l.kind);
  }
  return kLinkWalk;
}

bool NavGraph::walkable(Vec3 a, Vec3 b) const {
  if (std::fabs(a.y - b.y) > 0.08f) return false;
  const float len = std::sqrt(dist2(a.x, a.z, b.x, b.z));
  const int n = std::max(1, static_cast<int>(std::ceil(len / 0.5f)));
  const float r = kBotRadius * 0.9f;
  for (int s = 1; s <= n; ++s) {
    const float t = static_cast<float>(s) / static_cast<float>(n);
    const float px = a.x + (b.x - a.x) * t;
    const float pz = a.z + (b.z - a.z) * t;
    if (!index.capsuleFree(px, b.y + 0.02f, pz, r, kNavStandHeight)) return false;
    if (std::fabs(index.groundBelow(px, pz, b.y + 0.05f, kBotRadius * 0.5f) - b.y) > 0.08f) return false;
  }
  return true;
}

bool NavGraph::findPath(int start, int goal, const float* kindCost, const std::vector<long long>& banned,
                        std::vector<int>& out, int maxExpand) const {
  out.clear();
  const int n = static_cast<int>(nodes.size());
  if (start < 0 || goal < 0 || start >= n || goal >= n) return false;
  if (start == goal) {
    out.push_back(start);
    return true;
  }
  if (static_cast<int>(scratchG.size()) != n) {
    scratchG.assign(static_cast<size_t>(n), 0.0f);
    scratchCame.assign(static_cast<size_t>(n), -1);
    scratchSeen.assign(static_cast<size_t>(n), 0);
    scratchClosed.assign(static_cast<size_t>(n), 0);
  }
  mask += 1;
  if (mask == 0) {
    std::fill(scratchSeen.begin(), scratchSeen.end(), 0);
    std::fill(scratchClosed.begin(), scratchClosed.end(), 0);
    mask = 1;
  }
  const unsigned int m = mask;
  const NavNode& goalN = nodes[static_cast<size_t>(goal)];
  auto heuristic = [&](int i) {
    const NavNode& node = nodes[static_cast<size_t>(i)];
    const float dx = node.x - goalN.x;
    const float dy = node.y - goalN.y;
    const float dz = node.z - goalN.z;
    return std::sqrt(dx * dx + dy * dy + dz * dz);
  };

  // Binary min-heap of (f, id).
  std::vector<std::pair<float, int>> heap;
  heap.reserve(256);
  auto push = [&](float f, int id) {
    heap.emplace_back(f, id);
    std::push_heap(heap.begin(), heap.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
  };
  auto pop = [&]() {
    std::pop_heap(heap.begin(), heap.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
    const int id = heap.back().second;
    heap.pop_back();
    return id;
  };

  scratchG[static_cast<size_t>(start)] = 0.0f;
  scratchSeen[static_cast<size_t>(start)] = m;
  scratchCame[static_cast<size_t>(start)] = -1;
  push(heuristic(start), start);

  int expanded = 0;
  while (!heap.empty()) {
    const int cur = pop();
    if (scratchClosed[static_cast<size_t>(cur)] == m) continue;
    if (cur == goal) {
      out.clear();
      for (int i = goal; i != -1; i = scratchCame[static_cast<size_t>(i)]) out.push_back(i);
      std::reverse(out.begin(), out.end());
      return true;
    }
    scratchClosed[static_cast<size_t>(cur)] = m;
    if (++expanded > maxExpand) return false;
    const float gc = scratchG[static_cast<size_t>(cur)];
    const NavNode& node = nodes[static_cast<size_t>(cur)];
    for (int k = 0; k < node.linkCount; ++k) {
      const NavLink& l = links[static_cast<size_t>(node.firstLink + k)];
      if (scratchClosed[static_cast<size_t>(l.to)] == m) continue;
      float cost = l.cost;
      if (kindCost) cost += kKindPenalty[l.kind] * (kindCost[l.kind] - 1.0f);
      if (!banned.empty()) {
        const long long key = linkKey(cur, l.to);
        for (long long b : banned) {
          if (b == key) {
            cost += 60.0f;
            break;
          }
        }
      }
      const float ng = gc + cost;
      if (scratchSeen[static_cast<size_t>(l.to)] == m && ng >= scratchG[static_cast<size_t>(l.to)]) continue;
      scratchSeen[static_cast<size_t>(l.to)] = m;
      scratchG[static_cast<size_t>(l.to)] = ng;
      scratchCame[static_cast<size_t>(l.to)] = cur;
      push(ng + heuristic(l.to), l.to);
    }
  }
  return false;
}

long long linkKey(int from, int to) { return static_cast<long long>(from) * 65536LL + static_cast<long long>(to); }

// ── build ────────────────────────────────────────────────────────────────────

namespace {

void buildGraph(const Arena& arena, NavGraph& g) {
  const auto t0 = std::chrono::steady_clock::now();
  Builder b(arena);

  // Floor lattice (inside the perimeter).
  const float fx0 = std::ceil((arena.minX + 1.0f) / kNavCell);
  const float fx1 = std::floor((arena.maxX - 1.0f) / kNavCell);
  const float fz0 = std::ceil((arena.minZ + 1.0f) / kNavCell);
  const float fz1 = std::floor((arena.maxZ - 1.0f) / kNavCell);
  for (int iz = static_cast<int>(fz0); iz < static_cast<int>(fz1); ++iz) {
    for (int ix = static_cast<int>(fx0); ix < static_cast<int>(fx1); ++ix) {
      b.tryPlace((static_cast<float>(ix) + 0.5f) * kNavCell, (static_cast<float>(iz) + 0.5f) * kNavCell,
                 b.index.floorY, nullptr);
    }
  }

  // Box tops.
  std::vector<float> xs;
  std::vector<float> zs;
  for (int i = 2; i < arena.boxCount; ++i) {
    const Box& box = arena.boxes[i];
    const float w = box.maxX - box.minX;
    const float d = box.maxZ - box.minZ;
    if (w < 0.9f || d < 0.9f) continue;
    if (box.maxY + kNavStandHeight > b.index.ceilY - 0.05f) continue;
    if (isPerimeter(arena, box)) continue;
    axisSamples(box.minZ, box.maxZ, zs);
    axisSamples(box.minX, box.maxX, xs);
    for (float z : zs) {
      for (float x : xs) b.tryPlace(x, z, box.maxY, &box);
    }
  }

  // ── links ──
  const float r9 = kBotRadius * 0.9f;
  const int span = static_cast<int>(std::ceil(kReach[kLinkBoost] / kHashCell));
  const int baseX = static_cast<int>(std::floor((b.gx0) / kHashCell));
  const int baseZ = static_cast<int>(std::floor((b.gz0) / kHashCell));
  for (int ai = 0; ai < static_cast<int>(b.nodes.size()); ++ai) {
    const BuildNode& a = b.nodes[static_cast<size_t>(ai)];
    const int hcx = static_cast<int>(std::floor(a.x / kHashCell));
    const int hcz = static_cast<int>(std::floor(a.z / kHashCell));
    for (int dz = -span; dz <= span; ++dz) {
      for (int dx = -span; dx <= span; ++dx) {
        const int cx = hcx + dx - baseX;
        const int cz = hcz + dz - baseZ;
        if (cx < 0 || cx >= b.nx || cz < 0 || cz >= b.nz) continue;
        const int cell = cz * b.nx + cx;
        for (int ci : b.buckets[static_cast<size_t>(cell)]) {
          if (ci == ai) continue;
          const BuildNode& c = b.nodes[static_cast<size_t>(ci)];
          const float dh = std::sqrt(dist2(c.x, c.z, a.x, a.z));
          const float dy = c.y - a.y;
          if (dh < 0.3f && std::fabs(dy) < 0.3f) continue;
          if (std::fabs(dy) <= 0.06f) {
            if (dh > kReach[kLinkWalk]) continue;
            if (b.sweep(a.x, a.z, c.x, c.z, a.y + 0.02f, kNavStandHeight, true, a.y)) {
              b.link(ai, ci, kLinkWalk);
            } else if (b.sweep(a.x, a.z, c.x, c.z, a.y + 0.02f, kNavStandHeight + 1.2f, false, 0.0f)) {
              b.link(ai, ci, kLinkJump);
            }
          } else if (dy > 0.0f) {
            if (dy > kBoostRise) continue;
            const LinkKind kind = dy <= kJumpRise ? kLinkJump : (dy <= kDoubleRise ? kLinkDouble : kLinkBoost);
            if (dh > kReach[kind]) continue;
            if (!b.index.capsuleFree(a.x, a.y + 0.02f, a.z, r9, dy + kNavStandHeight + 0.3f)) continue;
            if (b.sweep(a.x, a.z, c.x, c.z, c.y + 0.05f, kNavStandHeight, false, 0.0f)) b.link(ai, ci, kind);
          } else {
            if (-dy > kMaxDrop || dh > kReach[kLinkDrop]) continue;
            if (!b.sweep(a.x, a.z, c.x, c.z, a.y + 0.02f, kNavStandHeight, false, 0.0f)) continue;
            if (b.index.capsuleFree(c.x, c.y + 0.02f, c.z, r9, -dy + kNavStandHeight)) b.link(ai, ci, kLinkDrop);
          }
        }
      }
    }
  }

  // Flatten to the final graph.
  const int n = static_cast<int>(b.nodes.size());
  g.arena = &arena;
  g.id = arena.id ? arena.id : "";
  g.index = b.index;
  g.nodes.assign(static_cast<size_t>(n), NavNode{});
  g.links.clear();
  g.links.reserve(static_cast<size_t>(n) * 4);
  for (int i = 0; i < n; ++i) {
    g.nodes[static_cast<size_t>(i)].x = b.nodes[static_cast<size_t>(i)].x;
    g.nodes[static_cast<size_t>(i)].y = b.nodes[static_cast<size_t>(i)].y;
    g.nodes[static_cast<size_t>(i)].z = b.nodes[static_cast<size_t>(i)].z;
    g.nodes[static_cast<size_t>(i)].firstLink = static_cast<int>(g.links.size());
    g.nodes[static_cast<size_t>(i)].linkCount = static_cast<int>(b.nodes[static_cast<size_t>(i)].out.size());
    for (const NavLink& l : b.nodes[static_cast<size_t>(i)].out) g.links.push_back(l);
  }
  g.nx = b.nx;
  g.nz = b.nz;
  g.gx0 = b.gx0;
  g.gz0 = b.gz0;
  g.bucketHead.assign(static_cast<size_t>(g.nx) * static_cast<size_t>(g.nz), -1);
  g.bucketNext.assign(static_cast<size_t>(n), -1);
  for (int i = 0; i < n; ++i) {
    const int cell = g.bucketAt(g.nodes[static_cast<size_t>(i)].x, g.nodes[static_cast<size_t>(i)].z);
    g.bucketNext[static_cast<size_t>(i)] = g.bucketHead[static_cast<size_t>(cell)];
    g.bucketHead[static_cast<size_t>(cell)] = i;
  }

  // ── spawn nodes, core, vis, power ──
  g.spawnNodes.clear();
  for (int s = 0; s < arena.spawnCount; ++s) {
    const Vec3 p = {arena.spawns[s * 3], arena.spawns[s * 3 + 1], arena.spawns[s * 3 + 2]};
    g.spawnNodes.push_back(g.nearestNode(p, 4.0f));
  }
  std::vector<int> seeds;
  for (int s : g.spawnNodes) {
    if (s >= 0) seeds.push_back(s);
  }
  std::vector<unsigned char> fwd(static_cast<size_t>(n), 0);
  std::vector<unsigned char> back(static_cast<size_t>(n), 0);
  std::vector<std::vector<int>> rev(static_cast<size_t>(n));
  for (int i = 0; i < n; ++i) {
    const NavNode& node = g.nodes[static_cast<size_t>(i)];
    for (int k = 0; k < node.linkCount; ++k) {
      rev[static_cast<size_t>(g.links[static_cast<size_t>(node.firstLink + k)].to)].push_back(i);
    }
  }
  std::vector<int> stack;
  for (int s : seeds) fwd[static_cast<size_t>(s)] = 1;
  stack = seeds;
  while (!stack.empty()) {
    const int i = stack.back();
    stack.pop_back();
    const NavNode& node = g.nodes[static_cast<size_t>(i)];
    for (int k = 0; k < node.linkCount; ++k) {
      const int j = g.links[static_cast<size_t>(node.firstLink + k)].to;
      if (fwd[static_cast<size_t>(j)]) continue;
      fwd[static_cast<size_t>(j)] = 1;
      stack.push_back(j);
    }
  }
  for (int s : seeds) back[static_cast<size_t>(s)] = 1;
  stack = seeds;
  while (!stack.empty()) {
    const int i = stack.back();
    stack.pop_back();
    for (int j : rev[static_cast<size_t>(i)]) {
      if (back[static_cast<size_t>(j)]) continue;
      back[static_cast<size_t>(j)] = 1;
      stack.push_back(j);
    }
  }
  g.core.clear();
  for (int i = 0; i < n; ++i) {
    g.nodes[static_cast<size_t>(i)].core = fwd[static_cast<size_t>(i)] && back[static_cast<size_t>(i)];
    if (g.nodes[static_cast<size_t>(i)].core) g.core.push_back(i);
  }

  // Sampled visibility: the share of the core a spot can see (eye -> chest).
  Rng rng(0x1b07u + static_cast<std::uint32_t>(n) * 2654435761u);
  const int K = 20;
  if (g.core.size() > 1) {
    for (int id : g.core) {
      NavNode& node = g.nodes[static_cast<size_t>(id)];
      const Vec3 from = {node.x, node.y + kBotEyeUp, node.z};
      int seen = 0;
      for (int k = 0; k < K; ++k) {
        const int pick = g.core[static_cast<size_t>(rng.next() * static_cast<float>(g.core.size()))];
        const NavNode& o = g.nodes[static_cast<size_t>(pick)];
        const Vec3 to = {o.x, o.y + 1.1f, o.z};
        if (std::sqrt(dist2(to.x, to.z, from.x, from.z)) > 70.0f) continue;
        if (g.index.segmentClear(from, to)) ++seen;
      }
      node.vis = static_cast<float>(seen) / static_cast<float>(K);
    }
  }
  g.power = g.core;
  std::stable_sort(g.power.begin(), g.power.end(), [&](int p, int q) {
    const NavNode& a = g.nodes[static_cast<size_t>(p)];
    const NavNode& b = g.nodes[static_cast<size_t>(q)];
    const float pa = a.vis + std::fmin(1.0f, (a.y - g.index.floorY) / 8.0f) * 0.35f;
    const float pb = b.vis + std::fmin(1.0f, (b.y - g.index.floorY) / 8.0f) * 0.35f;
    return pa > pb;
  });

  const auto t1 = std::chrono::steady_clock::now();
  g.buildMs = std::chrono::duration<float, std::milli>(t1 - t0).count();
}

} // namespace

const NavGraph& navFor(const Arena& arena) {
  static std::vector<std::unique_ptr<NavGraph>> cache;
  const char* id = arena.id ? arena.id : "";
  for (const auto& g : cache) {
    // Keyed by id, not by address: a caller can build an arena that lands on an
    // address an earlier one used. A stale graph would then hand the bot the
    // wrong collision index — line of sight straight through walls.
    if (g->id == id) {
      g->arena = &arena; // point the graph at the live arena again
      return *g;
    }
  }
  auto g = std::make_unique<NavGraph>();
  buildGraph(arena, *g);
  cache.push_back(std::move(g));
  return *cache.back();
}

void rankSpawns(const Arena& arena, const Vec3* avoid, int avoidCount, std::vector<Vec3>& out) {
  out.clear();
  for (int s = 0; s < arena.spawnCount; ++s) {
    Vec3 p = {arena.spawns[s * 3], arena.spawns[s * 3 + 1], arena.spawns[s * 3 + 2]};
    out.push_back(p);
  }
  if (avoidCount <= 0) return;
  std::stable_sort(out.begin(), out.end(), [&](Vec3 a, Vec3 b) {
    float da = std::numeric_limits<float>::infinity();
    float db = std::numeric_limits<float>::infinity();
    for (int i = 0; i < avoidCount; ++i) {
      const float x = a.x - avoid[i].x;
      const float y = a.y - avoid[i].y;
      const float z = a.z - avoid[i].z;
      da = std::fmin(da, std::sqrt(x * x + y * y + z * z));
      const float x2 = b.x - avoid[i].x;
      const float y2 = b.y - avoid[i].y;
      const float z2 = b.z - avoid[i].z;
      db = std::fmin(db, std::sqrt(x2 * x2 + y2 * y2 + z2 * z2));
    }
    return da > db;
  });
}

} // namespace lined
