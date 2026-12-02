// `lined_launcher` — the desktop launcher.
//
// A small native window (its own C++/OpenGL design code, no HTML) where you
// pick a mode, arena, bot count, difficulty, sensitivity and FOV, then start
// the game client with those options. The launcher is deliberately thin: it
// owns the options and the process, not the match.
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#include "../engine/core/data.hpp"
#include "../engine/core/log.hpp"
#include "../engine/platform/window.hpp"
#include "../engine/render/renderer.hpp"
#include "../engine/render/ui.hpp"

namespace {

using namespace lined;

std::string directoryOf(const char* path) {
  const std::string s(path ? path : "");
  const size_t slash = s.find_last_of("/\\");
  return slash == std::string::npos ? std::string(".") : s.substr(0, slash);
}

std::string quote(const std::string& s) { return "\"" + s + "\""; }

int launchClient(const char* argv0, const std::string& args) {
  const std::string exe = directoryOf(argv0) + "/lined";
  std::string cmd;
#ifdef _WIN32
  cmd = "start \"\" " + quote(exe + ".exe") + " " + args;
#else
  cmd = quote(exe) + " " + args + " &";
#endif
  LINED_INFO("launching: %s", cmd.c_str());
  return std::system(cmd.c_str());
}

int runLauncher(const char* argv0, const EngineData& data) {
  std::unique_ptr<IWindow> window = createWindow();
  std::string error;
  if (!window->create(WindowDesc{1100, 760, "Lined — launcher", true}, error)) {
    std::fprintf(stderr, "launcher: %s\n", error.c_str());
    return 1;
  }
  Renderer renderer;
  if (!renderer.init(error)) {
    std::fprintf(stderr, "launcher: %s\n", error.c_str());
    return 1;
  }

  int row = 0;
  int modeIndex = 0;
  int mapIndex = 0;
  int bots = 4;
  int difficultyIndex = 1;
  float sensitivity = data.tun.defaultSensitivity;
  float fov = data.tun.defaultFov;
  bool quit = false;

  const char* modes[3] = {"Free-for-all", "Duel (1v1)", "Team Deathmatch"};
  const char* modeArgs[3] = {"ffa", "duel", "tdm"};
  const char* difficulties[3] = {"Easy", "Medium", "Hard"};
  const char* difficultyArgs[3] = {"easy", "medium", "hard"};
  const char* rows[8] = {"LAUNCH GAME", "MODE", "ARENA", "BOTS", "DIFFICULTY", "SENSITIVITY", "FIELD OF VIEW", "QUIT"};

  Ui ui;
  while (!quit) {
    WindowInput& input = window->input();
    window->poll();
    if (input.shouldClose) break;
    const int width = input.width > 0 ? input.width : 1100;
    const int height = input.height > 0 ? input.height : 760;
    const int count = 8;
    if (input.pressed(key::Down)) row = (row + 1) % count;
    if (input.pressed(key::Up)) row = (row + count - 1) % count;
    const int dir = (input.pressed(key::Right) ? 1 : 0) - (input.pressed(key::Left) ? 1 : 0);
    if (dir != 0) {
      switch (row) {
        case 1: modeIndex = (modeIndex + dir + 3) % 3; break;
        case 2: mapIndex = data.arenas.empty() ? 0 : (mapIndex + dir + static_cast<int>(data.arenas.size())) % static_cast<int>(data.arenas.size()); break;
        case 3: bots = std::max(1, std::min(data.tun.maxPlayers - 1, bots + dir)); break;
        case 4: difficultyIndex = (difficultyIndex + dir + 3) % 3; break;
        case 5: sensitivity = clampf(sensitivity + 0.1f * static_cast<float>(dir), 0.1f, 10.0f); break;
        case 6: fov = clampf(fov + 2.0f * static_cast<float>(dir), data.tun.minFov, data.tun.maxFov); break;
        default: break;
      }
    }
    if (input.pressed(key::Enter) || input.pressed(key::Space)) {
      if (row == 0) {
        const std::string mapId = data.arenas.empty() ? "causeway" : data.arenas[static_cast<size_t>(mapIndex) % data.arenas.size()].id;
        char args[512];
        std::snprintf(args, sizeof(args), "--play --map %s --mode %s --bots %d --difficulty %s --sensitivity %.2f --fov %.0f",
                      mapId.c_str(), modeArgs[modeIndex], bots, difficultyArgs[difficultyIndex],
                      static_cast<double>(sensitivity), static_cast<double>(fov));
        const int code = launchClient(argv0, args);
        if (code != 0) {
          LINED_WARN("launcher could not start the client (exit %d)", code);
        } else {
          quit = true;
        }
      } else if (row == 7) {
        quit = true;
      }
    }
    if (input.pressed(key::Esc)) quit = true;

    // A dim arena backdrop behind the launcher panel.
    Camera camera;
    const auto clock = static_cast<float>(input.width) * 0.0f;
    (void)clock;
    camera.pos = Vec3{0.0f, 22.0f, 52.0f};
    camera.yaw = 0.0f;
    camera.pitch = -0.28f;
    camera.update(width, height);
    Sky sky;
    sky.top = Color(0.02f, 0.04f, 0.07f);
    sky.horizon = Color(0.06f, 0.12f, 0.19f);
    renderer.beginFrame(camera, width, height, sky);
    if (!data.arenas.empty()) {
      const Arena& arena = data.arenas[static_cast<size_t>(mapIndex) % data.arenas.size()];
      for (const Box& box : arena.boxes) {
        renderer.box(box, colorFromHex(0x22303c), arena.accent * 0.8f, true, false);
      }
      renderer.grid(arena, arena.accent * 0.3f, 8.0f);
    }
    renderer.submitWorld();

    ui.begin(width, height);
    ui.rect(0.0f, 0.0f, static_cast<float>(width), static_cast<float>(height), Color(0.01f, 0.02f, 0.04f, 0.55f));
    const float cx = static_cast<float>(width) * 0.5f;
    ui.textShadowedCentered(cx, 70.0f, "LINED", Color(0.55f, 0.95f, 1.0f), 4.4f);
    ui.textCentered(cx, 150.0f, "NATIVE LAUNCHER · ENGINE + GAME IN ONE EXECUTABLE", Color(0.6f, 0.76f, 0.88f, 0.9f), 1.0f);

    const std::string arenaLabel = data.arenas.empty() ? "Causeway"
                                                       : data.arenas[static_cast<size_t>(mapIndex) % data.arenas.size()].label;
    char values[8][200] = {};
    std::snprintf(values[0], sizeof(values[0]), "%s", rows[0]);
    std::snprintf(values[1], sizeof(values[1]), "%s   < %s >", rows[1], modes[modeIndex]);
    std::snprintf(values[2], sizeof(values[2]), "%s   < %s >", rows[2], arenaLabel.c_str());
    std::snprintf(values[3], sizeof(values[3]), "%s   < %d >", rows[3], bots);
    std::snprintf(values[4], sizeof(values[4]), "%s   < %s >", rows[4], difficulties[difficultyIndex]);
    std::snprintf(values[5], sizeof(values[5]), "%s   < %.2f >", rows[5], static_cast<double>(sensitivity));
    std::snprintf(values[6], sizeof(values[6]), "%s   < %.0f >", rows[6], static_cast<double>(fov));
    std::snprintf(values[7], sizeof(values[7]), "%s", rows[7]);

    float y = 220.0f;
    for (int i = 0; i < count; ++i) {
      const bool selected = i == row;
      if (selected) {
        ui.rect(cx - 260.0f, y - 6.0f, 520.0f, 30.0f, Color(0.2f, 0.6f, 0.8f, 0.22f));
        ui.rect(cx - 260.0f, y - 6.0f, 3.0f, 30.0f, Color(0.55f, 0.95f, 1.0f, 0.95f));
      }
      ui.textCentered(cx, y, values[i],
                      selected ? Color(0.75f, 0.99f, 1.0f, 1.0f) : Color(0.72f, 0.82f, 0.9f, 0.85f), 1.1f);
      y += 40.0f;
    }
    ui.textCentered(cx, static_cast<float>(height) - 64.0f,
                    "UP/DOWN — SELECT     LEFT/RIGHT — CHANGE     ENTER — LAUNCH     ESC — QUIT",
                    Color(0.55f, 0.7f, 0.8f, 0.8f), 0.9f);
    ui.textCentered(cx, static_cast<float>(height) - 34.0f, renderer.backend(), Color(0.4f, 0.52f, 0.62f, 0.8f), 0.8f);
    renderer.submitUi(ui);

    window->swap();
    input.newFrame();
  }

  renderer.shutdown();
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  lined::log::init();
  lined::EngineData data;
  try {
    data = lined::EngineData::load();
  } catch (const std::exception& e) {
    std::fprintf(stderr, "launcher: %s\n", e.what());
    return 1;
  }
  if (std::strcmp(argc > 1 ? argv[1] : "", "--headless") == 0) {
    std::printf("launcher: %zu arenas loaded\n", data.arenas.size());
    return 0;
  }
  return runLauncher(argv[0], data);
}
