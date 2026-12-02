// The seam between the match simulation and whatever is scripting it.
//
// `game/` must not know that Luau exists — the same way the web client keeps its
// THREE-free modules free of the renderer. The script runtime implements this
// interface; the match calls it at the points a Roblox-style script would hook:
// start, frag, respawn, match end, and once per sim tick.
#pragma once

#include <string>

namespace lined {

class GameScriptHooks {
 public:
  virtual ~GameScriptHooks() = default;

  // The countdown reached zero and the match is live.
  virtual void onGameStart() {}
  // Someone killed someone. Ids are combatant ids (0 = local player).
  virtual void onFrag(int killerId, const std::string& killer, int victimId, const std::string& victim,
                      bool headshot) {
    (void)killerId, (void)killer, (void)victimId, (void)victim, (void)headshot;
  }
  virtual void onRespawn(int id, const std::string& name, bool local) {
    (void)id, (void)name, (void)local;
  }
  virtual void onMatchEnd(const std::string& winner) { (void)winner; }
  // Called at the top of every fixed sim tick, before the match advances.
  virtual void onTick(float dt) { (void)dt; }

  // True when the script drives the local player itself (the built-in offline
  // bot-driven "operator" harness steps aside so the script owns the input).
  virtual bool drivesTick() const { return false; }
};

}  // namespace lined
