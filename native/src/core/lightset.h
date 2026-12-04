// Picks the lights the renderer uploads each frame. A map's look can contain
// hundreds of fixtures (Causeway alone has ~360), far more than a shader wants
// to loop over, so the nearest `maxLights` that actually reach the camera are
// chosen here. Portable so the selection can be unit-tested.
#pragma once

#include "arena_data.h"
#include "math3d.h"

namespace lined {

struct LightSample {
  Vec3 pos;
  Vec3 color;   // linear, already scaled by the fixture's level
  float range;  // metres
  float intensity;
  Vec3 spotDir; // normalised cone axis
  float spotAngle;
};

// Writes up to `maxLights` samples, nearest first, and returns the count.
// Lights with intensity 0 (fixture-only bands) and those too far away to
// contribute are skipped.
int selectLights(const Arena& arena, Vec3 camera, int maxLights, LightSample* out);

} // namespace lined
