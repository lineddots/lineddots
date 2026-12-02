// Luau, embedded in the engine process.
//
// The shape of this file mirrors what a developer sees in the script editor:
//   1. a sandboxed lua_State (no io/os/debug/require — Luau's VM has no host
//      handles at all, and only the libraries listed below are opened),
//   2. the `Game` API table (match queries + configuration),
//   3. Player/Bot userdata with a metatable of engine methods,
//   4. the event bridge: script handlers are called from GameScriptHooks, and
//      every error they raise is logged with the script's file/line and then
//      swallowed, so a broken script can never take the app down.
//
// Errors from Luau already read `path:line: message`, which is what the console
// and the headless log show; nothing here reformats or hides them.
#include "script_runtime.hpp"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

#include "../../game/game.hpp"
#include "../core/log.hpp"

#include "lua.h"
#include "luacode.h"
#include "lualib.h"

namespace lined {
namespace {

constexpr const char* kRegGame = "lined.game";
constexpr const char* kRegImpl = "lined.impl";
constexpr const char* kRegHandlers = "lined.handlers";
constexpr const char* kEntityMeta = "lined.entity";

constexpr const char* kEventNames[] = {"GameStart", "Frag", "Respawn", "MatchEnd", "Tick"};

// Execution budget, in Luau safepoints (loop back edges and call/return
// boundaries). A safepoint costs a couple of nanoseconds, so 100k is a few
// milliseconds of runaway code, while a normal handler uses tens of safepoints
// and the example scripts stay far below this. Every top-level chunk and every
// event handler gets a fresh budget; scripts that exceed it are interrupted by
// the VM itself (not a watchdog thread), and the handler that did it is removed
// so the match keeps running.
constexpr long kLoadBudget = 1000000;     // ~0.6s of CPU at most
constexpr long kHandlerBudget = 100000;   // ~6ms of CPU at most, per event
constexpr const char* kBudgetReason = "script exceeded its execution budget";

struct EntityHandle {
  int id = 0;  // 0 = local player, 1..N = bots (the HUD's combatant ids)
};

// One combatant's live fields, resolved from a script-facing id. Pointers are
// null only when the id no longer exists (a match with fewer bots).
struct Target {
  bool ok = false;
  int id = -1;
  bool local = false;
  bool bot = false;
  std::string name;
  Vec3* pos = nullptr;
  Vec3* vel = nullptr;
  float* yaw = nullptr;
  float* pitch = nullptr;
  float* health = nullptr;
  float* maxHealth = nullptr;
  bool* alive = nullptr;  // bots only; the local player is alive by match state
  int team = 0;
};

bool allFinite(const Vec3& v) {
  return std::isfinite(v.x) && std::isfinite(v.y) && std::isfinite(v.z);
}

// Read (x, y, z) or a { x = , y = , z = } table. Anything non-numeric raises a
// normal Luau argument error, which the event bridge reports.
Vec3 readVec3(lua_State* L, int idx) {
  Vec3 v;
  if (lua_istable(L, idx)) {
    lua_getfield(L, idx, "x");
    v.x = static_cast<float>(luaL_checknumber(L, -1));
    lua_pop(L, 1);
    lua_getfield(L, idx, "y");
    v.y = static_cast<float>(luaL_checknumber(L, -1));
    lua_pop(L, 1);
    lua_getfield(L, idx, "z");
    v.z = static_cast<float>(luaL_checknumber(L, -1));
    lua_pop(L, 1);
  } else {
    v.x = static_cast<float>(luaL_checknumber(L, idx));
    v.y = static_cast<float>(luaL_checknumber(L, idx + 1));
    v.z = static_cast<float>(luaL_checknumber(L, idx + 2));
  }
  if (!allFinite(v)) luaL_error(L, "position/velocity components must be finite numbers");
  return v;
}

void pushVec3(lua_State* L, const Vec3& v) {
  lua_createtable(L, 0, 3);
  lua_pushnumber(L, v.x);
  lua_setfield(L, -2, "x");
  lua_pushnumber(L, v.y);
  lua_setfield(L, -2, "y");
  lua_pushnumber(L, v.z);
  lua_setfield(L, -2, "z");
}

Vec3 clampToArena(const Arena& arena, Vec3 p) {
  const float pad = 2.0f;
  p.x = clampf(p.x, arena.bounds.min.x - pad, arena.bounds.max.x + pad);
  p.z = clampf(p.z, arena.bounds.min.z - pad, arena.bounds.max.z + pad);
  p.y = clampf(p.y, arena.bounds.min.y - 4.0f, arena.bounds.max.y + 40.0f);
  return p;
}

ScriptRuntimeImpl* implOf(lua_State* L);
LinedGame* gameOf(lua_State* L);

int entId(lua_State* L, int idx) {
  void* raw = lua_touserdata(L, idx);
  bool correct = false;
  if (raw && lua_getmetatable(L, idx)) {
    lua_getfield(L, LUA_REGISTRYINDEX, kEntityMeta);
    correct = lua_rawequal(L, -1, -2) != 0;
    lua_pop(L, 2);
  }
  if (!correct) {
    luaL_error(L, "expected a Player/Bot handle, got %s", luaL_typename(L, idx));
  }
  return static_cast<EntityHandle*>(raw)->id;
}

int pushEntity(lua_State* L, int id) {
  auto* handle = static_cast<EntityHandle*>(lua_newuserdata(L, sizeof(EntityHandle)));
  handle->id = id;
  lua_getfield(L, LUA_REGISTRYINDEX, kEntityMeta);
  lua_setmetatable(L, -2);
  return 1;
}

}  // namespace

struct ScriptRuntimeImpl {
  LinedGame* game = nullptr;
  lua_State* L = nullptr;
  std::string path;
  int tickCount = 0;
  int errorCount = 0;
  std::string lastError;

