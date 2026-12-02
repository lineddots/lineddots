// Tiny math layer for the native engine. Header-only, no dependencies.
//
// Deliberately the same conventions as the web client's Three.js code:
//   * right-handed, +Y up, -Z forward (a yaw of 0 looks down -Z)
//   * column-major 4x4 matrices (what OpenGL wants), stored as m[16]
//     where m[col * 4 + row]
#pragma once

#include <algorithm>
#include <cmath>

namespace lined {

constexpr float kPi = 3.14159265358979323846f;
constexpr float kTau = 6.28318530717958647692f;

inline float clampf(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }
inline float lerpf(float a, float b, float t) { return a + (b - a) * t; }
inline float smoothstepf(float a, float b, float x) {
  const float u = clampf((x - a) / (b - a), 0.0f, 1.0f);
  return u * u * (3.0f - 2.0f * u);
}
// Frame-rate independent exponential approach: the engine-wide smoothing form
// (`1 - exp(-k*dt)`), so nothing is tied to a frame rate.
inline float approachf(float cur, float target, float rate, float dt) {
  return cur + (target - cur) * (1.0f - std::exp(-rate * dt));
}
inline float wrapPi(float a) {
  while (a > kPi) a -= kTau;
  while (a < -kPi) a += kTau;
  return a;
}
inline float signf(float v) { return v < 0.0f ? -1.0f : 1.0f; }

struct Vec2 {
  float x = 0.0f, y = 0.0f;
  Vec2() = default;
  Vec2(float x_, float y_) : x(x_), y(y_) {}
};

struct Vec3 {
  float x = 0.0f, y = 0.0f, z = 0.0f;
  Vec3() = default;
  Vec3(float x_, float y_, float z_) : x(x_), y(y_), z(z_) {}

  Vec3 operator+(const Vec3& o) const { return {x + o.x, y + o.y, z + o.z}; }
  Vec3 operator-(const Vec3& o) const { return {x - o.x, y - o.y, z - o.z}; }
  Vec3 operator*(float s) const { return {x * s, y * s, z * s}; }
  Vec3 operator/(float s) const { return {x / s, y / s, z / s}; }
  Vec3 operator-() const { return {-x, -y, -z}; }
  Vec3& operator+=(const Vec3& o) { x += o.x; y += o.y; z += o.z; return *this; }
  Vec3& operator-=(const Vec3& o) { x -= o.x; y -= o.y; z -= o.z; return *this; }
  Vec3& operator*=(float s) { x *= s; y *= s; z *= s; return *this; }
};

inline float dot(const Vec3& a, const Vec3& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline Vec3 cross(const Vec3& a, const Vec3& b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
inline float length(const Vec3& v) { return std::sqrt(dot(v, v)); }
inline float lengthSq(const Vec3& v) { return dot(v, v); }
inline float lengthXZ(const Vec3& v) { return std::sqrt(v.x * v.x + v.z * v.z); }
inline Vec3 normalize(const Vec3& v) {
  const float l = length(v);
  return l > 1e-8f ? v / l : Vec3{0.0f, 0.0f, 0.0f};
}
inline Vec3 vmin(const Vec3& a, const Vec3& b) {
  return {std::min(a.x, b.x), std::min(a.y, b.y), std::min(a.z, b.z)};
}
inline Vec3 vmax(const Vec3& a, const Vec3& b) {
  return {std::max(a.x, b.x), std::max(a.y, b.y), std::max(a.z, b.z)};
}
inline Vec3 lerp(const Vec3& a, const Vec3& b, float t) {
  return {lerpf(a.x, b.x, t), lerpf(a.y, b.y, t), lerpf(a.z, b.z, t)};
}

struct Color {
  float r = 1.0f, g = 1.0f, b = 1.0f, a = 1.0f;
  Color() = default;
  Color(float r_, float g_, float b_, float a_ = 1.0f) : r(r_), g(g_), b(b_), a(a_) {}
  Color operator*(float s) const { return {r * s, g * s, b * s, a}; }
  Color operator+(const Color& o) const { return {r + o.r, g + o.g, b + o.b, a}; }
  Color withAlpha(float alpha) const { return {r, g, b, alpha}; }
};

inline Color colorFromHex(unsigned hex, Color out = Color()) {
  out.r = static_cast<float>((hex >> 16) & 0xff) / 255.0f;
  out.g = static_cast<float>((hex >> 8) & 0xff) / 255.0f;
  out.b = static_cast<float>(hex & 0xff) / 255.0f;
  return out;
}

// ── 4x4 matrices ──────────────────────────────────────────────────────────
struct Mat4 {
  float m[16] = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};

  static Mat4 identity() { return Mat4{}; }

  static Mat4 perspective(float fovYRad, float aspect, float zNear, float zFar) {
    Mat4 out;
    const float f = 1.0f / std::tan(fovYRad * 0.5f);
    out.m[0] = f / aspect;
    out.m[5] = f;
    out.m[10] = (zFar + zNear) / (zNear - zFar);
    out.m[11] = -1.0f;
    out.m[14] = (2.0f * zFar * zNear) / (zNear - zFar);
    out.m[15] = 0.0f;
    return out;
  }

  static Mat4 ortho(float l, float r, float b, float t, float n, float f) {
    Mat4 out;
    out.m[0] = 2.0f / (r - l);
    out.m[5] = 2.0f / (t - b);
    out.m[10] = -2.0f / (f - n);
    out.m[12] = -(r + l) / (r - l);
    out.m[13] = -(t + b) / (t - b);
    out.m[14] = -(f + n) / (f - n);
    return out;
  }

  static Mat4 lookAt(const Vec3& eye, const Vec3& center, const Vec3& up) {
    const Vec3 f = normalize(center - eye);
    const Vec3 s = normalize(cross(f, up));
    const Vec3 u = cross(s, f);
    Mat4 out;
    out.m[0] = s.x;  out.m[4] = s.y;  out.m[8] = s.z;   out.m[12] = -dot(s, eye);
    out.m[1] = u.x;  out.m[5] = u.y;  out.m[9] = u.z;   out.m[13] = -dot(u, eye);
    out.m[2] = -f.x; out.m[6] = -f.y; out.m[10] = -f.z; out.m[14] = dot(f, eye);
    out.m[3] = 0.0f; out.m[7] = 0.0f; out.m[11] = 0.0f; out.m[15] = 1.0f;
    return out;
  }

  Mat4 operator*(const Mat4& o) const {
    Mat4 out;
    for (int c = 0; c < 4; ++c) {
      for (int r = 0; r < 4; ++r) {
        float sum = 0.0f;
        for (int k = 0; k < 4; ++k) sum += m[k * 4 + r] * o.m[c * 4 + k];
        out.m[c * 4 + r] = sum;
      }
    }
    return out;
  }

  // Transform a point into clip space (w kept, needed for perspective divide).
  void transformPoint(const Vec3& p, float out[4]) const {
    out[0] = m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12];
    out[1] = m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13];
    out[2] = m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14];
    out[3] = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
  }
};

struct AABB {
  Vec3 min, max;
  Vec3 center() const { return (min + max) * 0.5f; }
  Vec3 size() const { return max - min; }
};

}  // namespace lined
