// Arena data for the native client. The definitions live in
// src/gen/arena_data.cpp, generated from the TypeScript maps and their world
// themes by native/tools/export-arena.ts — this header is the stable shape.
//
// Colours are LINEAR floats (the exporter converts the sRGB hex values the
// browser client authors), so the renderer can light in linear space and tone
// map once at the end, exactly like the web client's output pass.
#pragma once

namespace lined {

// One axis-aligned collision box (map units are metres; +y is up).
struct Box {
  float minX, minY, minZ;
  float maxX, maxY, maxZ;
  int tag; // index into arenaTagName(), 0 = untagged
};

// Visual surface slots, matching SurfaceKind in src/game/textures.ts.
enum SurfaceSlot { kSlotFloor = 0, kSlotWall, kSlotCeiling, kSlotPlatform, kSlotCover, kSlotTower, kSlotCount };

// One procedural surface recipe, reduced to what the native renderer needs:
// the average albedo, the seam and bevel colours sampled from the real baked
// texture, and the material params.
struct SlotStyle {
  float baseR, baseG, baseB;  // average albedo
  float seamR, seamG, seamB;  // plate grooves (dark)
  float lineR, lineG, lineB;  // bevels / inset hairlines (light)
  float tile;                 // metres per texture repeat
  float roughness;
  float metalness;
};

// A coloured light with its fixture. `intensity == 0` means fixture only
// (glowing bands and nosing strips), which the renderer draws as emissive.
struct LightDef {
  float x, y, z;        // fixture centre, on the surface
  float nx, ny, nz;     // outward face normal (quads lie on this plane)
  float u, v;           // fixture extent along the face's tangent axes
  float colorR, colorG, colorB; // linear, already multiplied by `level`
  float intensity;
  float range;
  float out;            // metres the fixture/lamp sits off the surface
  float spotX, spotY, spotZ, spotAngle; // 0 angle = no cone
  unsigned char strip;  // 1 = emissive band (no light emitted)
};

// Floor paint (glowing lane lines, hazard rings).
struct Inlay {
  float minX, minY, minZ;
  float maxX, maxY, maxZ;
  float r, g, b;
  float glow;
};

// Render-only silhouette outside the arena (skyline, masts, debris).
struct Prop {
  float minX, minY, minZ;
  float maxX, maxY, maxZ;
  float r, g, b;
  float beaconR, beaconG, beaconB; // rim colour; 0 = no beacon
};

// Sky dome parameters (src/game/world/sky.ts SkyMode).
enum SkyMode { kSkyLab = 0, kSkyDusk, kSkySpace, kSkyNight, kSkyInterior };

struct SkyStyle {
  int mode;
  float topR, topG, topB;
  float horizonR, horizonG, horizonB;
  float midR, midG, midB;
  float groundR, groundG, groundB;
  float sunR, sunG, sunB;
  float glowR, glowG, glowB;
  float nebulaR[3], nebulaG[3], nebulaB[3];
  float sunSize;
  float sunGlow;
  float band;
  float stars;
};

// Everything a map's `look` file decides about how it is lit and seen.
struct Theme {
  float exposure;
  float backgroundR, backgroundG, backgroundB;
  float fogR, fogG, fogB;
  float fogNear, fogFar;
  float sunX, sunY, sunZ;
  float sunR, sunG, sunB;
  float sunIntensity;
  float hemiSkyR, hemiSkyG, hemiSkyB;
  float hemiGroundR, hemiGroundG, hemiGroundB;
  float hemiIntensity;
  float fillX, fillY, fillZ;
  float fillR, fillG, fillB;
  float fillIntensity;
  float trimR, trimG, trimB;
  float trimIntensity;
  float ambientR, ambientG, ambientB; // bake.ambient × ambientUp
  bool openSky;        // theme hides the ceiling cap
  bool hasPerimeterTop;
  float perimeterTop;  // tall boundary walls are drawn only up to here
  SkyStyle sky;
  SlotStyle slots[kSlotCount];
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

  // ── look (from the map's world theme) ──
  const Theme* theme;
  const short* boxSlot;   // SurfaceSlot per box
  const float* boxTint;   // 3 linear multipliers per box (1,1,1 = none)
  const float* boxDrawTop; // drawn top of each box (perimeter walls clip)
  const LightDef* lights;
  int lightCount;
  const Inlay* inlays;
  int inlayCount;
  const Prop* props;
  int propCount;
};

extern const Arena kArenas[];
extern const int kArenaCount;

const char* arenaTagName(int tag);
const char* surfaceSlotName(int slot);

} // namespace lined
