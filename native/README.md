# Lined native client (Windows, C++)

A native Windows build of the Lined client: **Win32 + Direct3D 11 in C++**, with
no Electron, no Chromium, no embedded browser engine and no HTML, CSS or
JavaScript inside the app. The executable is a few hundred kilobytes of code
instead of a ~150 MB browser runtime.

It is a ground-up port, delivered in stages so each stage is playable.

## Status

**Stage 1 — playable sandbox, themed like the site (this directory).**

- The real arena collision geometry **and each map's world theme** exported from
  the browser client (`src/game/maps/*`, `src/game/world/looks/*`) into
  `src/gen/arena_data.cpp`: material slots sampled from the procedural texture
  recipes, per-box slot/tint, sun/hemisphere/fill rig, ambient, fog, exposure,
  sky parameters, every light and fixture, floor inlays and skyline props.
- Direct3D 11 renderer that matches that look: per-slot albedo with procedural
  plate seams and bevels, sun + hemisphere + fill, the map's own coloured lamps
  (nearest 24 per frame, cone-aware), emissive light fixtures, accent edge trim,
  floor paint, skyline silhouettes, distance fog, ACES tone mapping and sRGB
  output. Sky dome drawn as a direction-shaded pass (space nebula + stars,
  dusk gradient + sun disc, or a clean lab gradient).
- Movement ported 1:1 from the browser simulation (`src/game/player.ts`,
  `src/game/collision.ts`, `src/game/constants.ts`): Q3 ground/air acceleration
  with the air veer budget, CPM magnitude-preserving air control, the bunny-hop
  friction skip, double jump, wall jump, ground dash, the ground slide, the
  boost jump, and the same per-axis AABB resolution with **no step-up** (the
  maps' stairs are jumped, exactly as on the site). The simulation runs at a
  fixed 64 Hz driven by a frame-time accumulator, so it behaves the same at any
  frame rate.
- Controls: WASD move · Space jump (again in the air for the double jump) ·
  Shift dash · Ctrl slide (hold) · right mouse boost jump off the aimed surface ·
  left mouse fire · Esc menu.
- Arena picker with an orbiting 3D preview, mouse look, railgun ray casts
  against map geometry with tracer beams and hit markers, and a HUD styled with
  the site's palette (accent cyan, dark panels). Text uses the built-in 5×7
  bitmap font; a Chakra Petch glyph atlas is the next UI step.

**Not ported yet (later stages):** match rules and scoreboard, bots, all
multiplayer and netcode, the full HUD/UI, settings/cosmetics/locker, audio, and
the visual effects of the web client. Until netcode lands the native client is
offline: a solo sandbox over the real maps.

## Layout

| Path | What it is |
| --- | --- |
| `src/core/` | Portable C++20: math, arena lookup, ray casting, player movement, light selection, font, game state. No Win32, no D3D. |
| `src/gen/arena_data.cpp` | Generated from `src/game/arena-map-data.ts` by `tools/export-arena.ts`. Committed — building the app needs no Node. |
| `src/platform/` | Windows-only: `renderer.cpp` (D3D11 device, swap chain, world/sky/overlay shaders), `world.cpp` (theme → mesh), `win32_main.cpp` (window, input, frame loop, HUD/menu). |
| `tools/preview.cpp` | Offline CPU renderer that shades the same mesh with the same maths, so the look can be checked without Windows. |
| `tests/core_tests.cpp` | Portable tests for everything above the platform layer. |
| `tools/export-arena.ts` | Map exporter. Run after changing maps in `src/game/`. |

## Build (Windows)

Requires Visual Studio 2022 (Desktop C++) and CMake 3.21+.

```powershell
cmake -S native -B native/build -A x64
cmake --build native/build --config Release
native\build\Release\Lined.exe
```

CI (`.github/workflows/native.yml`) builds the same thing on `windows-latest`,
runs the core tests through `ctest` and uploads `Lined.exe`.

## Tests

The core is platform-independent, so it also builds and runs anywhere with a
C++20 compiler:

```bash
g++ -std=c++20 -I native/src/core native/src/core/*.cpp \
    native/src/gen/arena_data.cpp native/tests/core_tests.cpp -o core_tests
./core_tests
```

`cmake --build native/build && ctest --test-dir native/build -C Release` runs the
same suite through CMake.

## Checking the look without Windows

`native/tools/preview.cpp` builds the same world mesh, picks the same lights and
evaluates the same shading maths as the D3D11 pixel shader, then rasterises a
frame on the CPU:

```bash
g++ -std=c++20 -O2 -I native/src/core -I native/src/platform \
    native/tools/preview.cpp native/src/platform/world.cpp \
    native/src/core/*.cpp native/src/gen/arena_data.cpp -o preview
./preview causeway /tmp/causeway.ppm 1280 800
```

It is a development aid (it does not test D3D11, input or timing), but it is the
quickest way to see a map's lighting and palette on any machine.

## Controls

`W` `A` `S` `D` move · `Space` jump · `Shift`/`Ctrl` slide · mouse look ·
left click shoot · `Esc` back to the menu (`Esc` in the menu quits).

## Regenerating the map data

```bash
npx tsx native/tools/export-arena.ts
```

It reads `MAPS` from `src/game/arena-map-data.ts` and writes
`native/src/gen/arena_data.cpp`. Keep the two in sync: collision, spawns,
bounds and open-top flags all come from the TypeScript maps, so the native
client plays the same arenas as the browser client.
