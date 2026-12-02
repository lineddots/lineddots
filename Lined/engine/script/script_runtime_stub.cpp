// Fallback runtime for -DLINED_BUILD_SCRIPTING=OFF: same interface, no Luau.
//
// This exists so the headless/dedicated build can drop the interpreter without
// ifdefs spreading through the game, the client or the tools. Everything the
// caller has to do still works; `load` reports why nothing runs.
#include "script_runtime.hpp"

#include "../core/log.hpp"

namespace lined {

struct ScriptRuntimeImpl {};

ScriptRuntime::ScriptRuntime(LinedGame*) : impl_(new ScriptRuntimeImpl) {}
ScriptRuntime::~ScriptRuntime() = default;

bool ScriptRuntime::load(const std::string& path, std::string& error) {
  error = "scripting is disabled in this build (-DLINED_BUILD_SCRIPTING=OFF)";
  LINED_WARN("cannot run %s: %s", path.c_str(), error.c_str());
  return false;
}

void ScriptRuntime::unload() {}
void ScriptRuntime::attach(LinedGame&) {}
void ScriptRuntime::detach() {}
bool ScriptRuntime::loaded() const { return false; }
bool ScriptRuntime::available() const { return false; }
const std::string& ScriptRuntime::path() const {
  static const std::string kNone;
  return kNone;
}
int ScriptRuntime::tickSubscribers() const { return 0; }
int ScriptRuntime::errors() const { return 0; }
const std::string& ScriptRuntime::lastError() const {
  static const std::string kNone;
  return kNone;
}
bool ScriptRuntime::drivesTick() const { return false; }
void ScriptRuntime::onGameStart() {}
void ScriptRuntime::onFrag(int, const std::string&, int, const std::string&, bool) {}
void ScriptRuntime::onRespawn(int, const std::string&, bool) {}
void ScriptRuntime::onMatchEnd(const std::string&) {}
void ScriptRuntime::onTick(float) {}

}  // namespace lined
