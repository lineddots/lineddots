// Builds the static vertex lists for one arena from the exported map + theme:
// themed map surfaces, emissive light fixtures, floor inlays, accent edge trim
// and the render-only skyline. Rebuilt when the selected arena changes.
#pragma once

#include <vector>

#include "arena_data.h"
#include "vertex.h"

namespace lined {

struct WorldMesh {
  std::vector<Vertex> lit;       // shaded map surfaces
  std::vector<Vertex> emissive;  // fixtures, inlays, trim, beacons (unlit)
  const Arena* arena = nullptr;
};

void buildWorld(const Arena& arena, WorldMesh& out);

} // namespace lined
