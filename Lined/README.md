# Lined Engine — native client

The desktop sibling of the browser game: the **same arenas, the same movement
tuning, the same railgun, the same bots and the same match rules**, compiled to
a native executable that owns its own OpenGL renderer and its own interface
code. There is no HTML, CSS or JavaScript in this client — every panel, bar,
crosshair and line of text is drawn by the engine itself.

```
Lined/
├─ CMakeLists.txt              # one build for the engine, client and launcher
├─ data/linengine.txt          # generated arena + tuning export (shared with web)
├─ engine/
│  ├─ core/         math, logging, engine data (arenas + tunables)
│  ├─ physics/      axis-separated AABB sweep + ray tests (port of the web's)
│  ├─ render/       OpenGL 3.3 loader, immediate-mode UI, world renderer
│  ├─ platform/     window + input seam, GLFW implementation
│  ├─ script/       embedded Luau runtime: sandbox, Game API, event bridge
│  └─ app/          the client shell (menus, HUD, scripts screen, game loop)
├─ game/             simulation only: player, railgun, bots, match rules
├─ app/              `lined` (game) and `lined_launcher` (desktop launcher)
└─ tools/            `lined_headless` (headless match harness / future server)
```

## Use the current game as the engine

The native build does not carry a second copy of the game's numbers. Arena
collision boxes, spawns, movement tunables, the railgun's geometry and the bot
difficulty table are exported from the web game's own modules
(`src/game/maps/*`, `src/game/constants.ts`) into `data/linengine.txt`:

```bash
npm run native:data      # or: npx tsx scripts/export-native-data.ts
```

The exporter walks `MAPS` and the `BOT_DIFFICULTY` table, so a map edit or a
tuning change lands in both clients with one command. Change the web game, run
the exporter, rebuild — done. The export is checked in so a native build works
without Node; regenerate it whenever `src/game/**` changes.

## Build

Requires CMake ≥ 3.20 and a C++17 compiler. GLFW and Luau (tag `0.748`) are
fetched automatically (or use `-DLINED_USE_SYSTEM_GLFW=ON` and
`-DLINED_LUAU_SOURCE_DIR=<checkout>` to point at local copies). Luau is compiled
into a static library, so nothing has to be installed for a script to run:

- `-DLINED_BUILD_SCRIPTING=OFF` builds the stub runtime instead — no download,
  same call sites; the binary still runs matches, scripts just report that this
  build cannot run them.

Script execution is budgeted inside the VM (1,000,000 safepoints for a top-level
chunk, 100,000 per event handler): `while true do end` is interrupted with a
`file:line` error and the handler is dropped, so neither the headless match nor
the client can be frozen by a script.

```bash
cmake -S Lined -B Lined/build -DCMAKE_BUILD_TYPE=Release
cmake --build Lined/build -j
```

Targets:

| Target | What it is |
| --- | --- |
| `lined` | The game client: window, OpenGL 3.3 renderer, menu, HUD. |
| `lined_launcher` | The desktop launcher: pick mode / arena / bots / difficulty, then start `lined`. |
| `lined_headless` | The match simulation with **no window, no GPU and no display** — how the engine is verified in CI, and the base for a dedicated server. |

On a headless Linux machine (CI) configure GLFW without a windowing platform:

```bash
cmake -S Lined -B Lined/build -DGLFW_BUILD_X11=OFF -DGLFW_BUILD_WAYLAND=OFF
cmake --build Lined/build -j
```

## Run

```bash
./Lined/build/lined                                  # main menu
./Lined/build/lined --play --map reactor --bots 5     # straight into a match
./Lined/build/lined_launcher                          # launcher
./Lined/build/lined_headless --seconds 45 --mode ffa    # verify a match

# scripting (see docs/SCRIPTING.md and scripts/examples/lined/)
./Lined/build/lined_headless --script scripts/examples/lined/hello.luau --seconds 20
./Lined/build/lined_headless --script scripts/examples/lined/aimbot.luau --seconds 60
./Lined/build/lined --play --script scripts/examples/lined/aimbot.luau   # needs a display
```

The client, the launcher and the headless harness all find the export next to
the binary (`data/linengine.txt`), via `LINED_DATA_DIR`, or from the repo root.

## Scripting

Luau runs **inside the engine process**. A `.luau` file is compiled and loaded
into a sandboxed `lua_State` owned by the match, and the match loop calls it at
the same points it calls the HUD: start, frag, respawn, match end and every
fixed tick. `Game:GetLocalPlayer()` hands out a handle over the live C++ actor,
`print` writes into the engine log, and `OnGameStart` is a real hook — not a
stub. The full API, sandbox rules, lifecycle and error format are in
[`docs/SCRIPTING.md`](../docs/SCRIPTING.md); the runnable examples are in
[`scripts/examples/lined/`](../scripts/examples/lined):

| File | Shows |
| --- | --- |
| `hello.luau` | the mission's example: `print` on game start, `Frag`/`Respawn`/`MatchEnd` hooks |
| `aimbot.luau` | a script-driven match: `Tick` + `FindNearestEnemy` + `LookAt`/`Fire`/`SetVelocity`, `SetFragLimit` |
| `broken.luau` | a runtime error inside a handler — logged with `file:line`, match continues |
| `broken-syntax.luau` | a file that cannot compile — reported, app keeps running |
| `sandbox.luau` | proves `io`, `os`, `debug`, `require`, `dofile` are unreachable |

