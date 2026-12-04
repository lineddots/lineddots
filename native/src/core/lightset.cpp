#include "lightset.h"

namespace lined {

int selectLights(const Arena& arena, Vec3 camera, int maxLights, LightSample* out) {
  if (!out || maxLights <= 0 || !arena.lights) return 0;

  int count = 0;
  float bestDist[32];
  if (maxLights > 32) maxLights = 32;

  for (int i = 0; i < arena.lightCount; ++i) {
    const LightDef& l = arena.lights[i];
    if (l.intensity <= 0.0f) continue; // fixture-only band, no light emitted

    const Vec3 pos = {l.x + l.nx * l.out, l.y + l.ny * l.out, l.z + l.nz * l.out};
    const float dx = pos.x - camera.x;
    const float dy = pos.y - camera.y;
    const float dz = pos.z - camera.z;
    const float dist = std::sqrt(dx * dx + dy * dy + dz * dz);
    // A light beyond its reach barely contributes; the renderer's falloff has
    // already gone to zero out there.
    if (dist > l.range * 1.5f + 4.0f) continue;

    if (count == maxLights && dist >= bestDist[count - 1]) continue;

    // Insertion sort by distance, keeping at most maxLights.
    LightSample s;
    s.pos = pos;
    s.color = {l.colorR, l.colorG, l.colorB};
    s.range = l.range > 0.5f ? l.range : 0.5f;
    s.intensity = l.intensity;
    s.spotDir = normalize({l.spotX, l.spotY, l.spotZ});
    s.spotAngle = l.spotAngle;

    int at = count < maxLights ? count : maxLights - 1;
    while (at > 0 && bestDist[at - 1] > dist) {
      if (at < maxLights) {
        out[at] = out[at - 1];
        bestDist[at] = bestDist[at - 1];
      }
      --at;
    }
    out[at] = s;
    bestDist[at] = dist;
    if (count < maxLights) ++count;
  }

  return count;
}

} // namespace lined
