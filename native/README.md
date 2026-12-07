# Lined native client (Windows, C++)

A native Windows build of the Lined client: **Win32 + Direct3D 11 in C++**, with
no Electron, no Chromium, no embedded browser engine and no HTML, CSS or
JavaScript inside the app. The executable is a few hundred kilobytes of code
instead of a ~150 MB browser runtime.

It is a ground-up port, delivered in stages so each stage is playable.

## Status

**Offline free-for-all vs bots, themed like the site (this directory).**

- A complete offline match: you against up to seven bots, first to 25 frags, the
  site's weapon set (railgun, pulse rifle, shotgun, blade and a thrown frag with
  radial damage), 100 HP with no regen, 1.5 s respawns at the spawn point
  furthest from living enemies, and a spawn shield for you.
- Bots are a port of `src/game/bot-brain.ts` on a nav graph ported from
  `src/game/bot-nav.ts`: they build a 2 m standing lattice over the map, link it
  with walk/jump/double-jump/boost/drop moves, A* between power positions, and
  perceive the world through a view cone with line of sight, gunfire they hear
  and memory of where you were. Their aim chases a lagging perceived target with
  noise and flick error, so easier bots genuinely miss.
- One authority for hits: bots report where they shoot and the match resolves
  every shot — yours or theirs — through the same hitscan code, so damage,
  headshots (above 72% of body height), kills and the frag limit agree.
- HUD in the site's style: health, equipped weapon with its recharge, frag
  tally, kill feed with headshots, a Tab scoreboard, a damage vignette, hit
  markers, a respawn countdown and a match-over screen.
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
- Procedural audio ported from the site's WebAudio synth (`src/game/sfx/*`,
  no audio files and no runtime downloads): the layered rail discharge, hit
  ticks, frag bursts, the death power-down and a grenade blast, plus footsteps,
  jumps, air jumps, wall kicks, landings, the dash/slide whoosh and the boost
  jump. Your own sounds are centred; bots' are positioned at their feet with
  distance roll-off, air absorption and a room reverb. The renderer feeds
  waveOut at 48 kHz in 16-bit stereo.
- Controls: WASD move · Space jump (again in the air for the double jump) ·
  Shift dash · Ctrl slide (hold) · left mouse fire · right mouse boost jump off
  the aimed surface · 1 rail / 2 rifle / 3 shotgun / 4 blade · mouse wheel cycles
  guns · G frag · Tab scoreboard · Esc menu.
- Arena picker with an orbiting 3D preview, mouse look, railgun ray casts
  against map geometry with tracer beams and hit markers, and a HUD styled with
  the site's palette (accent cyan, dark panels). Text uses the built-in 5×7
  bitmap font; a Chakra Petch glyph atlas is the next UI step.

**Not ported yet (later stages):** all multiplayer and netcode, the full
HUD/UI, settings/cosmetics/locker, the announcer voice packs and the visual
effects of the web client. Until netcode lands the native client is offline: a
solo sandbox over the real maps.

## Layout

| Path | What it is |
| --- | --- |
| `src/core/` | Portable C++20: math, arena lookup, ray casting, player movement, light selection, font, game state, and the procedural SFX synth/mixer (`sfx.*`). No Win32, no D3D. |
| `src/gen/arena_data.cpp` | Generated from `src/game/arena-map-data.ts` by `tools/export-arena.ts`. Committed — building the app needs no Node. |
| `src/platform/` | Windows-only: `renderer.cpp` (D3D11 device, swap chain, world/sky/overlay shaders), `world.cpp` (theme → mesh), `audio_win32.cpp` (waveOut output), `win32_main.cpp` (window, input, frame loop), `lined_ui.inc` (HUD and menu, homepage deck styling), `anticheat_win32.*` (the Lined Anticheat guard). |
| `third_party/UltimateAntiCheat/` | Vendored anti-cheat engine, AGPL-3.0, built as the `lined_anticheat` static library. Provenance and local changes: `VENDOR.md`. |
| `tools/preview.cpp` | Offline CPU renderer that shades the same mesh with the same maths, so the look can be checked without Windows. |
| `src/core/bot*.{h,cpp}` | Bot nav graph and brain (`bot-nav.ts`, `bot-brain.ts`). |
| `src/core/weapons.{h,cpp}`, `grenade.{h,cpp}` | Gun table, hitscan, shotgun pattern, frag. |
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

