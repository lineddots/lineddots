// The embedded scripting runtime.
//
// Luau runs *inside* the engine process: the same lua_State is created, fed a
// source file, and ticked by the match loop that renders and simulates the game.
// There is no external interpreter, no child process and no IPC — a script is
// just another system in the engine.
//
// The runtime implements GameScriptHooks, so the match calls it at the same
// points the web client's game loop reports to its UI (start, frag, respawn,
// match end, tick). Scripts reach back into the match only through the `Game`
// table registered here; nothing else in `engine/` knows Luau exists.
//
// Sandboxing: the Luau state opens base/table/string/math/coroutine/utf8/bit32/
// buffer and nothing else. `io`, `os`, `debug`, `require`, `loadfile`, `dofile`
// are not registered, so a script has no filesystem, process or network handle
// to reach for; the only way out of the VM is the `Game` API below.
#pragma once

#include <memory>
#include <string>
#include <vector>

#include "../../game/script_hooks.hpp"

namespace lined {

class LinedGame;
struct ScriptRuntimeImpl;

class ScriptRuntime final : public GameScriptHooks {
 public:
  // The game pointer may be null (the client loads scripts from the menu, then
  // attaches them to the match it opens); attach() before running the match.
  explicit ScriptRuntime(LinedGame* game = nullptr);
  ~ScriptRuntime() override;

  ScriptRuntime(const ScriptRuntime&) = delete;
  ScriptRuntime& operator=(const ScriptRuntime&) = delete;

  // Compile and run `path` in a fresh sandboxed state. Returns false and fills
  // `error` (with `file:line: message` from Luau) when the script cannot load;
  // the previous script, if any, is unloaded first either way.
  bool load(const std::string& path, std::string& error);
  // Close the Luau state and drop every handler (clean teardown).
  void unload();
  // Point the runtime at a different match (the client restarts matches).
  void attach(LinedGame& game);
  void detach();

  bool loaded() const;
  // False when this build was configured with -DLINED_BUILD_SCRIPTING=OFF.
  bool available() const;
  const std::string& path() const;
  // Number of `Game:Connect("Tick", fn)` handlers — when > 0 the script owns
  // the local player and the built-in offline operator steps aside.
  int tickSubscribers() const;
  int errors() const;
  const std::string& lastError() const;

  bool drivesTick() const override;
  void onGameStart() override;
  void onFrag(int killerId, const std::string& killer, int victimId, const std::string& victim,
              bool headshot) override;
  void onRespawn(int id, const std::string& name, bool local) override;
  void onMatchEnd(const std::string& winner) override;
  void onTick(float dt) override;

  // Where example scripts live: $LINED_SCRIPT_DIR, then the repo-relative
  // `scripts/examples/lined` (the client runs from the build tree).
  static std::string defaultScriptDir();
  // Every `.luau` file in `dir`, sorted. Empty when the directory is missing.
  static std::vector<std::string> listScripts(const std::string& dir);

 private:
  std::unique_ptr<ScriptRuntimeImpl> impl_;
};

}  // namespace lined
