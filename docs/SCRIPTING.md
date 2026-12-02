# Scripting the native engine (Luau)

The native client and the headless harness run **Luau inside the engine process**.
A `.luau` file is compiled with `luau_compile`, loaded with `luau_load` into a
sandboxed `lua_State`, and then ticked by the same match loop that simulates and
renders the game. There is no interpreter subprocess and no IPC: scripts are a
system of the engine, like physics or rendering.

Every script callback also runs under an **execution budget** inside the VM
(Luau safepoint interrupts). A runaway script is stopped by the engine with a
`file:line` error instead of freezing the app — see [Runaway scripts](#runaway-scripts).

Scripts are in `Lined/engine/script/` (`script_runtime.cpp` is the VM + API, and
the C++ side of a script is `GameScriptHooks` in `Lined/game/script_hooks.hpp`).

Run every command below from the repository root.

## Build

```bash
rm -rf Lined/build
cmake -S Lined -B Lined/build -DCMAKE_BUILD_TYPE=Release
cmake --build Lined/build -j4
```

The first configure fetches GLFW and Luau (tag `0.748`) and compiles them; the
build produces `lined`, `lined_launcher` and `lined_headless`. On Linux the
configure detects which windowing backends this machine can build (X11 headers,
`wayland-scanner`) and enables only those, so the same line works on a desktop,
in a container and on CI (a headless box simply builds GLFW with no windowing
platform — `lined_headless` does not need one). `-DLINED_BUILD_SCRIPTING=OFF`
builds a stub runtime instead (no Luau download; scripts report that the build
cannot run them).

## Write and run a script

```bash
mkdir -p /tmp/lined-scripts

cat > /tmp/lined-scripts/hello.luau <<'EOF'
local player = Game:GetLocalPlayer()

function OnGameStart()
    print("Game started!")
    print("map:", Game:GetMapName(), "| mode:", Game:GetMode(), "| frag limit:", Game:GetFragLimit())
    print("player:", player, "| health:", player:GetHealth())
end
EOF

./Lined/build/lined_headless --script /tmp/lined-scripts/hello.luau --seconds 30
```

The log shows the script being loaded, and the engine calling `OnGameStart`
three seconds in (when the match countdown ends). Timestamps vary per run; the
messages below are the actual output of these commands:

```
[   0.001] INFO  script loaded: /tmp/lined-scripts/hello.luau (0 tick handlers, sandboxed Luau)
[   0.002] INFO  [script] Game started!
[   0.002] INFO  [script] map:	Causeway	| mode:	Free-for-all	| frag limit:	25
[   0.002] INFO  [script] player:	Player(You)	| health:	100
```

`print` writes to the engine log, and `--seconds 30` gives the harness 30 seconds
of match to run. Without `--script` the same command runs the built-in operator
instead.

## Scripts that drive the match

```bash
./Lined/build/lined_headless --script scripts/examples/lined/aimbot.luau --seconds 60
```

`aimbot.luau` subscribes to `Tick`, so it owns the local player: the headless
operator steps aside and every frag comes from `LookAt` / `Fire` / `SetVelocity`
calls into the engine. It also calls `Game:SetFragLimit(10)`, so the match ends
at 10 frags instead of 25:

```
[   0.001] INFO  script loaded: scripts/examples/lined/aimbot.luau (1 tick handler, sandboxed Luau)
script scripts/examples/lined/aimbot.luau loaded — the script drives the local player
[   0.002] INFO  [script] aimbot online — frag limit	10	on	Causeway
[   0.039] INFO  [script] match over — winner:	You	| local frags:	10
match over — winner: You
```

## Broken scripts

A handler that throws is reported with the script's file and line, and the match
keeps running:

```bash
./Lined/build/lined_headless --script scripts/examples/lined/broken.luau --seconds 20
```

```
[   0.002] ERROR script scripts/examples/lined/broken.luau (OnGameStart): scripts/examples/lined/broken.luau:16: attempt to index nil with 'frags'
...
final scores
script scripts/examples/lined/broken.luau: 1 error(s) — last: scripts/examples/lined/broken.luau:16: attempt to index nil with 'frags'
```

A file that does not compile is reported the same way and is not run:

```bash
./Lined/build/lined_headless --script scripts/examples/lined/broken-syntax.luau --seconds 20
```

```
[   0.001] ERROR script scripts/examples/lined/broken-syntax.luau did not compile: scripts/examples/lined/broken-syntax.luau:10: Expected ')' (to close '(' at line 9), got <eof>
script scripts/examples/lined/broken-syntax.luau failed to load: scripts/examples/lined/broken-syntax.luau:10: Expected ')' (to close '(' at line 9), got <eof>
```

## What a script cannot reach

```bash
./Lined/build/lined_headless --script scripts/examples/lined/sandbox.luau --seconds 20
```

```
[   0.001] INFO  [script] io         scripts/examples/lined/sandbox.luau:15: attempt to index nil with 'open'
[   0.001] INFO  [script] os         scripts/examples/lined/sandbox.luau:16: attempt to index nil with 'execute'
[   0.001] INFO  [script] require    scripts/examples/lined/sandbox.luau:17: attempt to call a nil value
[   0.001] INFO  [script] dofile     scripts/examples/lined/sandbox.luau:18: attempt to call a nil value
[   0.001] INFO  [script] debug      scripts/examples/lined/sandbox.luau:19: attempt to index nil with 'traceback'
[   0.001] INFO  [script] Game API:	table: 0x...
[   0.001] INFO  [script] local player:	Player(You)
```

## Runaway scripts

Every callback runs inside the VM with an execution budget: **1,000,000
safepoints for the top-level chunk at load** and **100,000 safepoints per event
handler**. A safepoint is a loop back edge or a call/return boundary, so this is
a few milliseconds of CPU at most, while normal scripts use tens of safepoints.
When the budget is exhausted, the engine raises an error from Luau's interrupt
callback — the same error path as any other script error. No watchdog thread, no
external process, no killing the app.

A top-level infinite loop is refused at load, and the match still plays out:

```bash
cat > /tmp/lined-scripts/loop.luau <<'EOF'
local i = 0
while true do
    i += 1
end
EOF

./Lined/build/lined_headless --script /tmp/lined-scripts/loop.luau --seconds 20
```

```
[   0.010] ERROR script /tmp/lined-scripts/loop.luau failed at load: /tmp/lined-scripts/loop.luau:2: script exceeded its execution budget (1000000 safepoints) and was interrupted
[   0.010] ERROR script /tmp/lined-scripts/loop.luau: script exceeded its execution budget (1000000 safepoints) — load interrupted by the engine
script /tmp/lined-scripts/loop.luau failed to load: /tmp/lined-scripts/loop.luau:2: script exceeded its execution budget (1000000 safepoints) and was interrupted
...
final scores
```

A loop inside an event handler is stopped on that event, the handler is removed,
and the match carries on (the built-in operator resumes if the script owned the
tick):

```bash
cat > /tmp/lined-scripts/loop-handler.luau <<'EOF'
function OnGameStart()
    while true do end
end
EOF

./Lined/build/lined_headless --script /tmp/lined-scripts/loop-handler.luau --seconds 20
```

```
[   0.004] ERROR script /tmp/lined-scripts/loop-handler.luau (OnGameStart): /tmp/lined-scripts/loop-handler.luau:2: script exceeded its execution budget (100000 safepoints) and was interrupted
[   0.004] ERROR script /tmp/lined-scripts/loop-handler.luau (OnGameStart): script exceeded its execution budget (100000 safepoints) — interrupted by the engine; handler removed
...
final scores
```

Unbounded recursion (deep, not expensive) hits Luau's call-stack limit before
any instruction budget, and is reported the same way — with `file:line`, the
budget-class message and the match still finishing:

```bash
cat > /tmp/lined-scripts/deep.luau <<'EOF'
local function deep(n)
    return 1 + deep(n + 1)
end
print(deep(1))
EOF

./Lined/build/lined_headless --script /tmp/lined-scripts/deep.luau --seconds 20
```

```
[   0.002] ERROR script /tmp/lined-scripts/deep.luau failed at load: /tmp/lined-scripts/deep.luau:2: stack overflow
[   0.002] ERROR script /tmp/lined-scripts/deep.luau: script exceeded its execution budget (1000000 safepoints, VM stack limit) — load interrupted by the engine
script /tmp/lined-scripts/deep.luau failed to load: /tmp/lined-scripts/deep.luau:2: stack overflow
...
final scores
```

Expensive recursion (`fib(40)`) is stopped by the instruction budget itself.

Details that make this safe:

* The budget is **not disarmed** when it fires. If the script catches the error
  with its own `pcall` and keeps looping, the next safepoint raises again, so it
  cannot swallow the budget; eventually the error reaches the engine's `pcall`.
* An interrupted handler is nilled out of the event list (and a `Tick` handler
  stops counting as owning the player), so the same spin is not retried every
  tick and the process cannot accumulate runaway handlers.
* Unbounded recursion hits Luau's own call-stack limit before the instruction
  budget. That is the same class of runaway execution: the error carries
  `file:line`, and the engine logs the budget line with `VM stack limit` and
  removes the handler / refuses the load.
* Loading a runaway script repeatedly is bounded: each failed load closes its
  `lua_State` (100 loads of a top-level loop grow RSS by well under a megabyte
  and leave the runtime able to load a good script afterwards).
* Normal scripts are unaffected: the examples use tens of safepoints per
  callback, and the budget only ever fires on code that would otherwise hang.

## The desktop client

On a machine with a desktop session, the same script loads at startup:

```bash
./Lined/build/lined --play --script scripts/examples/lined/aimbot.luau
```

The client also has **SCRIPTS** on the main menu: it lists every `.luau` in
`scripts/examples/lined` (or `$LINED_SCRIPT_DIR`), `ENTER` loads and runs the
selected script, `R` reloads it, `X` unloads it, and the engine log at the bottom
of the screen is the script console (`print` output, errors with `file:line`).
The HUD shows which script is driving the match. A script stays loaded while you
switch maps, modes and matches.

Headless machines have no window: there `lined` loads the script first and then
exits cleanly with `GLFW could not start — is there a desktop session /
display?`, so a broken script is still reported in the log. With no display, use
`lined_headless` (above) to run and debug scripts.

## The language

Luau 0.748, embedded. Available libraries: `base`, `table`, `string`, `math`,
`coroutine`, `utf8`, `bit32`, `buffer`. `print`/`warn` are rebound to the engine
log.

Not available (and not present in the VM either): `io`, `os`, `debug`,
`require`, `loadfile`, `dofile`. Scripts cannot open files, spawn processes, read
environment variables or touch the network. The `buffer`/`string` libraries give
byte-level work if a script needs it, still without any host handle. The only
door out of the VM is the `Game` API.

## Game API

Combatant handles come from `Game:GetLocalPlayer()`, `Game:GetPlayers()`,
`Game:GetBots()` and `Game:FindNearestEnemy([from])`. They refer to the live
engine actors (id 0 is always the local player), so a handle keeps working after
respawns and match restarts.

| `Game` | |
|---|---|
| `GetLocalPlayer()` | handle for the local player (`nil` before a match exists) |
| `GetPlayers()` / `GetBots()` | arrays of handles |
| `FindNearestEnemy([from])` | closest living enemy, or `nil` |
| `GetMapName()` / `GetMode()` | "Causeway" / "Free-for-all" |
| `GetState()` | `"countdown"`, `"live"`, `"over"` |
| `GetTime()` | match clock in seconds |
| `GetFragLimit()` / `SetFragLimit(n)` | read/write the match target (1..999) |
| `Connect(event, fn)` | subscribe to an event (see below) |
| `Log(message)` | write to the engine log |

| Player / Bot | |
|---|---|
| `GetName()` / `GetId()` / `IsLocal()` / `IsBot()` / `IsAlive()` | identity + state |
| `GetPosition()` / `SetPosition(x, y, z)` | `{x=, y=, z=}`; writes are clamped to the arena |
| `GetVelocity()` / `SetVelocity(x, y, z)` | speed-capped at 200 m/s |
| `GetYaw()` / `SetYaw(r)` / `GetPitch()` / `SetPitch(r)` | radians, pitch clamped to the engine limit |
| `LookAt(x, y, z)` | aim the engine's own yaw/pitch at a world point |
| `GetHealth()` / `SetHealth(n)` / `GetMaxHealth()` / `SetMaxHealth(n)` | health state |
| `Fire()` | pull the trigger through the engine's railgun (cooldown applies) |
| `GetWeapon()` / `SetWeapon("rail")` | the shipping weapon is the rail |
| `GetFrags()` / `GetDeaths()` / `GetTeam()` | scoreboard state |
| `Respawn()` | put a dead actor back in the match now |

Events, either as globals (`function OnGameStart() end`, the mission's style) or
through `Game:Connect`:

| Event | Arguments |
|---|---|
| `GameStart` | — (the countdown reached zero) |
| `Frag` | `{ killerId, killerName, victimId, victimName, headshot }` |
| `Respawn` | `{ id, name, isLocal }` |
| `MatchEnd` | `{ winner }` |
| `Tick` | `dt` — subscribing makes the script own the local player |

## Example

```lua
local player = Game:GetLocalPlayer()

function OnGameStart()
    print("Game started!")
end

Game:Connect("Tick", function(dt)
    local enemy = Game:FindNearestEnemy(player)
    if enemy and player:IsAlive() then
        player:LookAt(enemy:GetPosition())
        player:Fire()
    end
end)
```

## Errors and lifecycle

* Compile errors: `script <path> did not compile: <path>:<line>: <message>` — the
  script is not run, the app keeps going.
* Errors inside handlers: `script <path> (<event>): <path>:<line>: <message>`;
  the handler is skipped and the match continues. The first 10 errors are logged,
  then the runtime suppresses repeats until the script is reloaded.
* Runaway execution: `script exceeded its execution budget (<n> safepoints) and
  was interrupted`, with the script's `file:line`, followed by the engine's
  "handler removed" line. See [Runaway scripts](#runaway-scripts).
* `load()` replaces the previous script (its state is closed), `unload()` closes
  the state and drops every handler. Closing the client closes the state.
* A script cannot crash the engine: every call from Lua is bounds-checked
  (position finiteness, arena clamp, health clamps, speed cap) and every handler
  call is wrapped in `lua_pcall` under the execution budget.

## Where it lives

| File | Contents |
| --- | --- |
| `Lined/engine/script/script_runtime.cpp` | sandbox, `Game` table, entity methods, event bridge, budget |
| `Lined/engine/script/script_runtime_stub.cpp` | the same interface for `-DLINED_BUILD_SCRIPTING=OFF` |
| `Lined/engine/script/script_paths.cpp` | script discovery (`$LINED_SCRIPT_DIR`, repo examples) |
| `Lined/game/script_hooks.hpp` | the `GameScriptHooks` seam `game/` dispatches through |
| `Lined/engine/app/client.cpp` | `--script`, the SCRIPTS screen, HUD script chip |
| `scripts/examples/lined/` | runnable examples (`hello`, `aimbot`, `broken`, `broken-syntax`, `sandbox`) |