Every top-level chunk and every handler runs under an execution budget enforced
by Luau's VM interrupt callback: 1,000,000 safepoints at load, 100,000 per
event. `while true do end` (top-level or inside `OnGameStart`/`Tick`/`Frag`)
is stopped with `script exceeded its execution budget (<n> safepoints) and was
interrupted` plus the script's `file:line`; the offending handler is removed and
the match continues. A script cannot swallow the budget with its own `pcall` —
the interrupt keeps firing until the error reaches the engine. Normal scripts
use tens of safepoints and are unaffected.

In the client, **SCRIPTS** on the main menu lists the examples, `ENTER` loads and
runs one, `R` reloads it, `X` unloads it, and the engine log at the bottom is
the script console. The HUD shows the loaded script, and it stays loaded across
matches and map changes. `lined --script <file>` loads one at startup.

Implementation: `engine/script/script_runtime.cpp` (VM, `Game` table, entity
methods, event dispatch) behind `game/script_hooks.hpp`, so `game/` never
mentions Luau and the headless/dedicated build can drop it.

## Controls

The in-game UI carries all of this, but for reference:

| Input | Action |
| --- | --- |
| Mouse | Aim (pointer captured while playing) |
| Left click / hold | Fire the railgun (fires on recharge) |
| `W` `A` `S` `D` | Move |
| `Space` | Jump (double jump in the air, wall jump) |
| `Shift` | Dash (ground only) |
| `Left Alt` / right click | Boost jump off the surface under the crosshair |
| `Tab` / `M` | Scoreboard |
| `F3` | Console (engine log; script `print` output) |
| `Esc` | Pause / release the mouse |
| `Enter` | Menu confirm; play again on the results screen |

## How it fits together

Everything the web client keeps THREE-free, this keeps render-free:

| Layer | Contents | Touches GL? |
| --- | --- | --- |
| `engine/core` | math, log, arena + tunable data | no |
| `engine/physics` | `movePlayer` sweep, ray/box/hitbox tests | no |
| `game/` | player controller, railgun, bots, match rules | no |
| `engine/render` | GL loader, world renderer, UI geometry builder | yes (the renderer only) |
| `engine/platform` | window + input | platform |
| `engine/app` | menus, HUD, input mapping, fixed 64 Hz loop | yes (draws only) |

That boundary is what lets `lined_headless` link without GLFW at all, and why
a dedicated server can reuse `game/` untouched.

The movement is a line-by-line port of `src/game/player.ts`: ground friction
then Quake-3 acceleration, the air-accel cap that makes strafe-jumping a skill,
CPM air control, dash, double jump, wall jump and the boost jump. Bot perception,
aim smoothing, lag and trigger discipline are the web bot's model at the exported
difficulty. Hits are resolved against upright hitboxes with the same "nearest
wall caps the ray" rule, so the native shot behaves exactly like the browser
one.

## Verification

```bash
# Compile everything (warnings on), link all three binaries, run a match.
cmake -S Lined -B Lined/build -DGLFW_BUILD_X11=OFF -DGLFW_BUILD_WAYLAND=OFF
cmake --build Lined/build -j
./Lined/build/lined_headless --seconds 90 --bots 5 --mode ffa

# Scripted: prints on start, drives the match, reports a broken file.
./Lined/build/lined_headless --script scripts/examples/lined/hello.luau --seconds 20
./Lined/build/lined_headless --script scripts/examples/lined/aimbot.luau --seconds 60
./Lined/build/lined_headless --script scripts/examples/lined/broken.luau --seconds 20
./Lined/build/lined_headless --script scripts/examples/lined/sandbox.luau --seconds 10

# Runaway scripts are interrupted, then the match still reaches its scoreboard.
printf 'while true do end\n' > /tmp/loop.luau
./Lined/build/lined_headless --script /tmp/loop.luau --seconds 20
```

`lined_headless` drives the local player with a scripted operator (aims at the
nearest visible bot, strafes, hops stairs, fires when charged) and exits non-zero
if the match produced no combat. It prints per-second HUD state and the final
scoreboard, so movement, hits, respawns, bot fights and the frag limit are all
exercised without a display.

The renderer needs a real GPU context, so `lined` reports a clean error when
launched without a desktop session instead of crashing.

## Next

The engine's own platform path is deliberate: the editor, dedicated servers and
multiplayer are the next layers.

- **Editor:** a C++ editor on top of the same renderer and data — 3D viewport,
  hierarchy, inspector, asset browser, script editor, console — authoring
  `data/linengine.txt`-shaped projects. The scripting runtime already exposes the
  gameplay surface (health, weapons, teams, spawns, match limit) that editor
  panels will drive.
- **Dedicated server + multiplayer:** `lined_headless` already runs the exact
  simulation; it needs the wire protocol and rooms next, plus a server-url entry
  in the launcher.
