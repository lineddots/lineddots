// Offline preview of the native client's scene: the same world mesh, the same
// light selection and the same shading maths as src/platform/renderer.cpp,
// rasterised on the CPU so the look can be inspected without Windows/D3D11.
//
// This is a development tool, not part of the app. Build it anywhere:
//
//   g++ -std=c++20 -O2 -I native/src/core -I native/src/platform \
//       native/tools/preview.cpp native/src/platform/world.cpp \
//       native/src/core/*.cpp native/src/gen/arena_data.cpp -o preview
//   ./preview causeway /tmp/causeway.ppm 1280 800
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>

#include "arena.h"
#include "lightset.h"
#include "math3d.h"
#include "player.h"
#include "world.h"

using namespace lined;

namespace {

struct View {
  Vec3 eye;
  Vec3 forward;
  Mat4 view;
  Mat4 proj;
  float tanHalf = 0.7f;
  float aspect = 1.6f;
  int w = 1280;
  int h = 800;
};

int g_w = 1280, g_h = 800;

float hash21(float x, float y) {
  const float s = std::sin(x * 127.1f + y * 311.7f) * 43758.5453f;
  return s - std::floor(s);
}

float vnoise(float x, float y) {
  const float ix = std::floor(x), iy = std::floor(y);
  const float fx = x - ix, fy = y - iy;
  const float ux = fx * fx * (3.0f - 2.0f * fx);
  const float uy = fy * fy * (3.0f - 2.0f * fy);
  const float a = hash21(ix, iy);
  const float b = hash21(ix + 1.0f, iy);
  const float c = hash21(ix, iy + 1.0f);
  const float d = hash21(ix + 1.0f, iy + 1.0f);
  const float top = a + (b - a) * ux;
  const float bot = c + (d - c) * ux;
  return top + (bot - top) * uy;
}

float fbm(float x, float y) {
  float s = 0.0f, a = 0.5f;
  for (int i = 0; i < 4; ++i) {
    s += a * vnoise(x, y);
    x *= 2.03f;
    y *= 2.03f;
    a *= 0.5f;
  }
  return s;
}

float sat(float v) { return v < 0.0f ? 0.0f : (v > 1.0f ? 1.0f : v); }

float smoothstep(float e0, float e1, float x) {
  const float t = sat((x - e0) / (e1 - e0 + 1e-6f));
  return t * t * (3.0f - 2.0f * t);
}

Vec3 aces(Vec3 x) {
  auto f = [](float v) {
    const float a = 2.51f, b = 0.03f, c = 2.43f, d = 0.59f, e = 0.14f;
    return sat((v * (a * v + b)) / (v * (c * v + d) + e));
  };
  return {f(x.x), f(x.y), f(x.z)};
}

Vec3 display(Vec3 hdr, float exposure) {
  const Vec3 t = aces(hdr * exposure);
  return {std::pow(t.x, 1.0f / 2.2f), std::pow(t.y, 1.0f / 2.2f), std::pow(t.z, 1.0f / 2.2f)};
}

// ── sky (port of PSSky) ──
Vec3 skyColor(Vec3 dir, const Theme& theme) {
  const SkyStyle& sky = theme.sky;
  const Vec3 top = {sky.topR, sky.topG, sky.topB};
  const Vec3 hor = {sky.horizonR, sky.horizonG, sky.horizonB};
  const Vec3 mid = {sky.midR, sky.midG, sky.midB};
  const Vec3 sun = {sky.sunR, sky.sunG, sky.sunB};
  const float e = dir.y;
  Vec3 col;

  if (sky.mode == kSkySpace) {
    const float t = sat(e * 1.6f + 0.28f);
    col = hor + (top - hor) * t;
    const float gx = dir.x / (std::fabs(e) + 0.35f);
    const float gz = dir.z / (std::fabs(e) + 0.35f);
    const float n1 = fbm(gx * 1.6f + 4.0f, gz * 1.6f + 4.0f);
    const float n2 = fbm(gx * 3.1f - 7.0f, gz * 3.1f - 7.0f);
    const float lane = smoothstep(0.35f, 0.95f, n1) * (1.0f - smoothstep(0.55f, 1.0f, n2));
    auto addNeb = [&](int i, float k) {
      col.x += sky.nebulaR[i] * k;
      col.y += sky.nebulaG[i] * k;
      col.z += sky.nebulaB[i] * k;
    };
    const float haze = smoothstep(-0.15f, 0.35f, e);
    addNeb(0, lane * 0.34f * haze);
    addNeb(1, smoothstep(0.45f, 1.0f, n2) * 0.2f * haze);
    addNeb(2, smoothstep(0.55f, 1.0f, fbm(gx * 0.9f - 2.0f, gz * 0.9f - 2.0f)) * 0.16f * haze);
    col = col + mid * (0.3f * (1.0f - t));
  } else if (sky.mode == kSkyDusk) {
    const float band = smoothstep(-0.05f, sky.band, e);
    col = hor + (mid - hor) * band;
    col = col + (top - col) * smoothstep(sky.band, 0.85f, e);
    const Vec3 sd = normalize({theme.sunX, theme.sunY, theme.sunZ});
    const float d = dir.x * sd.x + dir.y * sd.y + dir.z * sd.z;
    col = col + sun * (std::pow(sat(d), 24.0f) * sky.sunGlow);
    col = col + sun * (smoothstep(std::cos(sky.sunSize), std::cos(sky.sunSize * 0.55f), d) * 1.4f);
  } else if (sky.mode == kSkyNight) {
    col = hor + (top - hor) * sat(e * 1.5f + 0.1f);
    col = col + mid * (std::exp(-std::fmax(e, 0.0f) * 9.0f) * 0.7f);
    col = col + sun * (std::exp(-std::fmax(e, 0.0f) * 26.0f) * 0.35f);
  } else if (sky.mode == kSkyInterior) {
    col = top;
  } else {
    col = hor + (top - hor) * sat(e * 1.2f + 0.18f);
  }

  if (sky.stars > 0.0f && e > -0.02f) {
    const float sx = dir.x * 320.0f / (std::fabs(e) + 0.28f);
    const float sz = dir.z * 320.0f / (std::fabs(e) + 0.28f);
    const float cell = hash21(std::floor(sx), std::floor(sz));
    float s = (cell > 0.9965f ? 1.0f : 0.0f) *
              (0.45f + 0.55f * hash21(std::floor(sx) + 3.1f, std::floor(sz)));
    s *= smoothstep(-0.02f, 0.25f, e);
    const float fx = (sx - std::floor(sx)) - 0.5f;
    const float fz = (sz - std::floor(sz)) - 0.5f;
    s *= sat(1.0f - (fx * fx + fz * fz) * 9.0f);
    col = col + Vec3{s, s, s} * (s * sky.stars);
  }
  return col;
}

// ── shading (port of PSMain) ──
struct Frag {
  Vec3 world;
  Vec3 nrm;
  Vec3 col;
  float slot;
  float u, v;
};

const LightSample* g_lights = nullptr;
int g_lightCount = 0;
const Theme* g_theme = nullptr;
Vec3 g_eye;

Vec3 shade(const Frag& f) {
  const Theme& theme = *g_theme;
  const float nrmLen2 = f.nrm.x * f.nrm.x + f.nrm.y * f.nrm.y + f.nrm.z * f.nrm.z;
  if (nrmLen2 < 0.25f || f.slot < 0.0f) return f.col * 1.6f; // emissive

  int slot = static_cast<int>(f.slot);
  if (slot < 0) slot = 0;
  if (slot > 5) slot = 5;
  const SlotStyle& st = theme.slots[slot];
  const Vec3 base = {st.baseR, st.baseG, st.baseB};
  const Vec3 seamCol = {st.seamR, st.seamG, st.seamB};
  const Vec3 lineCol = {st.lineR, st.lineG, st.lineB};

  const float uu = f.u * 2.0f, vv = f.v * 2.0f;
  const float fx = uu - std::floor(uu), fy = vv - std::floor(vv);
  const float ex = std::fmin(fx, 1.0f - fx), ey = std::fmin(fy, 1.0f - fy);
  const float edge = std::fmin(ex, ey);
  const float plate = smoothstep(0.02f, 0.095f, edge);
  const float bevel = smoothstep(0.095f, 0.125f, edge) * (1.0f - smoothstep(0.125f, 0.20f, edge));

  Vec3 albedo = seamCol + (base - seamCol) * plate;
  albedo = albedo + (lineCol - albedo) * (bevel * 0.6f);
  float tu = 0.0f, tv = 0.0f;
  if (std::fabs(f.nrm.y) > 0.5f) {
    tu = f.world.x;
    tv = f.world.z;
  } else if (std::fabs(f.nrm.x) > 0.5f) {
    tu = f.world.z;
    tv = f.world.y;
  } else {
    tu = f.world.x;
    tv = f.world.y;
  }
  albedo = albedo * (0.90f + 0.16f * vnoise(tu * 0.35f, tv * 0.35f));
  albedo = {albedo.x * f.col.x, albedo.y * f.col.y, albedo.z * f.col.z};

  const Vec3 n = normalize(f.nrm);
  const Vec3 V = normalize(g_eye - f.world);

  // The browser client's ambient/hemi terms come from a baked lightmap that
  // already includes bounce; realtime needs a larger constant to match.
  const float ambGain = 3.0f, hemiGain = 2.2f;
  Vec3 lit = {theme.ambientR * ambGain, theme.ambientG * ambGain, theme.ambientB * ambGain};
  const float up = sat(n.y * 0.5f + 0.5f);
  lit.x += theme.hemiSkyR * theme.hemiIntensity * up * hemiGain + theme.hemiGroundR * theme.hemiIntensity * (1.0f - up) * hemiGain;
  lit.y += theme.hemiSkyG * theme.hemiIntensity * up * hemiGain + theme.hemiGroundG * theme.hemiIntensity * (1.0f - up) * hemiGain;
  lit.z += theme.hemiSkyB * theme.hemiIntensity * up * hemiGain + theme.hemiGroundB * theme.hemiIntensity * (1.0f - up) * hemiGain;

  const Vec3 sunL = normalize({theme.sunX, theme.sunY, theme.sunZ});
  const float sunNdl = sat(n.x * sunL.x + n.y * sunL.y + n.z * sunL.z);
  lit.x += theme.sunR * theme.sunIntensity * sunNdl;
  lit.y += theme.sunG * theme.sunIntensity * sunNdl;
  lit.z += theme.sunB * theme.sunIntensity * sunNdl;

  const Vec3 fillL = normalize({theme.fillX, theme.fillY, theme.fillZ});
  const float fillNdl = sat(n.x * fillL.x + n.y * fillL.y + n.z * fillL.z);
  lit.x += theme.fillR * theme.fillIntensity * fillNdl;
  lit.y += theme.fillG * theme.fillIntensity * fillNdl;
  lit.z += theme.fillB * theme.fillIntensity * fillNdl;

  for (int k = 0; k < g_lightCount; ++k) {
    const LightSample& l = g_lights[k];
    const Vec3 d = l.pos - f.world;
    const float dist = length(d);
    const float range = l.range > 0.5f ? l.range : 0.5f;
    float att = sat(1.0f - dist / range);
    att *= att;
    if (att <= 0.0f) continue;
    const Vec3 L = d * (1.0f / std::fmax(dist, 0.001f));
    float cone = 1.0f;
    if (l.spotAngle > 0.0f) {
      const float cosA = std::cos(l.spotAngle);
      const float cd = -L.x * l.spotDir.x - L.y * l.spotDir.y - L.z * l.spotDir.z;
      cone = sat((cd - cosA) / std::fmax(1e-3f, 1.0f - cosA));
      cone *= cone;
    }
    const float ndl = sat(n.x * L.x + n.y * L.y + n.z * L.z) * 0.85f + 0.15f;
    const float k2 = att * ndl * cone * (l.intensity / 130.0f);
    lit.x += l.color.x * k2;
    lit.y += l.color.y * k2;
    lit.z += l.color.z * k2;
  }

  const float brdf = 0.31830988f;
  Vec3 color = {albedo.x * lit.x * brdf, albedo.y * lit.y * brdf, albedo.z * lit.z * brdf};

  const Vec3 H = normalize(sunL + V);
  const float spec = std::pow(sat(n.x * H.x + n.y * H.y + n.z * H.z), 48.0f) * 0.1f *
                     (1.0f - sat(st.roughness));
  color = color + Vec3{theme.sunR, theme.sunG, theme.sunB} * (theme.sunIntensity * spec);

  const float viewDist = length(g_eye - f.world);
  const float fog = sat((viewDist - theme.fogNear) / std::fmax(1.0f, theme.fogFar - theme.fogNear));
  const Vec3 fogc = {theme.fogR, theme.fogG, theme.fogB};
  return color + (fogc - color) * (fog * fog * 0.92f);
}

// ── raster ──
struct RVert {
  float sx = 0, sy = 0, depth = 0, invW = 0;
  float u = 0, v = 0;
  float wx = 0, wy = 0, wz = 0;
  Vec3 nrm, col;
  float slot = -1;
};

struct SVert {
  Vec3 vs;
  Vertex v;
};

std::vector<float> g_color;
std::vector<float> g_depth;

constexpr float kNearZ = 0.12f;

// Sutherland-Hodgman against the near plane, in view space, so big slabs that
// straddle the camera still draw (the GPU clips this in hardware).
std::vector<SVert> clipNear(const std::vector<SVert>& poly) {
  std::vector<SVert> out;
  const size_t n = poly.size();
  if (n < 3) return out;
  for (size_t i = 0; i < n; ++i) {
    const SVert& a = poly[i];
    const SVert& b = poly[(i + 1) % n];
    const bool ain = a.vs.z >= kNearZ;
    const bool bin = b.vs.z >= kNearZ;
    if (ain) out.push_back(a);
    if (ain != bin) {
      const float t = (kNearZ - a.vs.z) / (b.vs.z - a.vs.z);
      SVert c;
      c.vs = a.vs + (b.vs - a.vs) * t;
      auto L = [t](float x, float y) { return x + (y - x) * t; };
      c.v.x = L(a.v.x, b.v.x);
      c.v.y = L(a.v.y, b.v.y);
      c.v.z = L(a.v.z, b.v.z);
      c.v.nx = L(a.v.nx, b.v.nx);
      c.v.ny = L(a.v.ny, b.v.ny);
      c.v.nz = L(a.v.nz, b.v.nz);
      c.v.r = L(a.v.r, b.v.r);
      c.v.g = L(a.v.g, b.v.g);
      c.v.b = L(a.v.b, b.v.b);
      c.v.a = L(a.v.a, b.v.a);
      c.v.u = L(a.v.u, b.v.u);
      c.v.v = L(a.v.v, b.v.v);
      c.v.slot = a.v.slot;
      out.push_back(c);
    }
  }
  return out;
}

bool toScreen(const View& view, const SVert& in, RVert& out) {
  const Vec3 cs = transformPoint(view.proj, in.vs);
  const float w = in.vs.z;
  out.sx = (cs.x / w * 0.5f + 0.5f) * static_cast<float>(view.w);
  out.sy = (1.0f - (cs.y / w * 0.5f + 0.5f)) * static_cast<float>(view.h);
  out.depth = cs.z / w;
  out.invW = 1.0f / w;
  out.u = in.v.u;
  out.v = in.v.v;
  out.wx = in.v.x;
  out.wy = in.v.y;
  out.wz = in.v.z;
  out.nrm = {in.v.nx, in.v.ny, in.v.nz};
  out.col = {in.v.r, in.v.g, in.v.b};
  out.slot = in.v.slot;
  return true;
}

void rasterScreenTriangle(const View& view, const RVert& va, const RVert& vb, const RVert& vc) {
  const float area = (vb.sx - va.sx) * (vc.sy - va.sy) - (vc.sx - va.sx) * (vb.sy - va.sy);
  if (std::fabs(area) < 1e-5f) return;
  const float inv = 1.0f / area;

  int minX = static_cast<int>(std::floor(std::fmin(va.sx, std::fmin(vb.sx, vc.sx))));
  int maxX = static_cast<int>(std::ceil(std::fmax(va.sx, std::fmax(vb.sx, vc.sx))));
  int minY = static_cast<int>(std::floor(std::fmin(va.sy, std::fmin(vb.sy, vc.sy))));
  int maxY = static_cast<int>(std::ceil(std::fmax(va.sy, std::fmax(vb.sy, vc.sy))));
  minX = std::max(minX, 0);
  minY = std::max(minY, 0);
  maxX = std::min(maxX, g_w - 1);
  maxY = std::min(maxY, g_h - 1);
  if (minX > maxX || minY > maxY) return;

  auto pw = [&](float wa, float wb, float wc, float xa, float xb, float xc) {
    return wa * va.invW * xa + wb * vb.invW * xb + wc * vc.invW * xc;
  };

  for (int y = minY; y <= maxY; ++y) {
    for (int x = minX; x <= maxX; ++x) {
      const float px = static_cast<float>(x) + 0.5f;
      const float py = static_cast<float>(y) + 0.5f;
      const float w0 = ((vb.sx - px) * (vc.sy - py) - (vc.sx - px) * (vb.sy - py)) * inv;
      const float w1 = ((vc.sx - px) * (va.sy - py) - (va.sx - px) * (vc.sy - py)) * inv;
      const float w2 = 1.0f - w0 - w1;
      if (w0 < -0.0001f || w1 < -0.0001f || w2 < -0.0001f) continue;

      const float depth = w0 * va.depth + w1 * vb.depth + w2 * vc.depth;
      const size_t idx = static_cast<size_t>(y) * g_w + x;
      if (depth >= g_depth[idx]) continue;

      const float invW = w0 * va.invW + w1 * vb.invW + w2 * vc.invW;
      const float rw = 1.0f / invW;

      Frag f;
      f.world = {pw(w0, w1, w2, va.wx, vb.wx, vc.wx) * rw, pw(w0, w1, w2, va.wy, vb.wy, vc.wy) * rw,
                 pw(w0, w1, w2, va.wz, vb.wz, vc.wz) * rw};
      f.nrm = va.nrm;
      f.col = va.col;
      f.u = pw(w0, w1, w2, va.u, vb.u, vc.u) * rw;
      f.v = pw(w0, w1, w2, va.v, vb.v, vc.v) * rw;
      f.slot = va.slot;

      g_depth[idx] = depth;
      const Vec3 c = display(shade(f), g_theme->exposure);
      g_color[idx * 3] = c.x;
      g_color[idx * 3 + 1] = c.y;
      g_color[idx * 3 + 2] = c.z;
    }
  }
}

void rasterTriangle(const View& view, const Vertex& a, const Vertex& b, const Vertex& c) {
  std::vector<SVert> poly(3);
  poly[0].v = a;
  poly[1].v = b;
  poly[2].v = c;
  poly[0].vs = transformPoint(view.view, {a.x, a.y, a.z});
  poly[1].vs = transformPoint(view.view, {b.x, b.y, b.z});
  poly[2].vs = transformPoint(view.view, {c.x, c.y, c.z});

  const std::vector<SVert> clipped = clipNear(poly);
  if (clipped.size() < 3) return;

  RVert first, prev;
  if (!toScreen(view, clipped[0], first)) return;
  toScreen(view, clipped[1], prev);
  for (size_t i = 1; i + 1 < clipped.size(); ++i) {
    RVert cur;
    if (!toScreen(view, clipped[i + 1], cur)) continue;
    rasterScreenTriangle(view, first, prev, cur);
    prev = cur;
  }
}

void writePpm(const char* path) {
  FILE* fp = std::fopen(path, "wb");
  if (!fp) return;
  std::fprintf(fp, "P6\n%d %d\n255\n", g_w, g_h);
  for (int i = 0; i < g_w * g_h * 3; ++i) {
    const unsigned char b = static_cast<unsigned char>(sat(g_color[i]) * 255.0f + 0.5f);
    std::fwrite(&b, 1, 1, fp);
  }
  std::fclose(fp);
}

} // namespace

