// One vertex of the native renderer's single pipeline. `slot` is a SurfaceSlot
// for lit map surfaces, or -1 for emissive geometry (fixtures, inlays, props),
// which is drawn unlit at its own colour.
#pragma once

namespace lined {

struct Vertex {
  float x, y, z;
  float nx, ny, nz;
  float r, g, b, a;
  float u, v;   // world-space planar coords already divided by the slot tile
  float slot;
};

} // namespace lined
