#include "collide.hpp"

#include <algorithm>
#include <cmath>

namespace lined {
namespace {

constexpr float kEps = 1e-4f;

inline bool overlap(const Vec3& minA, const Vec3& maxA, const Vec3& minB, const Vec3& maxB) {
  return minA.x < maxB.x && maxA.x > minB.x && minA.y < maxB.y && maxA.y > minB.y && minA.z < maxB.z &&
         maxA.z > minB.z;
}

}  // namespace

MoveResult movePlayer(const Vec3& pos, const Vec3& size, const Vec3& delta, const std::vector<Box>& boxes) {
  float nx = pos.x;
  float ny = pos.y;
  float nz = pos.z;
  const float hx = size.x * 0.5f;
  const float hz = size.z * 0.5f;
  MoveResult out;

  nx += delta.x;
  for (const Box& b : boxes) {
    if (!overlap({nx - hx, ny, nz - hz}, {nx + hx, ny + size.y, nz + hz}, b.min, b.max)) continue;
    if (delta.x > 0.0f) {
      nx = b.min.x - hx - kEps;
      out.wallNormal = {-1.0f, 0.0f, 0.0f};
    } else if (delta.x < 0.0f) {
      nx = b.max.x + hx + kEps;
      out.wallNormal = {1.0f, 0.0f, 0.0f};
    }
    out.hasWallNormal = true;
    out.blockedX = true;
  }

  nz += delta.z;
  for (const Box& b : boxes) {
    if (!overlap({nx - hx, ny, nz - hz}, {nx + hx, ny + size.y, nz + hz}, b.min, b.max)) continue;
    if (delta.z > 0.0f) {
      nz = b.min.z - hz - kEps;
      out.wallNormal = {0.0f, 0.0f, -1.0f};
    } else if (delta.z < 0.0f) {
      nz = b.max.z + hz + kEps;
      out.wallNormal = {0.0f, 0.0f, 1.0f};
    }
    out.hasWallNormal = true;
    out.blockedZ = true;
  }

  ny += delta.y;
  for (const Box& b : boxes) {
    if (!overlap({nx - hx, ny, nz - hz}, {nx + hx, ny + size.y, nz + hz}, b.min, b.max)) continue;
    if (delta.y > 0.0f) {
      ny = b.min.y - size.y - kEps;
    } else if (delta.y < 0.0f) {
      ny = b.max.y + kEps;
      out.groundContact = true;
    }
    out.blockedY = true;
  }

  out.position = {nx, ny, nz};
  return out;
}

bool rayBox(const Vec3& o, const Vec3& d, const Box& b, float& t, Vec3& normal) {
  float tmin = -INFINITY;
  float tmax = INFINITY;
  int axis = -1;
  float sign = 0.0f;
  const float origin[3] = {o.x, o.y, o.z};
  const float dir[3] = {d.x, d.y, d.z};
  const float lo[3] = {b.min.x, b.min.y, b.min.z};
  const float hi[3] = {b.max.x, b.max.y, b.max.z};
  for (int i = 0; i < 3; ++i) {
    if (std::fabs(dir[i]) < 1e-8f) {
      if (origin[i] < lo[i] || origin[i] > hi[i]) return false;
      continue;
    }
    float t1 = (lo[i] - origin[i]) / dir[i];
    float t2 = (hi[i] - origin[i]) / dir[i];
    float s = -1.0f;
    if (t1 > t2) {
      std::swap(t1, t2);
      s = 1.0f;
    }
    if (t1 > tmin) {
      tmin = t1;
      axis = i;
      sign = s;
    }
    tmax = std::min(tmax, t2);
    if (tmin > tmax) return false;
  }
  if (axis < 0 || tmin < 0.0f) return false;
  t = tmin;
  normal = {0.0f, 0.0f, 0.0f};
  if (axis == 0) normal.x = sign;
  else if (axis == 1) normal.y = sign;
  else normal.z = sign;
  return true;
}

bool rayAabbT(const Vec3& o, const Vec3& d, const Vec3& min, const Vec3& max, float& t) {
  Box b{min, max, {}};
  Vec3 normal;
  return rayBox(o, d, b, t, normal);
}

bool rayHitbox(const Vec3& o, const Vec3& d, const Vec3& base, float radius, float height, float& t) {
  const Vec3 min{base.x - radius, base.y, base.z - radius};
  const Vec3 max{base.x + radius, base.y + height, base.z + radius};
  return rayAabbT(o, d, min, max, t);
}

bool clearLine(const Vec3& a, const Vec3& b, const std::vector<Box>& boxes) {
  const Vec3 delta = b - a;
  const float dist = length(delta);
  if (dist < 1e-5f) return true;
  const Vec3 d = delta / dist;
  float t = 0.0f;
  Vec3 normal;
  for (const Box& box : boxes) {
    if (rayBox(a, d, box, t, normal) && t < dist) return false;
  }
  return true;
}

}  // namespace lined