  // Execution budget. The Luau interrupt callback (installed in installApi)
  // counts down `budgetLeft` at VM safepoints; when it reaches zero the callback
  // raises a normal Luau error, which unwinds into the pcall below like any
  // other script error. `interrupted` says the stop came from the engine, so
  // the caller can remove the offending handler.
  long budgetLeft = 0;
  long budgetTotal = 0;
  bool budgetArmed = false;
  bool interrupted = false;
  long lastBudgetUsed = 0;

  Target resolve(int id);
  void installApi();
  void dispatch(const char* event, const char* globalName, int nargs);
  bool callTop(const char* what, int nargs, long budget);
  void closeState();
};

namespace {

// Luau calls this at safepoints (loop back edges, call/ret, GC steps). Only
// instruction safepoints (gc == -1) spend budget; the GC's own notifications are
// ignored so collection never counts against a script.
void script_interrupt(lua_State* L, int gc) {
  if (gc >= 0) return;
  auto* impl = static_cast<ScriptRuntimeImpl*>(lua_callbacks(L)->userdata);
  if (!impl || !impl->budgetArmed) return;
  if (impl->budgetLeft > 1) {
    --impl->budgetLeft;
    return;
  }
  // Exhausted. The budget is *not* disarmed before raising: if the script
  // catches this error with its own pcall and keeps going, the very next
  // safepoint (even in the catching loop) raises again, so a script cannot
  // swallow the budget and keep the process busy.
  impl->lastBudgetUsed = impl->budgetTotal - impl->budgetLeft;
  impl->budgetLeft = 1;
  impl->interrupted = true;
  // Report the interrupted line. At a loop back edge the VM has already stepped
  // past the instruction, so error propagation cannot attach a position itself;
  // level 0 of the running thread is the Lua function being interrupted and its
  // `currentline` is the loop/recursion line. The file is the script we loaded
  // (the only source that can run in this state).
  lua_Debug ar;
  const int line = lua_getinfo(L, 0, "l", &ar) ? ar.currentline : 0;
  if (line > 0) {
    lua_pushfstring(L, "%s:%d: ", impl->path.c_str(), line);
  } else {
    lua_pushfstring(L, "%s: ", impl->path.c_str());
  }
  lua_pushfstring(L, "%s (%d safepoints) and was interrupted", kBudgetReason,
                  static_cast<int>(impl->budgetTotal));
  lua_concat(L, 2);
  lua_error(L);
}

}  // namespace

namespace {

ScriptRuntimeImpl* implOf(lua_State* L) {
  lua_getfield(L, LUA_REGISTRYINDEX, kRegImpl);
  auto* impl = static_cast<ScriptRuntimeImpl*>(lua_touserdata(L, -1));
  lua_pop(L, 1);
  return impl;
}

LinedGame* gameOf(lua_State* L) {
  lua_getfield(L, LUA_REGISTRYINDEX, kRegGame);
  auto* game = static_cast<LinedGame*>(lua_touserdata(L, -1));
  lua_pop(L, 1);
  return game;
}

// ── Entity methods (Player and Bot share one metatable) ────────────────────
int ent_get_name(lua_State* L) {
  const Target t = implOf(L)->resolve(entId(L, 1));
  if (!t.ok) return 0;
  lua_pushstring(L, t.name.c_str());
  return 1;
}

int ent_get_id(lua_State* L) {
  lua_pushinteger(L, implOf(L)->resolve(entId(L, 1)).id);
  return 1;
}

int ent_is_local(lua_State* L) {
  lua_pushboolean(L, implOf(L)->resolve(entId(L, 1)).local ? 1 : 0);
  return 1;
}

int ent_is_bot(lua_State* L) {
  lua_pushboolean(L, implOf(L)->resolve(entId(L, 1)).bot ? 1 : 0);
  return 1;
}

int ent_is_alive(lua_State* L) {
  ScriptRuntimeImpl& I = *implOf(L);
  const Target t = I.resolve(entId(L, 1));
  if (!t.ok) {
    lua_pushboolean(L, 0);
    return 1;
  }
  lua_pushboolean(L, (t.bot ? *t.alive : I.game->localAlive()) ? 1 : 0);
  return 1;
}

int ent_get_position(lua_State* L) {
  const Target t = implOf(L)->resolve(entId(L, 1));
  if (!t.ok) return 0;
  pushVec3(L, *t.pos);
  return 1;
}

int ent_set_position(lua_State* L) {
  ScriptRuntimeImpl& I = *implOf(L);
  const Target t = I.resolve(entId(L, 1));
  if (!t.ok) {
    lua_pushboolean(L, 0);
    return 1;
  }
  const Vec3 p = clampToArena(I.game->arena(), readVec3(L, 2));
  *t.pos = p;
  *t.vel = Vec3{};  // a teleport (or revive) starts at rest
  lua_pushboolean(L, 1);
  return 1;
}

int ent_get_velocity(lua_State* L) {
  const Target t = implOf(L)->resolve(entId(L, 1));
  if (!t.ok) return 0;
  pushVec3(L, *t.vel);
  return 1;
}

int ent_set_velocity(lua_State* L) {
  const Target t = implOf(L)->resolve(entId(L, 1));
  if (!t.ok) {
    lua_pushboolean(L, 0);
    return 1;
  }
  Vec3 v = readVec3(L, 2);
  const float speed = length(v);
  const float cap = 200.0f;
  if (speed > cap) v = v * (cap / speed);
  *t.vel = v;
  lua_pushboolean(L, 1);
  return 1;
}

int ent_get_yaw(lua_State* L) {
  const Target t = implOf(L)->resolve(entId(L, 1));
  if (!t.ok) return 0;
  lua_pushnumber(L, *t.yaw);
  return 1;
}

int ent_set_yaw(lua_State* L) {
  const Target t = implOf(L)->resolve(entId(L, 1));
  if (!t.ok) {
    lua_pushboolean(L, 0);
    return 1;
  }
  *t.yaw = wrapPi(static_cast<float>(luaL_checknumber(L, 2)));
  lua_pushboolean(L, 1);
  return 1;
}

int ent_get_pitch(lua_State* L) {
  const Target t = implOf(L)->resolve(entId(L, 1));
  if (!t.ok) return 0;
  lua_pushnumber(L, *t.pitch);
  return 1;
}

int ent_set_pitch(lua_State* L) {
  ScriptRuntimeImpl& I = *implOf(L);
  const Target t = I.resolve(entId(L, 1));
  if (!t.ok) {
    lua_pushboolean(L, 0);
    return 1;
  }
  const float limit = I.game->data().tun.pitchLimit;
  *t.pitch = clampf(static_cast<float>(luaL_checknumber(L, 2)), -limit, limit);
  lua_pushboolean(L, 1);
  return 1;
}

// Aim an entity's yaw/pitch at a world point: the same yaw/pitch-to-direction
// convention the railgun fires with, so a script that calls LookAt then Fire
// hits what it aimed at.
int ent_look_at(lua_State* L) {
  ScriptRuntimeImpl& I = *implOf(L);
  const Target t = I.resolve(entId(L, 1));
  if (!t.ok) {
    lua_pushboolean(L, 0);
    return 1;
  }
  const Vec3 target = readVec3(L, 2);
  const Tunables& tun = I.game->data().tun;
  const float eye = tun.eyeHeight;
  Vec3 d = target - (*t.pos + Vec3{0.0f, eye, 0.0f});
  if (lengthSq(d) < 1e-6f) {
    lua_pushboolean(L, 0);
    return 1;
  }
  d = normalize(d);
  *t.yaw = std::atan2(-d.x, -d.z);
  *t.pitch = clampf(std::atan2(d.y, std::sqrt(d.x * d.x + d.z * d.z)), -tun.pitchLimit, tun.pitchLimit);
  lua_pushboolean(L, 1);
  return 1;
}

int ent_get_health(lua_State* L) {
  const Target t = implOf(L)->resolve(entId(L, 1));
  if (!t.ok) return 0;
  lua_pushnumber(L, *t.health);
  return 1;
}

int ent_set_health(lua_State* L) {
  const Target t = implOf(L)->resolve(entId(L, 1));
  if (!t.ok) {
    lua_pushboolean(L, 0);
    return 1;
  }
  const double v = luaL_checknumber(L, 2);
  if (!std::isfinite(v)) luaL_error(L, "health must be a finite number");
  *t.health = clampf(static_cast<float>(v), 0.0f, *t.maxHealth);
  lua_pushboolean(L, 1);
  return 1;
}

int ent_get_max_health(lua_State* L) {
  const Target t = implOf(L)->resolve(entId(L, 1));
  if (!t.ok) return 0;
  lua_pushnumber(L, *t.maxHealth);
  return 1;
}

int ent_set_max_health(lua_State* L) {
  const Target t = implOf(L)->resolve(entId(L, 1));
  if (!t.ok) {
    lua_pushboolean(L, 0);
    return 1;
  }
  const double v = luaL_checknumber(L, 2);
  if (!std::isfinite(v) || v < 1.0 || v > 100000.0) {
    luaL_error(L, "max health must be between 1 and 100000");
  }
  *t.maxHealth = static_cast<float>(v);
  if (*t.health > *t.maxHealth) *t.health = *t.maxHealth;
  lua_pushboolean(L, 1);
  return 1;
}

int ent_fire(lua_State* L) {
  ScriptRuntimeImpl& I = *implOf(L);
  const int id = entId(L, 1);
  lua_pushboolean(L, I.game->fireWeapon(id) ? 1 : 0);
  return 1;
}

int ent_respawn(lua_State* L) {
  ScriptRuntimeImpl& I = *implOf(L);
  lua_pushboolean(L, I.game->respawnEntity(entId(L, 1)) ? 1 : 0);
  return 1;
}

int ent_get_weapon(lua_State* L) {
  (void)L;
  lua_pushstring(L, "rail");
  return 1;
}

int ent_set_weapon(lua_State* L) {
  const char* name = luaL_checklstring(L, 2, nullptr);
  const bool supported = std::strcmp(name, "rail") == 0 || std::strcmp(name, "railgun") == 0;
  if (!supported) {
    luaL_error(L, "unknown weapon '%s' (this build ships the rail)", name);
  }
  lua_pushboolean(L, 1);
  return 1;
}

int ent_get_frags(lua_State* L) {
  ScriptRuntimeImpl& I = *implOf(L);
  const ScoreRow* row = I.game->rowFor(entId(L, 1));
  lua_pushinteger(L, row ? row->frags : 0);
  return 1;
}

int ent_get_deaths(lua_State* L) {
  ScriptRuntimeImpl& I = *implOf(L);
  const ScoreRow* row = I.game->rowFor(entId(L, 1));
  lua_pushinteger(L, row ? row->deaths : 0);
  return 1;
}

int ent_get_team(lua_State* L) {
  lua_pushinteger(L, implOf(L)->resolve(entId(L, 1)).team);
  return 1;
}

int ent_tostring(lua_State* L) {
  const Target t = implOf(L)->resolve(entId(L, 1));
  if (!t.ok) {
    lua_pushstring(L, "Player(?)");
    return 1;
  }
  lua_pushfstring(L, "%s(%s)", t.bot ? "Bot" : "Player", t.name.c_str());
  return 1;
}

const luaL_Reg kEntityMethods[] = {
    {"GetName", ent_get_name},
    {"GetId", ent_get_id},
    {"IsLocal", ent_is_local},
    {"IsBot", ent_is_bot},
    {"IsAlive", ent_is_alive},
    {"GetPosition", ent_get_position},
    {"SetPosition", ent_set_position},
    {"GetVelocity", ent_get_velocity},
    {"SetVelocity", ent_set_velocity},
    {"GetYaw", ent_get_yaw},
    {"SetYaw", ent_set_yaw},
    {"GetPitch", ent_get_pitch},
    {"SetPitch", ent_set_pitch},
    {"LookAt", ent_look_at},
    {"GetHealth", ent_get_health},
    {"SetHealth", ent_set_health},
    {"GetMaxHealth", ent_get_max_health},
    {"SetMaxHealth", ent_set_max_health},
    {"Fire", ent_fire},
    {"Respawn", ent_respawn},
    {"GetWeapon", ent_get_weapon},
    {"SetWeapon", ent_set_weapon},
    {"GetFrags", ent_get_frags},
    {"GetDeaths", ent_get_deaths},
    {"GetTeam", ent_get_team},
    {nullptr, nullptr},
};

// ── Game API ───────────────────────────────────────────────────────────────
int game_get_local_player(lua_State* L) { return pushEntity(L, 0); }

int game_get_players(lua_State* L) {
  LinedGame* game = gameOf(L);
  if (!game) return 0;
  lua_createtable(L, static_cast<int>(game->bots().size()) + 1, 0);
  pushEntity(L, 0);
  lua_rawseti(L, -2, 1);
  int n = 2;
  for (const Bot& bot : game->bots()) {
    pushEntity(L, bot.id);
    lua_rawseti(L, -2, n++);
  }
  return 1;
}

int game_get_bots(lua_State* L) {
  LinedGame* game = gameOf(L);
  if (!game) return 0;
  lua_createtable(L, static_cast<int>(game->bots().size()), 0);
  int n = 1;
  for (const Bot& bot : game->bots()) {
    pushEntity(L, bot.id);
    lua_rawseti(L, -2, n++);
  }
  return 1;
}

int game_find_nearest_enemy(lua_State* L) {
  LinedGame* game = gameOf(L);
  if (!game) return 0;
  ScriptRuntimeImpl& I = *implOf(L);
  int fromId = 0;
  if (!lua_isnoneornil(L, 2)) fromId = entId(L, 2);
  Target from = I.resolve(fromId);
  if (!from.ok) return 0;

  const ScoreRow* fromRow = game->rowFor(fromId);
  const int fromTeam = fromRow ? fromRow->team : 0;
  int best = -1;
  float bestDist = 1e30f;
  for (int id = 0; id <= static_cast<int>(game->bots().size()); ++id) {
    if (id == fromId) continue;
    Target t = I.resolve(id);
    if (!t.ok) continue;
    const bool alive = t.bot ? *t.alive : game->localAlive();
    if (!alive) continue;
    const ScoreRow* row = game->rowFor(id);
    if (fromTeam != 0 && row && row->team == fromTeam) continue;
    const float dist = lengthSq(*t.pos - *from.pos);
    if (dist < bestDist) {
      bestDist = dist;
      best = id;
    }
  }
  if (best < 0) return 0;
  return pushEntity(L, best);
}

int game_get_map_name(lua_State* L) {
  LinedGame* game = gameOf(L);
  if (!game) return 0;
  lua_pushstring(L, game->hud().mapName.c_str());
  return 1;
}

int game_get_mode(lua_State* L) {
  LinedGame* game = gameOf(L);
  if (!game) return 0;
  lua_pushstring(L, game->hud().modeLabel.c_str());
  return 1;
}

int game_get_state(lua_State* L) {
  LinedGame* game = gameOf(L);
  if (!game) return 0;
  const HudSnapshot hud = game->hud();
  lua_pushstring(L, hud.over ? "over" : (hud.warmup ? "countdown" : "live"));
  return 1;
}

int game_get_time(lua_State* L) {
  LinedGame* game = gameOf(L);
  if (!game) return 0;
  lua_pushnumber(L, game->matchClock());
  return 1;
}

int game_get_frag_limit(lua_State* L) {
  LinedGame* game = gameOf(L);
  if (!game) return 0;
  lua_pushinteger(L, game->fragLimit());
  return 1;
}

int game_set_frag_limit(lua_State* L) {
  LinedGame* game = gameOf(L);
  if (!game) return 0;
  const int limit = static_cast<int>(luaL_checkinteger(L, 2));
  if (limit < 1 || limit > 999) luaL_error(L, "frag limit must be between 1 and 999");
  game->setFragLimitOverride(limit);
  lua_pushinteger(L, game->fragLimit());
  return 1;
}

int game_log(lua_State* L) {
  const char* message = luaL_checklstring(L, 2, nullptr);
  LINED_INFO("[script] %s", message);
  return 0;
}

// Game:Connect("Frag", function(ev) ... end) — the script-facing event bridge.
int game_connect(lua_State* L) {
  const char* event = luaL_checklstring(L, 2, nullptr);
  if (!lua_isfunction(L, 3)) {
    luaL_error(L, "Game:Connect expects (event, function), got %s", luaL_typename(L, 3));
  }
  bool known = false;
  for (const char* name : kEventNames) {
    if (std::strcmp(name, event) == 0) known = true;
  }
  if (!known) {
    luaL_error(L, "unknown event '%s' (GameStart, Frag, Respawn, MatchEnd, Tick)", event);
  }

  lua_getfield(L, LUA_REGISTRYINDEX, kRegHandlers);
  lua_getfield(L, -1, event);
  if (!lua_istable(L, -1)) {
    lua_pop(L, 1);
    lua_newtable(L);
    lua_pushvalue(L, -1);
    lua_setfield(L, -3, event);
  }
  const int count = static_cast<int>(lua_objlen(L, -1));
  lua_pushvalue(L, 3);
  lua_rawseti(L, -2, count + 1);
  lua_pop(L, 2);

  if (std::strcmp(event, "Tick") == 0) ++implOf(L)->tickCount;
  lua_pushboolean(L, 1);
  return 1;
}

const luaL_Reg kGameMethods[] = {
    {"GetLocalPlayer", game_get_local_player},
    {"GetPlayers", game_get_players},
    {"GetBots", game_get_bots},
    {"FindNearestEnemy", game_find_nearest_enemy},
    {"GetMapName", game_get_map_name},
    {"GetMode", game_get_mode},
    {"GetState", game_get_state},
    {"GetTime", game_get_time},
    {"GetFragLimit", game_get_frag_limit},
    {"SetFragLimit", game_set_frag_limit},
    {"Connect", game_connect},
    {"Log", game_log},
    {nullptr, nullptr},
};

// print(...) / warn(...) into the engine log, where the client console and the
// headless stdout both read them. Values go through __tostring like Luau's own
// print, so `print(player)` reads Player(You).
int script_print(lua_State* L) {
  const int n = lua_gettop(L);
  std::string line;
  for (int i = 1; i <= n; ++i) {
    size_t len = 0;
    const char* text = luaL_tolstring(L, i, &len);
    if (i > 1) line += '\t';
    if (text) line.append(text, len);
    lua_pop(L, 1);
  }
  LINED_INFO("[script] %s", line.c_str());
  return 0;
}

int script_warn(lua_State* L) {
  const int n = lua_gettop(L);
  std::string line;
  for (int i = 1; i <= n; ++i) {
    size_t len = 0;
    const char* text = luaL_tolstring(L, i, &len);
    if (i > 1) line += '\t';
    if (text) line.append(text, len);
    lua_pop(L, 1);
  }
  LINED_WARN("[script] %s", line.c_str());
  return 0;
}

}  // namespace

// ── Runtime plumbing ───────────────────────────────────────────────────────

Target ScriptRuntimeImpl::resolve(int id) {
  Target t;
  t.id = id;
  if (!game) return t;
  if (id == 0) {
    Player& p = game->player();
    t.ok = true;
    t.local = true;
    t.name = "You";
    t.pos = &p.pos;
    t.vel = &p.vel;
    t.yaw = &p.yaw;
    t.pitch = &p.pitch;
    t.health = &p.health;
    t.maxHealth = &p.maxHealth;
    const ScoreRow* row = game->rowFor(0);
    if (row) t.team = row->team;
    return t;
  }
  for (Bot& bot : game->bots()) {
    if (bot.id != id) continue;
    t.ok = true;
    t.bot = true;
    t.name = bot.name;
    t.team = bot.team;
    t.pos = &bot.pos;
    t.vel = &bot.vel;
    t.yaw = &bot.yaw;
    t.pitch = &bot.pitch;
    t.health = &bot.health;
    t.maxHealth = &bot.maxHealth;
    t.alive = &bot.alive;
    return t;
  }
  return t;
}

void ScriptRuntimeImpl::installApi() {
  // Library allowlist. Luau's VM has no io/process/network bindings at all; not
  // opening os/debug/require additionally removes clocks, env access, the
  // debug registry and module loading. What remains is pure computation.
  const luaL_Reg libs[] = {
      {"", luaopen_base},
      {"coroutine", luaopen_coroutine},
      {"table", luaopen_table},
      {"string", luaopen_string},
      {"math", luaopen_math},
      {"utf8", luaopen_utf8},
      {"bit32", luaopen_bit32},
      {"buffer", luaopen_buffer},
      {nullptr, nullptr},
  };
  for (const luaL_Reg* lib = libs; lib->func; ++lib) {
    lua_pushcfunction(L, lib->func, lib->name);
    lua_pushstring(L, lib->name);
    lua_call(L, 1, 0);
  }

  // The execution budget lives in the VM: Luau calls this at safepoints and we
  // raise a normal Lua error from it, so an over-budget script unwinds exactly
  // like a broken one (no watchdog thread, no external process, no app kill).
  lua_Callbacks* callbacks = lua_callbacks(L);
  callbacks->userdata = this;
  callbacks->interrupt = script_interrupt;

  lua_pushlightuserdata(L, this);
  lua_setfield(L, LUA_REGISTRYINDEX, kRegImpl);
  lua_pushlightuserdata(L, game);
  lua_setfield(L, LUA_REGISTRYINDEX, kRegGame);
  lua_newtable(L);
  lua_setfield(L, LUA_REGISTRYINDEX, kRegHandlers);

  lua_pushcfunction(L, script_print, "print");
  lua_setglobal(L, "print");
  lua_pushcfunction(L, script_warn, "warn");
  lua_setglobal(L, "warn");

  luaL_newmetatable(L, kEntityMeta);
  lua_newtable(L);
  for (const luaL_Reg* method = kEntityMethods; method->name; ++method) {
    lua_pushcfunction(L, method->func, method->name);
    lua_setfield(L, -2, method->name);
  }
  lua_setfield(L, -2, "__index");
  lua_pushcfunction(L, ent_tostring, "__tostring");
  lua_setfield(L, -2, "__tostring");
  lua_pushstring(L, "Player");
  lua_setfield(L, -2, "__type");
  lua_pop(L, 1);

  lua_newtable(L);
  for (const luaL_Reg* method = kGameMethods; method->name; ++method) {
    lua_pushcfunction(L, method->func, method->name);
    lua_setfield(L, -2, method->name);
  }
  lua_setglobal(L, "Game");
}

// Runs one script callback with a fresh execution budget. Returns true when the
// engine had to stop it (budget or VM stack limit), so the caller can drop the
// handler instead of running it again next tick.
bool ScriptRuntimeImpl::callTop(const char* what, int nargs, long budget) {
  // Nested dispatch (a handler that triggers another event) must not clobber the
  // outer call's remaining budget.
  const long savedLeft = budgetLeft;
  const long savedTotal = budgetTotal;
  const bool savedArmed = budgetArmed;
  const bool savedInterrupted = interrupted;
  const long savedUsed = lastBudgetUsed;

  budgetLeft = budget;
  budgetTotal = budget;
  budgetArmed = true;
  interrupted = false;

  const int status = lua_pcall(L, nargs, 0, 0);

  budgetArmed = false;
  bool stopped = interrupted;

  if (status != 0) {
    const char* message = lua_tostring(L, -1);
    lastError = message ? message : "unknown script error";
    ++errorCount;
    const bool stackOverflow = lastError.find("stack overflow") != std::string::npos;
    if (stackOverflow && !interrupted) {
      // Deep recursion hits the VM's own call-stack limit before the instruction
      // budget. Same class of runaway execution, same handling: report it with
      // file/line, stop this handler, keep the match alive.
      stopped = true;
    }
    if (errorCount <= 10) {
      LINED_ERROR("script %s (%s): %s", path.c_str(), what, lastError.c_str());
      if (stopped) {
        LINED_ERROR("script %s (%s): %s (%ld safepoints%s) — interrupted by the engine; handler removed",
                    path.c_str(), what, kBudgetReason, budget,
                    stackOverflow && !interrupted ? ", VM stack limit" : "");
      }
    } else if (errorCount == 11) {
      LINED_ERROR("script %s: further errors suppressed until reload", path.c_str());
    }
    lua_pop(L, 1);
  }

  budgetLeft = savedLeft;
  budgetTotal = savedTotal;
  budgetArmed = savedArmed;
  lastBudgetUsed = savedUsed;
  interrupted = savedInterrupted;
  return stopped;
}

void ScriptRuntimeImpl::dispatch(const char* event, const char* globalName, int nargs) {
  if (!L) return;
  const int base = lua_gettop(L) - nargs;

  // Handlers registered through Game:Connect.
  lua_getfield(L, LUA_REGISTRYINDEX, kRegHandlers);
  if (lua_istable(L, -1)) {
    lua_getfield(L, -1, event);
    if (lua_istable(L, -1)) {
      const int count = static_cast<int>(lua_objlen(L, -1));
      for (int i = 1; i <= count; ++i) {
        lua_rawgeti(L, -1, i);
        if (!lua_isfunction(L, -1)) {
          lua_pop(L, 1);
          continue;
        }
        for (int a = 1; a <= nargs; ++a) lua_pushvalue(L, base + a);
        if (callTop(event, nargs, kHandlerBudget)) {
          // Stop re-running a handler the engine had to interrupt: nil it out of
          // the list (and stop counting it as owning the tick), so the match and
          // the built-in operator carry on.
          lua_pushnil(L);
          lua_rawseti(L, -2, i);
          if (std::strcmp(event, "Tick") == 0 && tickCount > 0) --tickCount;
        }
      }
    }
    lua_pop(L, 1);
  }
  lua_pop(L, 1);

  // The mission's illustrative style: a global `function OnGameStart() ... end`.
  if (globalName) {
    lua_getglobal(L, globalName);
    if (lua_isfunction(L, -1)) {
      for (int a = 1; a <= nargs; ++a) lua_pushvalue(L, base + a);
      if (callTop(globalName, nargs, kHandlerBudget)) {
        lua_pushnil(L);
        lua_setglobal(L, globalName);
        if (std::strcmp(globalName, "OnTick") == 0 && tickCount > 0) --tickCount;
      }
    } else {
      lua_pop(L, 1);
    }
  }
}

void ScriptRuntimeImpl::closeState() {
  if (!L) return;
  if (!path.empty()) LINED_INFO("script unloaded: %s", path.c_str());
  lua_close(L);
  L = nullptr;
  path.clear();
  tickCount = 0;
}

// ── Public interface ───────────────────────────────────────────────────────

ScriptRuntime::ScriptRuntime(LinedGame* game) : impl_(new ScriptRuntimeImpl) { impl_->game = game; }

ScriptRuntime::~ScriptRuntime() {
  impl_->closeState();
}

bool ScriptRuntime::load(const std::string& path, std::string& error) {
  // `path` may alias path() (the scripts screen reloads the current file), so
  // take a copy before unload() clears it.
  const std::string target = path;
  unload();

  std::ifstream file(target, std::ios::binary);
  if (!file) {
    error = "cannot open " + target;
    LINED_ERROR("script: %s", error.c_str());
    return false;
  }
  const std::string source((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());

  lua_State* L = luaL_newstate();
  if (!L) {
    error = "out of memory creating the Luau state";
    LINED_ERROR("script: %s", error.c_str());
    return false;
  }
  impl_->L = L;
  impl_->path = target;
  impl_->errorCount = 0;
  impl_->lastError.clear();
  impl_->installApi();

  size_t bytecodeSize = 0;
  char* bytecode = luau_compile(source.data(), source.size(), nullptr, &bytecodeSize);
  const std::string chunkName = "@" + target;
  int status = luau_load(L, chunkName.c_str(), bytecode, bytecodeSize, 0);
  std::free(bytecode);
  if (status != 0) {
    const char* message = lua_tostring(L, -1);
    error = message ? message : "script failed to compile";
    lua_pop(L, 1);
    LINED_ERROR("script %s did not compile: %s", target.c_str(), error.c_str());
    impl_->closeState();
    return false;
  }

  // The top-level chunk gets a larger budget than an event handler: it may build
  // tables and place objects, but a `while true do end` at load still has to
  // return control instead of freezing the client.
  impl_->budgetLeft = kLoadBudget;
  impl_->budgetTotal = kLoadBudget;
  impl_->budgetArmed = true;
  impl_->interrupted = false;
  const int chunkStatus = lua_pcall(L, 0, 0, 0);
  impl_->budgetArmed = false;
  if (chunkStatus != 0) {
    const char* message = lua_tostring(L, -1);
    error = message ? message : "script failed while running";
    lua_pop(L, 1);
    LINED_ERROR("script %s failed at load: %s", target.c_str(), error.c_str());
    if (impl_->interrupted || error.find("stack overflow") != std::string::npos) {
      LINED_ERROR("script %s: %s (%ld safepoints%s) — load interrupted by the engine", target.c_str(),
                  kBudgetReason, kLoadBudget,
                  impl_->interrupted ? "" : ", VM stack limit");
    }
    impl_->closeState();
    return false;
  }

  LINED_INFO("script loaded: %s (%d tick handler%s, sandboxed Luau)", target.c_str(), impl_->tickCount,
             impl_->tickCount == 1 ? "" : "s");
  return true;
}

void ScriptRuntime::unload() {
  impl_->closeState();
}

void ScriptRuntime::attach(LinedGame& game) {
  impl_->game = &game;
  if (impl_->L) {
    lua_pushlightuserdata(impl_->L, &game);
    lua_setfield(impl_->L, LUA_REGISTRYINDEX, kRegGame);
  }
}

void ScriptRuntime::detach() { impl_->game = nullptr; }

bool ScriptRuntime::loaded() const { return impl_->L != nullptr; }
bool ScriptRuntime::available() const { return true; }
const std::string& ScriptRuntime::path() const { return impl_->path; }
int ScriptRuntime::tickSubscribers() const { return impl_->tickCount; }
int ScriptRuntime::errors() const { return impl_->errorCount; }
const std::string& ScriptRuntime::lastError() const { return impl_->lastError; }

bool ScriptRuntime::drivesTick() const { return impl_->L != nullptr && impl_->game != nullptr && impl_->tickCount > 0; }

void ScriptRuntime::onGameStart() {
  if (!impl_->L || !impl_->game) return;
  impl_->dispatch("GameStart", "OnGameStart", 0);
}

void ScriptRuntime::onFrag(int killerId, const std::string& killer, int victimId, const std::string& victim,
                           bool headshot) {
  lua_State* L = impl_->L;
  if (!L || !impl_->game) return;
  lua_createtable(L, 0, 6);
  lua_pushinteger(L, killerId);
  lua_setfield(L, -2, "killerId");
  lua_pushstring(L, killer.c_str());
  lua_setfield(L, -2, "killerName");
  lua_pushinteger(L, victimId);
  lua_setfield(L, -2, "victimId");
  lua_pushstring(L, victim.c_str());
  lua_setfield(L, -2, "victimName");
  lua_pushboolean(L, headshot ? 1 : 0);
  lua_setfield(L, -2, "headshot");
  impl_->dispatch("Frag", "OnFrag", 1);
  lua_pop(L, 1);
}

void ScriptRuntime::onRespawn(int id, const std::string& name, bool local) {
  lua_State* L = impl_->L;
  if (!L || !impl_->game) return;
  lua_createtable(L, 0, 3);
  lua_pushinteger(L, id);
  lua_setfield(L, -2, "id");
  lua_pushstring(L, name.c_str());
  lua_setfield(L, -2, "name");
  lua_pushboolean(L, local ? 1 : 0);
  lua_setfield(L, -2, "isLocal");  // "local" is a Luau keyword
  impl_->dispatch("Respawn", "OnRespawn", 1);
  lua_pop(L, 1);
}

void ScriptRuntime::onMatchEnd(const std::string& winner) {
  lua_State* L = impl_->L;
  if (!L || !impl_->game) return;
  lua_createtable(L, 0, 1);
  lua_pushstring(L, winner.c_str());
  lua_setfield(L, -2, "winner");
  impl_->dispatch("MatchEnd", "OnMatchEnd", 1);
  lua_pop(L, 1);
}

void ScriptRuntime::onTick(float dt) {
  lua_State* L = impl_->L;
  if (!L || !impl_->game) return;
  lua_pushnumber(L, dt);
  impl_->dispatch("Tick", "OnTick", 1);
  lua_pop(L, 1);
}

}  // namespace lined
