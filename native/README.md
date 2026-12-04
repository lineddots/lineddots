# Lined native client (Windows, C++)

A native Windows build of the Lined client: **Win32 + Direct3D 11 in C++**, with
no Electron, no Chromium, no embedded browser engine and no HTML, CSS or
JavaScript inside the app. The executable is a few hundred kilobytes of code
instead of a ~150 MB browser runtime.

It is a ground-up port, delivered in stages so each stage is playable.

## Status

**Stage 1 — playable sandbox (this directory).**

- Native window, menus and HUD rendered with a built-in 5×7 bitmap font (no
  font files, no text stack).
- The real arena collision geometry from the browser client's maps, converted to
  C++ at export time (`src/gen/arena_data.cpp`), so the client and server agree
  on the maps.
- Player movement ported from `src/game/constants.ts`: Q3 ground/air
  acceleration, friction, jump under gravity, slide burst, per-axis AABB
  collision with step-up, kill-Y respawn.
- Arena picker with a live 3D preview, mouse look, railgun ray casts against map
  geometry with tracers and hit markers, FPS/position/speed HUD.

**Not ported yet (later stages):** match rules and scoreboard, bots, all
multiplayer and netcode, the full HUD/UI, settings/cosmetics/locker, audio, and
the visual effects of the web client. Until netcode lands the native client is
offline: a solo sandbox over the real maps.

## Layout

| Path | What it is |
| --- | --- |
| `src/core/` | Portable C++20: math, arena lookup, ray casting, player movement, font, game state. No Win32, no D3D. |
| `src/gen/arena_data.cpp` | Generated from `src/game/arena-map-data.ts` by `tools/export-arena.ts`. Committed — building the app needs no Node. |
| `src/platform/` | Windows-only: `renderer.cpp` (D3D11 device, swap chain, one vertex-colour shader) and `win32_main.cpp` (window, input, frame loop, HUD). |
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
