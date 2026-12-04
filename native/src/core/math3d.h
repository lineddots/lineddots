// Minimal 3D math for the native client. Header-only, no dependencies, so the
// same code compiles under MSVC (the app) and g++ (the core tests).
//
// Conventions (kept identical everywhere to avoid a transposed-matrix bug):
//   • vectors are column-ish values multiplied on the LEFT of row-vector
//     matrices: clip = point * view * projection;
//   • Mat4 stores 16 floats row-major, m[row * 4 + col];
//   • world is +y up, metres; the camera looks down +z in view space (LH).
#pragma once

#include <cmath>

namespace lined {

constexpr float kPi = 3.14159265358979323846f;
inline float radians(float deg) { return deg * (kPi / 180.0f); }

struct Vec3 {
  float x = 0.0f, y = 0.0f, z = 0.0f;
};

inline Vec3 operator+(Vec3 a, Vec3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
inline Vec3 operator-(Vec3 a, Vec3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
inline Vec3 operator-(Vec3 a) { return {-a.x, -a.y, -a.z}; }
inline Vec3 operator*(Vec3 a, float s) { return {a.x * s, a.y * s, a.z * s}; }
inline Vec3 operator*(float s, Vec3 a) { return a * s; }
inline Vec3& operator+=(Vec3& a, Vec3 b) { a = a + b; return a; }
inline Vec3& operator-=(Vec3& a, Vec3 b) { a = a - b; return a; }
inline Vec3& operator*=(Vec3& a, float s) { a = a * s; return a; }

inline float dot(Vec3 a, Vec3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline Vec3 cross(Vec3 a, Vec3 b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
inline float lengthSq(Vec3 a) { return dot(a, a); }
inline float length(Vec3 a) { return std::sqrt(lengthSq(a)); }
inline Vec3 normalize(Vec3 a) {
  const float l = length(a);
  return l > 1e-6f ? a * (1.0f / l) : Vec3{0.0f, 0.0f, 1.0f};
}
inline float clampf(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }
inline float lerp(float a, float b, float t) { return a + (b - a) * t; }

// Direction from yaw/pitch (radians). yaw 0 looks down +z, +yaw turns right;
// pitch is positive looking up (clamped by the caller).
inline Vec3 dirFromAngles(float yaw, float pitch) {
  const float cp = std::cos(pitch);
  return {std::sin(yaw) * cp, std::sin(pitch), std::cos(yaw) * cp};
}

// Row-major 4x4. Rotation/translation matrices are built as row-vector forms,
// i.e. `p * M` applies them in the order they are multiplied.
struct Mat4 {
  float m[16] = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};

  static Mat4 identity() { return Mat4{}; }
  float at(int row, int col) const { return m[row * 4 + col]; }
  float& at(int row, int col) { return m[row * 4 + col]; }
};

inline Mat4 operator*(const Mat4& a, const Mat4& b) {
  Mat4 out;
  for (int r = 0; r < 4; ++r) {
    for (int c = 0; c < 4; ++c) {
      float sum = 0.0f;
      for (int k = 0; k < 4; ++k) sum += a.at(r, k) * b.at(k, c);
      out.at(r, c) = sum;
    }
  }
  return out;
}

// Transform a point by a row-vector matrix (w = 1); returns xyz, drops w.
inline Vec3 transformPoint(const Mat4& m, Vec3 p) {
  const float x = p.x * m.at(0, 0) + p.y * m.at(1, 0) + p.z * m.at(2, 0) + m.at(3, 0);
  const float y = p.x * m.at(0, 1) + p.y * m.at(1, 1) + p.z * m.at(2, 1) + m.at(3, 1);
  const float z = p.x * m.at(0, 2) + p.y * m.at(1, 2) + p.z * m.at(2, 2) + m.at(3, 2);
  return {x, y, z};
}

// Left-handed view matrix for a camera at `eye` looking along `forward`.
inline Mat4 viewLh(Vec3 eye, Vec3 forward, Vec3 up = {0.0f, 1.0f, 0.0f}) {
  const Vec3 f = normalize(forward);
  Vec3 r = cross(up, f);
  if (lengthSq(r) < 1e-8f) r = cross({0.0f, 0.0f, 1.0f}, f); // looking straight up/down
  r = normalize(r);
  const Vec3 u = cross(f, r);

  Mat4 out;
  out.at(0, 0) = r.x; out.at(1, 0) = r.y; out.at(2, 0) = r.z; out.at(3, 0) = -dot(r, eye);
  out.at(0, 1) = u.x; out.at(1, 1) = u.y; out.at(2, 1) = u.z; out.at(3, 1) = -dot(u, eye);
  out.at(0, 2) = f.x; out.at(1, 2) = f.y; out.at(2, 2) = f.z; out.at(3, 2) = -dot(f, eye);
  out.at(0, 3) = 0.0f; out.at(1, 3) = 0.0f; out.at(2, 3) = 0.0f; out.at(3, 3) = 1.0f;
  return out;
}

// Left-handed perspective, depth 0..1 (D3D convention).
inline Mat4 perspectiveLh(float fovYRad, float aspect, float zn, float zf) {
  const float h = 1.0f / std::tan(fovYRad * 0.5f);
  const float w = h / (aspect > 1e-6f ? aspect : 1.0f);
  Mat4 out;
  out.m[0] = w; out.m[1] = 0; out.m[2] = 0; out.m[3] = 0;
  out.m[4] = 0; out.m[5] = h; out.m[6] = 0; out.m[7] = 0;
  out.m[8] = 0; out.m[9] = 0; out.m[10] = zf / (zf - zn); out.m[11] = 1;
  out.m[12] = 0; out.m[13] = 0; out.m[14] = -zn * zf / (zf - zn); out.m[15] = 0;
  return out;
}

// Left-handed orthographic projection mapping (0,0) to the top-left of the
// viewport and (w,h) to the bottom-right — the HUD/menu coordinate space.
inline Mat4 orthoLh(float w, float h, float zn = 0.0f, float zf = 1.0f) {
  Mat4 out;
  out.at(0, 0) = 2.0f / (w > 1e-6f ? w : 1.0f);
  out.at(1, 1) = -2.0f / (h > 1e-6f ? h : 1.0f);
  out.at(2, 2) = 1.0f / (zf - zn);
  out.at(3, 0) = -1.0f;
  out.at(3, 1) = 1.0f;
  out.at(3, 2) = -zn / (zf - zn);
  out.at(3, 3) = 1.0f;
  return out;
}

} // namespace lined
