#include "world.h"

#include <cmath>

#include "math3d.h"
#include <utility>

namespace lined {
namespace {

Vertex makeVertex(Vec3 p, Vec3 n, float r, float g, float b, float u, float v, float slot) {
  Vertex out;
  out.x = p.x;
  out.y = p.y;
  out.z = p.z;
  out.nx = n.x;
  out.ny = n.y;
  out.nz = n.z;
  out.r = r;
  out.g = g;
  out.b = b;
  out.a = 1.0f;
  out.u = u;
  out.v = v;
  out.slot = slot;
  return out;
}

// Planar UVs on the face plane, in texture-space units (world metres / tile).
std::pair<float, float> uvOnFace(Vec3 p, Vec3 n, float uvScale) {
  if (std::fabs(n.y) > 0.5f) return {p.x * uvScale, p.z * uvScale};
  if (std::fabs(n.x) > 0.5f) return {p.z * uvScale, p.y * uvScale};
  return {p.x * uvScale, p.y * uvScale};
}

void pushQuad(std::vector<Vertex>& out, Vec3 a, Vec3 b, Vec3 c, Vec3 d, Vec3 n, Vec3 col,
              float uvScale, float slot) {
  const std::pair<float, float> ua = uvOnFace(a, n, uvScale);
  const std::pair<float, float> ub = uvOnFace(b, n, uvScale);
  const std::pair<float, float> uc = uvOnFace(c, n, uvScale);
  const std::pair<float, float> ud = uvOnFace(d, n, uvScale);

  out.push_back(makeVertex(a, n, col.x, col.y, col.z, ua.first, ua.second, slot));
  out.push_back(makeVertex(b, n, col.x, col.y, col.z, ub.first, ub.second, slot));
  out.push_back(makeVertex(c, n, col.x, col.y, col.z, uc.first, uc.second, slot));
  out.push_back(makeVertex(a, n, col.x, col.y, col.z, ua.first, ua.second, slot));
  out.push_back(makeVertex(c, n, col.x, col.y, col.z, uc.first, uc.second, slot));
  out.push_back(makeVertex(d, n, col.x, col.y, col.z, ud.first, ud.second, slot));
}

void pushBoxFaces(std::vector<Vertex>& out, float x0, float y0, float z0, float x1, float y1,
                  float z1, Vec3 col, float uvScale, float slot) {
  const Vec3 top = {0, 1, 0};
  const Vec3 bottom = {0, -1, 0};
  const Vec3 px = {1, 0, 0};
  const Vec3 nx = {-1, 0, 0};
  const Vec3 pz = {0, 0, 1};
  const Vec3 nz = {0, 0, -1};
  pushQuad(out, {x0, y1, z1}, {x1, y1, z1}, {x1, y1, z0}, {x0, y1, z0}, top, col, uvScale, slot);
  pushQuad(out, {x0, y0, z0}, {x1, y0, z0}, {x1, y0, z1}, {x0, y0, z1}, bottom, col, uvScale, slot);
  pushQuad(out, {x1, y0, z1}, {x1, y1, z1}, {x1, y1, z0}, {x1, y0, z0}, px, col, uvScale, slot);
  pushQuad(out, {x0, y0, z0}, {x0, y1, z0}, {x0, y1, z1}, {x0, y0, z1}, nx, col, uvScale, slot);
  pushQuad(out, {x0, y0, z1}, {x0, y1, z1}, {x1, y1, z1}, {x1, y0, z1}, pz, col, uvScale, slot);
  pushQuad(out, {x1, y0, z0}, {x1, y1, z0}, {x0, y1, z0}, {x0, y0, z0}, nz, col, uvScale, slot);
}

bool boxOverlapsTop(const Box& box, float top, const Box& other) {
  if (other.maxY < top - 0.05f || other.minY > top + 0.05f) return false;
  return box.minX < other.maxX - 0.05f && box.maxX > other.minX + 0.05f &&
         box.minZ < other.maxZ - 0.05f && box.maxZ > other.minZ + 0.05f;
}

// A thin glowing band around the top edge of a platform/cover/pillar: the
// client's accent trim, which is what makes ledges readable across the map.
void pushEdgeTrim(std::vector<Vertex>& out, const Box& box, float top, Vec3 col) {
  const float h = 0.055f;
  const float w = 0.06f;
  const float pad = 0.012f;
  const float x0 = box.minX + pad, x1 = box.maxX - pad;
  const float z0 = box.minZ + pad, z1 = box.maxZ - pad;
  const float y0 = top - h;
  const Vec3 px = {1, 0, 0};
  const Vec3 nx = {-1, 0, 0};
  const Vec3 pz = {0, 0, 1};
  const Vec3 nz = {0, 0, -1};
  pushQuad(out, {x1 + w, y0, z1}, {x1 + w, top, z1}, {x1 + w, top, z0}, {x1 + w, y0, z0}, px, col, 1.0f, -1.0f);
  pushQuad(out, {x0 - w, y0, z0}, {x0 - w, top, z0}, {x0 - w, top, z1}, {x0 - w, y0, z1}, nx, col, 1.0f, -1.0f);
  pushQuad(out, {x0, y0, z1 + w}, {x0, top, z1 + w}, {x1, top, z1 + w}, {x1, y0, z1 + w}, pz, col, 1.0f, -1.0f);
  pushQuad(out, {x1, y0, z0 - w}, {x1, top, z0 - w}, {x0, top, z0 - w}, {x0, y0, z0 - w}, nz, col, 1.0f, -1.0f);
}

} // namespace

void buildWorld(const Arena& arena, WorldMesh& out) {
  out.arena = &arena;
  out.lit.clear();
  out.emissive.clear();

  const Theme* theme = arena.theme;
  if (!theme) return;

  const bool hideCap = arena.openTop || theme->openSky;
  out.lit.reserve(static_cast<size_t>(arena.boxCount) * 36u);
  out.emissive.reserve(8192);

  // ── map surfaces ──
  for (int i = 0; i < arena.boxCount; ++i) {
    if (i == 1 && hideCap) continue;
    const Box& box = arena.boxes[i];
    const int slotRaw = arena.boxSlot ? arena.boxSlot[i] : 1;
    const float top = arena.boxDrawTop ? arena.boxDrawTop[i] : box.maxY;
    if (top <= box.minY + 0.01f) continue;

    const int s = slotRaw < 0 ? 0 : (slotRaw >= kSlotCount ? kSlotCount - 1 : slotRaw);
    const float tile = theme->slots[s].tile > 0.05f ? theme->slots[s].tile : 4.0f;
    const float uvScale = 1.0f / tile;
    const Vec3 tint = {arena.boxTint ? arena.boxTint[i * 3 + 0] : 1.0f,
                       arena.boxTint ? arena.boxTint[i * 3 + 1] : 1.0f,
                       arena.boxTint ? arena.boxTint[i * 3 + 2] : 1.0f};

    pushBoxFaces(out.lit, box.minX, box.minY, box.minZ, box.maxX, top, box.maxZ, tint, uvScale,
                 static_cast<float>(s));

    const bool walkable = s == kSlotPlatform || s == kSlotCover || s == kSlotTower;
    if (walkable && theme->trimIntensity > 0.0f) {
      bool covered = false;
      for (int j = 0; j < arena.boxCount && !covered; ++j) {
        if (j == i) continue;
        covered = boxOverlapsTop(box, top, arena.boxes[j]);
      }
      if (!covered) {
        pushEdgeTrim(out.emissive, box, top,
                     {theme->trimR * 0.85f, theme->trimG * 0.85f, theme->trimB * 0.85f});
      }
    }
  }

  // ── fixtures: glowing lamps, strips and window bands ──
  for (int i = 0; i < arena.lightCount; ++i) {
    const LightDef& l = arena.lights[i];
    const float u = l.u > 0.02f ? l.u : 1.0f;
    const float v = l.v > 0.02f ? l.v : 1.0f;
    const Vec3 n = {l.nx, l.ny, l.nz};
    const Vec3 centre = {l.x + l.nx * 0.03f, l.y + l.ny * 0.03f, l.z + l.nz * 0.03f};

    Vec3 tu = {1, 0, 0};
    Vec3 tv = {0, 1, 0};
    if (std::fabs(l.nx) > 0.5f) {
      tu = {0, 0, 1};
      tv = {0, 1, 0};
    } else if (std::fabs(l.ny) > 0.5f) {
      tu = {1, 0, 0};
      tv = {0, 0, 1};
    }

    const float hu = u * 0.5f, hv = v * 0.5f;
    const Vec3 p0 = {centre.x - tu.x * hu - tv.x * hv, centre.y - tu.y * hu - tv.y * hv,
                     centre.z - tu.z * hu - tv.z * hv};
    const Vec3 p1 = {centre.x + tu.x * hu - tv.x * hv, centre.y + tu.y * hu - tv.y * hv,
                     centre.z + tu.z * hu - tv.z * hv};
    const Vec3 p2 = {centre.x + tu.x * hu + tv.x * hv, centre.y + tu.y * hu + tv.y * hv,
                     centre.z + tu.z * hu + tv.z * hv};
    const Vec3 p3 = {centre.x - tu.x * hu + tv.x * hv, centre.y - tu.y * hu + tv.y * hv,
                     centre.z - tu.z * hu + tv.z * hv};
    pushQuad(out.emissive, p0, p1, p2, p3, n, {l.colorR, l.colorG, l.colorB}, 1.0f, -1.0f);
  }

  // ── floor paint ──
  for (int i = 0; i < arena.inlayCount; ++i) {
    const Inlay& in = arena.inlays[i];
    const float y = in.maxY + 0.015f;
    const float k = 0.55f + 0.9f * in.glow;
    pushQuad(out.emissive, {in.minX, y, in.maxZ}, {in.maxX, y, in.maxZ}, {in.maxX, y, in.minZ},
             {in.minX, y, in.minZ}, {0, 1, 0}, {in.r * k, in.g * k, in.b * k}, 1.0f, -1.0f);
  }

  // ── skyline: render-only silhouettes outside the arena ──
  for (int i = 0; i < arena.propCount; ++i) {
    const Prop& p = arena.props[i];
    pushBoxFaces(out.emissive, p.minX, p.minY, p.minZ, p.maxX, p.maxY, p.maxZ, {p.r, p.g, p.b}, 1.0f,
                 -1.0f);
    const bool beacon = p.beaconR + p.beaconG + p.beaconB > 0.001f;
    if (beacon) {
      const float h = 0.35f;
      pushBoxFaces(out.emissive, p.minX, p.maxY - h, p.minZ, p.maxX, p.maxY, p.maxZ,
                   {p.beaconR, p.beaconG, p.beaconB}, 1.0f, -1.0f);
    }
  }
}

} // namespace lined