## Lined Anticheat

The client ships with its own anti-cheat layer, built from the vendored
UltimateAntiCheat engine (`third_party/UltimateAntiCheat/`, AGPL-3.0) as a
static library: it is part of `Lined.exe`, so there is no companion DLL to proxy
or replace, and there is nothing separate to install or launch. Its TLS callback
starts the protected-process work at attach — single-instance enforcement,
thread hiding, exception logging — and `lined::startAntiCheat()`
(`src/platform/anticheat_win32.cpp`) then starts the detection and prevention
threads.

The game comes first: the guard is engaged after the first frame has been
presented, so its start-up checks can never be what the player sees instead of
the menu.

It is best effort: if the engine refuses to start, the game still runs and the
reason is appended to `LinedAnticheat.log` next to the executable. The client
runs it with secure boot required and anti-debugging, integrity and thread
checks on; test-signing, hypervisor and driver enforcement are off, and it does
not require administrator rights, because those would make the client refuse to
start on ordinary development and VM machines. The settings and the
launch-parent allowlist are in `anticheat_win32.cpp`.

The guard reports over HTTPS to `https://lineddots.up.railway.app/api/anticheat/report`
(`server/anticheat.ts`). It posts `guard_start` once the engine is up, or
`guard_refused` with the engine's reason code when it is not; the API allowlists
those two events, rate-limits per IP and writes an `anticheat` row to the audit
log. The request carries the event and a short string only — no hardware id, no
MAC address, no hostname.

The engine's own networking stays **off**. Its client dials a raw TCP socket and
writes a binary `CS_HELLO` packet, which the site's TLS edge cannot read (and it
passes the configured host straight to `inet_addr()`, so a hostname there would
not even resolve). Enabling it only aborts the guard at startup. Making the
engine's own channel work would mean running a service that speaks its protocol
(upstream's `Server/`) behind a raw TCP proxy, which is a separate deployment.

Only lifecycle events are reported: the engine exposes no public API for the
flags its detections raise, so individual detections do not reach the server.
Nothing is reported on exit — the process is quitting, and a detached request
would usually be killed mid-flight.

### Obfuscation and hardening

Release builds are hardened, not protected:

- `/GL` + `/LTCG` — whole-program optimisation, so per-function bodies are not
  sitting in the object files to be lifted;
- `/OPT:ICF` with `/Gy` — identical code folded;
- `/guard:cf` + `/GUARD:CF` — Control Flow Guard, so a hand-patched indirect
  branch or injected thunk fails the check instead of executing;
- `/DYNAMICBASE`, `/HIGHENTROPYVA`, `/NXCOMPAT` — high-entropy ASLR and NX made
  explicit;
- the engine's `#pragma comment(linker, "/ALIGN:0x10000")` section remapping,
  which its integrity checker depends on;
- the engine's virtual machine (`Obscure/VirtualMachine.hpp` + `ASMStubs.asm`)
  dispatches calls through MASM stubs, and its cheat-signature strings are
  XOR-encrypted at compile time by `Obscure/XorStr.hpp`; the backend hostname in
  `anticheat_win32.cpp` is encrypted the same way;
- no PDB is emitted for release.

What this does **not** give you: no code virtualisation, no control-flow
flattening, no import or API hiding, no anti-dump, no anti-disassembly. Anyone
with IDA or Ghidra and enough patience can still read the binary. Real
protection means a commercial protector (VMProtect, Themida) or LLVM obfuscation
passes applied to the IR — neither is wired up here, and upstream only lists the
latter as a future plan.

MSVC is required for the engine (it uses MSVC's wide-path stream overloads and
upstream's prebuilt import libraries). A MinGW or other build reports that it is
skipping the guard; force the same with `-DLINED_ANTICHEAT=OFF`.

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
lined exec tsx native/tools/export-arena.ts
```

It reads `MAPS` from `src/game/arena-map-data.ts` and writes
`native/src/gen/arena_data.cpp`. Keep the two in sync: collision, spawns,
bounds and open-top flags all come from the TypeScript maps, so the native
client plays the same arenas as the browser client.
