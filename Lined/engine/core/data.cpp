#include "data.hpp"

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <sstream>
#include <stdexcept>
#include <sys/stat.h>
#include <unistd.h>

#include "../core/log.hpp"

namespace lined {
namespace {

bool fileExists(const std::string& path) {
  struct stat st {};
  return ::stat(path.c_str(), &st) == 0 && (st.st_mode & S_IFREG);
}

// Tokenises one line, keeping "quoted text with spaces" together as a single
// token (labels carry parentheses, which would otherwise need escaping).
std::vector<std::string> tokenize(const std::string& line) {
  std::vector<std::string> out;
  size_t i = 0;
  while (i < line.size()) {
    while (i < line.size() && std::isspace(static_cast<unsigned char>(line[i]))) ++i;
    if (i >= line.size()) break;
    if (line[i] == '#') break;
    if (line[i] == '"') {
      ++i;
      std::string token;
      while (i < line.size() && line[i] != '"') token.push_back(line[i++]);
      if (i < line.size()) ++i;
      out.push_back(token);
      continue;
    }
    std::string token;
    while (i < line.size() && !std::isspace(static_cast<unsigned char>(line[i]))) token.push_back(line[i++]);
    out.push_back(token);
  }
  return out;
}

float asFloat(const std::string& token, int lineNo, const char* what) {
  try {
    return std::stof(token);
  } catch (...) {
    throw std::runtime_error("line " + std::to_string(lineNo) + ": bad " + what + " '" + token + "'");
  }
}

int asInt(const std::string& token, int lineNo, const char* what) {
  try {
    return std::stoi(token);
  } catch (...) {
    throw std::runtime_error("line " + std::to_string(lineNo) + ": bad " + what + " '" + token + "'");
  }
}

void setTunable(Tunables& t, const std::string& name, float v) {
#define LINED_TUNABLE(N, field) if (name == N) { t.field = v; return; }
  LINED_TUNABLE("TICK_HZ", tickHz)
  LINED_TUNABLE("PLAYER_RADIUS", playerRadius)
  LINED_TUNABLE("PLAYER_HEIGHT", playerHeight)
  LINED_TUNABLE("EYE_HEIGHT", eyeHeight)
  LINED_TUNABLE("WALK_SPEED", walkSpeed)
  LINED_TUNABLE("GROUND_ACCEL", groundAccel)
  LINED_TUNABLE("AIR_ACCEL", airAccel)
  LINED_TUNABLE("AIR_WISHSPEED_CAP", airWishspeedCap)
  LINED_TUNABLE("AIR_CONTROL", airControl)
  LINED_TUNABLE("FRICTION", friction)
  LINED_TUNABLE("STOP_SPEED", stopSpeed)
  LINED_TUNABLE("GRAVITY", gravity)
  LINED_TUNABLE("JUMP_SPEED", jumpSpeed)
  LINED_TUNABLE("MAX_HORIZONTAL_SPEED", maxHorizontalSpeed)
  LINED_TUNABLE("DASH_SPEED", dashSpeed)
  LINED_TUNABLE("DASH_DURATION", dashDuration)
  LINED_TUNABLE("DASH_COOLDOWN", dashCooldown)
  LINED_TUNABLE("WALL_JUMP_NORMAL", wallJumpNormal)
  LINED_TUNABLE("WALL_JUMP_UP", wallJumpUp)
  LINED_TUNABLE("WALL_JUMP_GRACE", wallJumpGrace)
  LINED_TUNABLE("BOOST_RANGE", boostRange)
  LINED_TUNABLE("BOOST_IMPULSE", boostImpulse)
  LINED_TUNABLE("BOOST_FORWARD_BIAS", boostForwardBias)
  LINED_TUNABLE("BOOST_AIRCTRL_BONUS", boostAirCtrlBonus)
  LINED_TUNABLE("BOOST_AIRCTRL_TIME", boostAirCtrlTime)
  LINED_TUNABLE("BOOST_COOLDOWN", boostCooldown)
  LINED_TUNABLE("RAIL_COOLDOWN", railCooldown)
  LINED_TUNABLE("RAIL_BEAM_DURATION", railBeamDuration)
  LINED_TUNABLE("RAIL_RANGE", railRange)
  LINED_TUNABLE("PLAYER_HEALTH", playerHealth)
  LINED_TUNABLE("BOT_HEALTH", botHealth)
  LINED_TUNABLE("RAIL_DAMAGE", railDamage)
  LINED_TUNABLE("RAIL_CORE_RADIUS", railCoreRadius)
  LINED_TUNABLE("RAIL_GLOW_RADIUS", railGlowRadius)
  LINED_TUNABLE("RAIL_HELIX_RADIUS", railHelixRadius)
  LINED_TUNABLE("RAIL_HELIX_TURN_LEN", railHelixTurnLen)
  LINED_TUNABLE("MOUSE_SENS", mouseSens)
  LINED_TUNABLE("M_YAW_DEG", mYawDeg)
  LINED_TUNABLE("DEFAULT_SENSITIVITY", defaultSensitivity)
  LINED_TUNABLE("DEFAULT_DPI", defaultDpi)
  LINED_TUNABLE("DEFAULT_FOV", defaultFov)
  LINED_TUNABLE("MIN_FOV", minFov)
  LINED_TUNABLE("MAX_FOV", maxFov)
  LINED_TUNABLE("PITCH_LIMIT", pitchLimit)
  LINED_TUNABLE("FOV_DEG", fovDeg)
  LINED_TUNABLE("NUM_BOTS", numBots)
  LINED_TUNABLE("BOT_RADIUS", botRadius)
  LINED_TUNABLE("BOT_HEIGHT", botHeight)
  LINED_TUNABLE("BOT_EYE_FRAC", botEyeFrac)
  LINED_TUNABLE("BOT_HEADSHOT_THRESHOLD", botHeadshotThreshold)
  LINED_TUNABLE("BOT_RESPAWN_DELAY", botRespawnDelay)
  LINED_TUNABLE("MAX_PLAYERS", maxPlayers)
  LINED_TUNABLE("MATCH_FRAG_LIMIT", matchFragLimit)
  LINED_TUNABLE("DUEL_FRAG_LIMIT", duelFragLimit)
  LINED_TUNABLE("TDM_FRAG_LIMIT", tdmFragLimit)
  LINED_TUNABLE("LOCAL_RESPAWN_INVULN_SEC", localRespawnInvulnSec)
  LINED_TUNABLE("LOCAL_WARMUP_SEC", localWarmupSec)
  LINED_TUNABLE("MULTIKILL_WINDOW_SEC", multikillWindowSec)
  LINED_TUNABLE("SHAKE_FIRE", shakeFire)
  LINED_TUNABLE("SHAKE_KILL", shakeKill)
  LINED_TUNABLE("SHAKE_DEATH", shakeDeath)
#undef LINED_TUNABLE
  if (name == "AIR_JUMPS") {
    t.airJumps = static_cast<int>(v);
  } else {
    LINED_WARN("unknown tunable %s — ignored", name.c_str());
  }
}

void setSkill(BotSkill& s, const std::string& field, float v) {
#define LINED_SKILL(N, member) if (field == N) { s.member = v; return; }
  LINED_SKILL("sightRange", sightRange)
  LINED_SKILL("fov", fov)
  LINED_SKILL("nearSense", nearSense)
  LINED_SKILL("reaction", reaction)
  LINED_SKILL("hearing", hearing)
  LINED_SKILL("memory", memory)
  LINED_SKILL("aimTime", aimTime)
  LINED_SKILL("aimSpeed", aimSpeed)
  LINED_SKILL("trackLag", trackLag)
  LINED_SKILL("lead", lead)
  LINED_SKILL("aimNoise", aimNoise)
  LINED_SKILL("flickErr", flickErr)
  LINED_SKILL("fireTol", fireTol)
  LINED_SKILL("clickDelayMin", clickDelayMin)
  LINED_SKILL("clickDelayMax", clickDelayMax)
  LINED_SKILL("patience", patience)
  LINED_SKILL("fireCooldown", fireCooldown)
  LINED_SKILL("moveSpeed", moveSpeed)
  LINED_SKILL("strafeSpeed", strafeSpeed)
  LINED_SKILL("jukeMin", jukeMin)
  LINED_SKILL("jukeMax", jukeMax)
  LINED_SKILL("tactics", tactics)
#undef LINED_SKILL
  LINED_WARN("unknown bot skill field %s — ignored", field.c_str());
}

std::string searchHint() {
  return "run `npx tsx scripts/export-native-data.ts` from the repo root";
}

}  // namespace

EngineData EngineData::loadFile(const std::string& path) {
  std::ifstream in(path);
  if (!in) throw std::runtime_error("cannot open engine data '" + path + "'");
  LINED_INFO("loading engine data %s", path.c_str());

  EngineData data;
  bool haveTunables = false;
  int lineNo = 0;
  Arena current;
  bool inArena = false;
  int boxesExpected = 0;
  int spawnsExpected = 0;

  const auto finishArena = [&]() {
    if (!inArena) return;
    if (static_cast<int>(current.boxes.size()) != boxesExpected) {
      throw std::runtime_error("arena '" + current.id + "': expected " + std::to_string(boxesExpected) +
                               " boxes, got " + std::to_string(current.boxes.size()));
    }
    if (static_cast<int>(current.spawns.size()) != spawnsExpected) {
      throw std::runtime_error("arena '" + current.id + "': expected " + std::to_string(spawnsExpected) +
                               " spawns, got " + std::to_string(current.spawns.size()));
    }
    if (!current.boxes.empty()) data.byId[current.id] = data.arenas.size();
    data.arenas.push_back(std::move(current));
    current = Arena{};
    inArena = false;
  };

  std::string line;
  while (std::getline(in, line)) {
    ++lineNo;
    const std::vector<std::string> tok = tokenize(line);
    if (tok.empty()) continue;
    const std::string& key = tok[0];
    try {
      if (key == "tunable" && tok.size() == 3) {
        setTunable(data.tun, tok[1], asFloat(tok[2], lineNo, "tunable value"));
        haveTunables = true;
      } else if (key == "color" && tok.size() == 3) {
        const unsigned hex = static_cast<unsigned>(std::stoul(tok[2], nullptr, 16));
        const Color c = colorFromHex(hex);
        if (tok[1] == "RAIL_CORE_COLOR") data.tun.railCoreColor = c;
        else if (tok[1] == "RAIL_HELIX_COLOR") data.tun.railHelixColor = c;
        else if (tok[1] == "TEAM_COLOR") {
          if (data.tun.teamColors[0].g == 0.0f) data.tun.teamColors[0] = c;
          else data.tun.teamColors[1] = c;
        }
      } else if (key == "skill" && tok.size() == 4) {
        BotSkill& skill = data.skills[tok[1]];
        if (skill.name == "medium") skill.name = tok[1];
        setSkill(skill, tok[2], asFloat(tok[3], lineNo, "skill value"));
      } else if (key == "botDifficulty" && tok.size() == 2) {
        data.defaultSkill = tok[1];
      } else if (key == "map" && tok.size() == 2) {
        finishArena();
        current.id = tok[1];
        current.label = tok[1];
        current.name = tok[1];
        inArena = true;
        boxesExpected = 0;
        spawnsExpected = 0;
      } else if (key == "label" && tok.size() == 2) {
        current.label = tok[1];
      } else if (key == "name" && tok.size() == 2) {
        current.name = tok[1];
      } else if (key == "bounds" && tok.size() == 7) {
        current.bounds.min = {asFloat(tok[1], lineNo, "bound"), asFloat(tok[2], lineNo, "bound"),
                              asFloat(tok[3], lineNo, "bound")};
        current.bounds.max = {asFloat(tok[4], lineNo, "bound"), asFloat(tok[5], lineNo, "bound"),
                              asFloat(tok[6], lineNo, "bound")};
      } else if (key == "accent" && tok.size() == 2) {
        current.accent = colorFromHex(static_cast<unsigned>(std::stoul(tok[1], nullptr, 16)));
      } else if (key == "openTop" && tok.size() == 2) {
        current.openTop = tok[1] != "0";
        current.drawCap = !current.openTop;
      } else if (key == "spawn" && tok.size() == 4) {
        const Vec3 p{asFloat(tok[1], lineNo, "spawn"), asFloat(tok[2], lineNo, "spawn"),
                     asFloat(tok[3], lineNo, "spawn")};
        if (!inArena) {
          throw std::runtime_error("spawn outside a map");
        }
        if (current.spawns.empty() && current.boxes.empty()) current.spawn = p;
        current.spawns.push_back(p);
      } else if (key == "boxes" && tok.size() == 2) {
        boxesExpected = asInt(tok[1], lineNo, "box count");
        current.boxes.clear();
        current.boxes.reserve(static_cast<size_t>(std::max(0, boxesExpected)));
      } else if (key == "spawns" && tok.size() == 2) {
        spawnsExpected = asInt(tok[1], lineNo, "spawn count");
        current.spawns.clear();
        current.spawns.reserve(static_cast<size_t>(std::max(0, spawnsExpected)));
      } else if (key == "box" && tok.size() == 8) {
        Box box;
        box.min = {asFloat(tok[1], lineNo, "box"), asFloat(tok[2], lineNo, "box"),
                   asFloat(tok[3], lineNo, "box")};
        box.max = {asFloat(tok[4], lineNo, "box"), asFloat(tok[5], lineNo, "box"),
                   asFloat(tok[6], lineNo, "box")};
        box.tag = tok[7] == "-" ? std::string() : tok[7];
        current.boxes.push_back(std::move(box));
      } else if (key == "end") {
        finishArena();
      } else if (key == "version" || key == "maps") {
        // header metadata: nothing to apply
      } else {
        LINED_WARN("engine data line %d: unknown key '%s'", lineNo, key.c_str());
      }
    } catch (const std::exception& e) {
      throw std::runtime_error("engine data " + path + ": " + e.what());
    }
  }
  finishArena();

  if (!haveTunables) throw std::runtime_error("engine data has no tunables — " + searchHint());
  if (data.arenas.empty()) throw std::runtime_error("engine data has no arenas — " + searchHint());
  if (data.skills.empty()) LINED_WARN("no bot skills exported; using built-in medium tuning");
  LINED_INFO("loaded %zu arenas (%zu boxes), %zu bot skill sets", data.arenas.size(),
             [&] {
               size_t n = 0;
               for (const Arena& a : data.arenas) n += a.boxes.size();
               return n;
             }(),
             data.skills.size());
  return data;
}

EngineData EngineData::load() {
  std::vector<std::string> candidates;
  if (const char* dir = std::getenv("LINED_DATA_DIR")) {
    candidates.push_back(std::string(dir) + "/linengine.txt");
  }
  const std::string rel[] = {"Lined/data/linengine.txt", "data/linengine.txt", "../data/linengine.txt",
                             "../../Lined/data/linengine.txt"};
  candidates.insert(candidates.end(), std::begin(rel), std::end(rel));
  // Next to the executable and one directory above it (build trees).
  char exe[4096] = {};
  if (const ssize_t n = ::readlink("/proc/self/exe", exe, sizeof(exe) - 1); n > 0) {
    const std::string dir(exe, static_cast<size_t>(n));
    const size_t slash = dir.find_last_of('/');
    if (slash != std::string::npos) {
      const std::string base = dir.substr(0, slash);
      candidates.push_back(base + "/data/linengine.txt");
      candidates.push_back(base + "/../data/linengine.txt");
    }
  }
  for (const std::string& path : candidates) {
    if (fileExists(path)) {
      LINED_INFO("engine data found at %s", path.c_str());
      return loadFile(path);
    }
  }
  std::string tried;
  for (const std::string& path : candidates) tried += "\n  " + path;
  throw std::runtime_error("engine data not found (tried:" + tried + ")\n" + searchHint());
}

const Arena& EngineData::arena(const std::string& id) const {
  const auto it = byId.find(id);
  if (it != byId.end()) return arenas[it->second];
  if (!arenas.empty()) return arenas.front();
  throw std::runtime_error("no arenas loaded");
}

}  // namespace lined