int main(int argc, char** argv) {
  const char* mapId = argc > 1 ? argv[1] : "causeway";
  const char* outPath = argc > 2 ? argv[2] : "/tmp/preview.ppm";
  g_w = argc > 3 ? std::atoi(argv[3]) : 1280;
  g_h = argc > 4 ? std::atoi(argv[4]) : 800;

  const Arena* arena = findArena(mapId);
  if (!arena || !arena->theme) {
    std::printf("no arena/theme for %s\n", mapId);
    return 1;
  }

  WorldMesh mesh;
  buildWorld(*arena, mesh);
  std::printf("mesh: %zu lit, %zu emissive verts\n", mesh.lit.size(), mesh.emissive.size());

  View view;
  view.w = g_w;
  view.h = g_h;
  view.aspect = static_cast<float>(g_w) / static_cast<float>(g_h);
  view.tanHalf = std::tan(1.22f * 0.5f);

  const Vec3 center = {(arena->minX + arena->maxX) * 0.5f, 10.0f,
                       (arena->minZ + arena->maxZ) * 0.5f};
  Vec3 spawn = {arena->spawnX, arena->spawnY, arena->spawnZ};
  if (arena->spawnCount > 0) spawn = {arena->spawns[0], arena->spawns[1], arena->spawns[2]};
  view.eye = {spawn.x, spawn.y + kEyeHeight, spawn.z};
  view.forward = normalize(center - view.eye);
  view.view = viewLh(view.eye, view.forward);
  view.proj = perspectiveLh(1.22f, view.aspect, 0.06f, 600.0f);

  g_theme = arena->theme;
  g_eye = view.eye;

  static LightSample lights[24];
  g_lights = lights;
  g_lightCount = selectLights(*arena, view.eye, 24, lights);
  std::printf("lights: %d\n", g_lightCount);

  g_color.assign(static_cast<size_t>(g_w) * g_h * 3, 0.0f);
  g_depth.assign(static_cast<size_t>(g_w) * g_h, 1e30f);

  const Vec3 right = normalize(cross({0, 1, 0}, view.forward));
  const Vec3 up = cross(view.forward, right);
  for (int y = 0; y < g_h; ++y) {
    for (int x = 0; x < g_w; ++x) {
      const float ndcX = (static_cast<float>(x) + 0.5f) / g_w * 2.0f - 1.0f;
      const float ndcY = 1.0f - (static_cast<float>(y) + 0.5f) / g_h * 2.0f;
      const Vec3 dir = normalize(view.forward + right * (ndcX * view.tanHalf * view.aspect) +
                                 up * (ndcY * view.tanHalf));
      const Vec3 c = display(skyColor(dir, *arena->theme), arena->theme->exposure);
      const size_t i = (static_cast<size_t>(y) * g_w + x) * 3;
      g_color[i] = c.x;
      g_color[i + 1] = c.y;
      g_color[i + 2] = c.z;
    }
  }

  for (size_t i = 0; i + 2 < mesh.lit.size(); i += 3) {
    rasterTriangle(view, mesh.lit[i], mesh.lit[i + 1], mesh.lit[i + 2]);
  }
  for (size_t i = 0; i + 2 < mesh.emissive.size(); i += 3) {
    rasterTriangle(view, mesh.emissive[i], mesh.emissive[i + 1], mesh.emissive[i + 2]);
  }

  writePpm(outPath);
  std::printf("wrote %s\n", outPath);
  return 0;
}
