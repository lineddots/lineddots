// Arena lookup over the generated map data.
#pragma once

#include "arena_data.h"
#include "math3d.h"

namespace lined {

int arenaCount();
const Arena& arenaAt(int index);
const Arena* findArena(const char* id); // nullptr when unknown

// Playable area of a box list, used by the renderer for the sky/clear colour
// and by the sandbox for its "you fell out of the world" respawn.
inline bool insideBounds(const Arena& a, Vec3 p) {
  return p.x >= a.minX && p.x <= a.maxX && p.y >= a.minY && p.y <= a.maxY && p.z >= a.minZ && p.z <= a.maxZ;
}

} // namespace lined
