// Arena collision data for the native client. The definitions live in
// src/gen/arena_data.cpp, generated from the TypeScript maps by
// native/tools/export-arena.ts — this header is the stable shape.
#pragma once

namespace lined {

// One axis-aligned collision box (map units are metres; +y is up).
struct Box {
  float minX, minY, minZ;
  float maxX, maxY, maxZ;
  int tag; // index into arenaTagName(), 0 = untagged
};

struct Arena {
  const char* id;
  const char* label;
  // World bounds (the playable volume; boxes[1] is the ceiling cap).
  float minX, minY, minZ;
  float maxX, maxY, maxZ;
  // Offline start position (the client's solo spawn).
  float spawnX, spawnY, spawnZ;
  float killY;     // below this a player is out of the world
  bool openTop;    // skip drawing the ceiling cap so the sky shows
  const Box* boxes;
  int boxCount;
  const float* spawns; // flattened x, y, z triples
  int spawnCount;
};

extern const Arena kArenas[];
extern const int kArenaCount;

const char* arenaTagName(int tag);

} // namespace lined
