#include "client.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <memory>
#include <string>
#include <vector>

#include "../../game/game.hpp"
#include "../core/data.hpp"
#include "../core/log.hpp"
#include "../script/script_runtime.hpp"
#include "../platform/window.hpp"
#include "../render/renderer.hpp"
#include "../render/ui.hpp"

namespace lined {
namespace {

double nowSeconds() {
  using clock = std::chrono::steady_clock;
  static const clock::time_point start = clock::now();
  return std::chrono::duration<double>(clock::now() - start).count();
}

Color tagColor(const std::string& tag, const Color& accent) {
  if (tag == "floor") return colorFromHex(0x1b2530);
  if (tag == "perimeter") return colorFromHex(0x22303c);
  if (tag == "crate") return colorFromHex(0x3a3020);
  if (tag == "pylon") return colorFromHex(0x2b3c4c);
  if (tag == "keep" || tag == "gate" || tag == "hull") return colorFromHex(0x26323d);
  if (tag == "crown") return colorFromHex(0x3a5468);
  if (tag == "dais" || tag == "spire") return colorFromHex(0x2f4356);
  if (tag == "steps" || tag == "causeway" || tag == "spoke") return colorFromHex(0x2e4050);
  if (tag.empty()) return colorFromHex(0x2b3f4f);
  (void)accent;
  return colorFromHex(0x2b3f4f);
}

Color tagTrim(const std::string& tag, const Color& accent) {
  if (tag == "crate") return colorFromHex(0xffb45c);
  if (tag == "perimeter") return accent * 0.85f;
  if (tag == "crown") return Color(1.0f, 0.92f, 0.6f);
  if (tag == "floor") return accent * 0.35f;
  return accent;
}

enum class Screen { Menu, Match, Paused, Results, Scripts };

std::string fileName(const std::string& path) {
  const std::filesystem::path p(path);
  return p.filename().string();
}

struct Settings {
  float sensitivity = 2.5f;
  float fov = 90.0f;
};

struct MenuRow {
  const char* label;
};

constexpr float kStepDt = 1.0f / 64.0f;

struct App {
  EngineData data;
  Settings settings;
  std::unique_ptr<IWindow> window;
  Renderer renderer;
  Ui ui;

  Screen screen = Screen::Menu;
  int menuRow = 0;
  int modeIndex = 0;
  int mapIndex = 0;
  int bots = 4;
  int difficultyIndex = 1;
  bool quit = false;
  bool consoleOpen = false;
  bool scoreboard = false;

  std::unique_ptr<LinedGame> game;

  // ── Embedded scripting ────────────────────────────────────────────────
  // One runtime for the process. It is attached to whichever match is open, and
  // the SCRIPTS screen (or `lined --script`) loads a file into it.
  std::unique_ptr<ScriptRuntime> runtime;
  std::string scriptDir;
  std::vector<std::string> scriptFiles;
  int scriptRow = 0;

  float accumulator = 0.0f;
  double clock = 0.0;
  float fps = 0.0f;
  float fpsSmoothed = 0.0f;
  float shake = 0.0f;
  float hitMarker = 0.0f;
  bool hitMarkerHeadshot = false;
  float killConfirm = 0.0f;
  std::string killVictim;
  int lastFrags = 0;
  bool wasDead = false;
  float deathFlash = 0.0f;

  const Mode kModes[3] = {Mode::Ffa, Mode::Duel, Mode::Tdm};
  const char* kDifficultyNames[3] = {"Easy", "Medium", "Hard"};

  // Settings row count in the pause screen (sensitivity, FOV, resume, quit).
  int pauseRow = 0;

  void openMatch() {
    const Mode mode = kModes[std::max(0, std::min(2, modeIndex))];
    const std::string mapId = data.arenas.empty() ? "causeway" : data.arenas[static_cast<size_t>(mapIndex % data.arenas.size())].id;
    const std::string difficulty = kDifficultyNames[std::max(0, std::min(2, difficultyIndex))];
    std::string difficultyLower = difficulty;
    std::transform(difficultyLower.begin(), difficultyLower.end(), difficultyLower.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    game = std::make_unique<LinedGame>(data, mapId, mode, bots, difficultyLower);
    // The script survives leaving and re-entering matches; it just follows the
    // live game object.
    if (runtime) {
      runtime->attach(*game);
      game->setHooks(runtime.get());
    }
    accumulator = 0.0f;
    lastFrags = 0;
    wasDead = false;
    shake = 0.0f;
    hitMarker = 0.0f;
    killConfirm = 0.0f;
    game->player().yaw = -kPi * 0.25f;
    screen = Screen::Match;
    if (window) window->captureMouse(true);
  }

  void leaveToMenu() {
    if (runtime) runtime->detach();
    game.reset();
    screen = Screen::Menu;
    if (window) window->captureMouse(false);
  }

  // ── Scripts screen ─────────────────────────────────────────────────────
  void openScripts() {
    scriptDir = ScriptRuntime::defaultScriptDir();
    scriptFiles = ScriptRuntime::listScripts(scriptDir);
    scriptRow = 0;
    screen = Screen::Scripts;
    if (window) window->captureMouse(false);
  }

  void loadScript(std::string path) {
    if (!runtime) runtime = std::make_unique<ScriptRuntime>(game.get());
    if (game) {
      runtime->attach(*game);
      game->setHooks(runtime.get());
    }
    std::string error;
    if (!runtime->load(path, error)) {
      // load() already logged the file/line; keep the screen usable.
      LINED_WARN("scripts: %s did not load", fileName(path).c_str());
    }
  }

  std::string loadedScript() const {
    return runtime && runtime->loaded() ? fileName(runtime->path()) : std::string();
  }

  void updateScripts(const WindowInput& in) {
    const int count = static_cast<int>(scriptFiles.size());
    if (count > 0) {
      if (in.pressed(key::Down)) scriptRow = (scriptRow + 1) % count;
      if (in.pressed(key::Up)) scriptRow = (scriptRow + count - 1) % count;
      if (in.pressed(key::Enter)) loadScript(scriptFiles[static_cast<size_t>(scriptRow)]);
    }
    if (in.pressed(key::R) && runtime && runtime->loaded()) loadScript(runtime->path());
    if (in.pressed(key::X) && runtime) {
      runtime->unload();
      if (game) game->setHooks(nullptr);
    }
    if (in.pressed(key::F3)) consoleOpen = !consoleOpen;
    if (in.pressed(key::Esc)) screen = Screen::Menu;
  }

  bool mappedDown(const WindowInput& in, int keyCode) const { return in.down(keyCode); }

  void updateMenu(const WindowInput& in) {
    const int rows = 9;
    if (in.pressed(key::Down)) menuRow = (menuRow + 1) % rows;
    if (in.pressed(key::Up)) menuRow = (menuRow + rows - 1) % rows;
    const int dir = (in.pressed(key::Right) ? 1 : 0) - (in.pressed(key::Left) ? 1 : 0);
    const int arenaCount = static_cast<int>(data.arenas.size());
    if (dir != 0) {
      switch (menuRow) {
        case 1: modeIndex = (modeIndex + dir + 3) % 3; break;
        case 2: mapIndex = arenaCount > 0 ? (mapIndex + dir + arenaCount) % arenaCount : 0; break;
        case 3: bots = std::max(1, std::min(data.tun.maxPlayers - 1, bots + dir)); break;
        case 4: difficultyIndex = (difficultyIndex + dir + 3) % 3; break;
        case 5: settings.sensitivity = clampf(settings.sensitivity + 0.1f * static_cast<float>(dir), 0.1f, 10.0f); break;
        case 6:
          settings.fov = clampf(settings.fov + 2.0f * static_cast<float>(dir), data.tun.minFov, data.tun.maxFov);
          break;
        default: break;
      }
    }
    if (in.pressed(key::Enter) || in.pressed(key::Space)) {
      if (menuRow == 0) openMatch();
      else if (menuRow == 7) openScripts();
      else if (menuRow == 8) quit = true;
    }
    if (in.pressed(key::Q) && (in.down(key::LeftControl) || in.down(key::LeftAlt))) quit = true;
  }

  void updatePaused(const WindowInput& in) {
    const int rows = 4;
    if (in.pressed(key::Down)) pauseRow = (pauseRow + 1) % rows;
    if (in.pressed(key::Up)) pauseRow = (pauseRow + rows - 1) % rows;
    const int dir = (in.pressed(key::Right) ? 1 : 0) - (in.pressed(key::Left) ? 1 : 0);
    if (dir != 0) {
      if (pauseRow == 0) settings.sensitivity = clampf(settings.sensitivity + 0.1f * static_cast<float>(dir), 0.1f, 10.0f);
      if (pauseRow == 1) settings.fov = clampf(settings.fov + 2.0f * static_cast<float>(dir), data.tun.minFov, data.tun.maxFov);
    }
    if (in.pressed(key::Esc)) {
      screen = Screen::Match;
      if (window) window->captureMouse(true);
    }
    if (in.pressed(key::Enter)) {
      if (pauseRow == 2) {
        screen = Screen::Match;
        if (window) window->captureMouse(true);
      } else if (pauseRow == 3) {
        leaveToMenu();
      }
    }
  }

  void updateResults(const WindowInput& in) {
    if (in.pressed(key::Enter) || in.pressed(key::R) || in.pressed(key::Space)) {
      if (game) game->restart();
      accumulator = 0.0f;
      lastFrags = 0;
      wasDead = false;
      screen = Screen::Match;
      if (window) window->captureMouse(true);
      return;
    }
    if (in.pressed(key::Esc)) leaveToMenu();
  }

  void applyLook(const WindowInput& in, const Tunables& tun) {
    if (!game || !in.mouseCaptured) return;
    game->look(in.mouseDX * tun.mouseSens, in.mouseDY * tun.mouseSens, 1.0f, tun);
  }

  void updateMatch(const WindowInput& in, float dt) {
    if (!game) return;
    const Tunables& tun = data.tun;

    if (in.pressed(key::Esc)) {
      screen = Screen::Paused;
      pauseRow = 0;
      if (window) window->captureMouse(false);
      return;
    }
    if (in.pressed(key::Tab) || in.pressed(key::M)) scoreboard = true;
    if (!in.down(key::Tab) && !in.down(key::M)) scoreboard = false;
    if (in.pressed(key::F3)) consoleOpen = !consoleOpen;

    applyLook(in, tun);

    InputState input;
    input.forward = in.down(key::W);
    input.back = in.down(key::S);
    input.left = in.down(key::A);
    input.right = in.down(key::D);
    input.jumpPressed = in.pressed(key::Space);
    input.dashPressed = in.pressed(key::LeftShift);
    input.boostPressed = in.pressed(key::LeftAlt) || in.mousePressed[2];
    input.firePressed = in.mousePressed[0];

    accumulator += dt;
    int steps = 0;
    while (accumulator >= kStepDt && steps < 8) {
      // The trigger is held: a shot resolves as soon as the rail recharges.
      input.firePressed = input.firePressed || in.mouseDown[0];
      game->step(input, kStepDt);
      accumulator -= kStepDt;
      ++steps;
      input.firePressed = false;
      input.jumpPressed = false;
      input.dashPressed = false;
      input.boostPressed = false;
    }

    const HudSnapshot hud = game->hud();
    if (hud.frags > lastFrags) {
      shake = std::max(shake, tun.shakeKill);
      killConfirm = 1.6f;
      hitMarker = 0.4f;
      hitMarkerHeadshot = false;
      const KillfeedLine* last = nullptr;
      for (const KillfeedLine& line : hud.killfeed) {
        if (line.killerLocal) last = &line;
      }
      if (last) {
        killVictim = last->victim;
        hitMarkerHeadshot = last->headshot;
      }
    }
    lastFrags = hud.frags;
    if (hud.dead && !wasDead) {
      shake = std::max(shake, tun.shakeDeath);
      deathFlash = 1.0f;
    }
    wasDead = hud.dead;
    if (hud.over) screen = Screen::Results;

    // A fresh local beam means a shot just left the barrel.
    if (game->beams().size() > 0 && hud.railCooldown > 0.0f) {
      shake = std::max(shake, tun.shakeFire * 0.7f);
    }
    shake = std::max(0.0f, shake - dt * 0.9f);
    hitMarker = std::max(0.0f, hitMarker - dt);
    killConfirm = std::max(0.0f, killConfirm - dt);
    deathFlash = std::max(0.0f, deathFlash - dt * 1.6f);
  }

  // ── World rendering ────────────────────────────────────────────────────
  void buildWorld(const Camera& camera) {
    (void)camera;
    if (!game) return;
    const Tunables& tun = data.tun;
    const Arena& arena = game->arena();
    const Color accent = arena.accent;

    for (const Box& box : arena.boxes) {
      const bool cap = box.tag == "cap";
      const bool drawCap = !(arena.openTop && cap);
      renderer.box(box, tagColor(box.tag, accent), tagTrim(box.tag, accent), drawCap, !cap);
    }
    renderer.grid(arena, accent * 0.45f, 4.0f);

    bool tdm = game->mode() == Mode::Tdm;
    for (const Bot& bot : game->bots()) {
      if (!bot.alive) continue;
      const bool friendly = tdm && bot.team == 0;
      const Color team = friendly ? Color(0.26f, 0.82f, 0.48f) : (tdm ? tun.teamColors[1] : Color(1.0f, 0.42f, 0.38f));
      renderer.shadow(bot.pos, tun.botRadius);
      renderer.figure(bot.pos, tun.botRadius, tun.botHeight, team, Color(0.85f, 0.97f, 1.0f));
      if (bot.invulnTimer > 0.0f) {
        renderer.impact(bot.pos + Vec3{0.0f, tun.botHeight + 0.2f, 0.0f}, {0, 1, 0}, Color(0.4f, 0.9f, 1.0f),
                        0.35f, 0.6f);
      }
    }

    for (const RailBeam& beam : game->beams()) {
      const float life = beam.total > 0.0f ? clampf(beam.remaining / beam.total, 0.0f, 1.0f) : 0.0f;
      if (life <= 0.0f) continue;
      const float fade = std::pow(life, 0.6f);
      renderer.beam(beam.from, beam.to, tun.railHelixColor * 0.4f + Color(0.9f, 0.98f, 1.0f) * 0.6f,
                    beam.headshot ? Color(1.0f, 0.85f, 0.35f) : tun.railHelixColor, tun.railCoreRadius,
                    tun.railGlowRadius, fade);
      const float len = length(beam.to - beam.from);
      if (len > 1.2f) {
        renderer.helix(beam.from, beam.to, tun.railHelixRadius, tun.railHelixTurnLen,
                       beam.headshot ? Color(1.0f, 0.8f, 0.3f) : tun.railHelixColor, fade);
      }
      renderer.impact(beam.to, normalize(beam.from - beam.to), Color(0.75f, 0.95f, 1.0f),
                       0.25f + 0.35f * (1.0f - life), fade);
    }
  }

  // ── HUD ───────────────────────────────────────────────────────────────
  void drawCrosshair(const HudSnapshot& hud) {
    const float cx = static_cast<float>(ui.width()) * 0.5f;
    const float cy = static_cast<float>(ui.height()) * 0.5f;
    const Color ready = hud.dead ? Color(0.5f, 0.55f, 0.6f, 0.55f) : Color(0.88f, 0.97f, 1.0f, 0.92f);
    const float gap = hud.dead ? 13.0f : 6.0f + (1.0f - hud.railCharge) * 7.0f;
    const float len = 9.0f;
    const float t = 2.0f;
    ui.rect(cx - gap - len, cy - t * 0.5f, len, t, ready);
    ui.rect(cx + gap, cy - t * 0.5f, len, t, ready);
    ui.rect(cx - t * 0.5f, cy - gap - len, t, len, ready);
    ui.rect(cx - t * 0.5f, cy + gap, t, len, ready);
    if (hud.railCharge >= 1.0f && !hud.dead) {
      ui.rect(cx - 1.0f, cy - 1.0f, 2.0f, 2.0f, Color(0.6f, 0.95f, 1.0f, 1.0f));
    }
    if (hitMarker > 0.0f) {
      const float a = std::min(1.0f, hitMarker * 3.0f);
      const Color c = hitMarkerHeadshot ? Color(1.0f, 0.8f, 0.3f, a) : Color(1.0f, 1.0f, 1.0f, a);
      const float off = 12.0f + 6.0f * (1.0f - a);
      const float tl = 10.0f;
      ui.line(cx - off - tl, cy - off - tl, cx - off, cy - off, 2.4f, c);
      ui.line(cx + off, cy - off, cx + off + tl, cy - off - tl, 2.4f, c);
      ui.line(cx - off - tl, cy + off + tl, cx - off, cy + off, 2.4f, c);
      ui.line(cx + off, cy + off, cx + off + tl, cy + off + tl, 2.4f, c);
    }
  }

  void drawHud(const HudSnapshot& hud) {
    const int w = ui.width();
    const int h = ui.height();
    const Color accent = game ? game->arena().accent : Color(0.36f, 0.88f, 1.0f);
    const Color text(0.88f, 0.94f, 1.0f, 0.92f);
    const Color muted(0.62f, 0.72f, 0.82f, 0.85f);

    // Top left: engine + map identity.
    char line[256];
    ui.textShadowed(18.0f, 14.0f, "LINED", accent, 2.0f);
    std::snprintf(line, sizeof(line), "%s  ·  %s", hud.modeLabel.c_str(), hud.mapName.c_str());
    ui.text(18.0f, 52.0f, line, muted, 1.0f);
    std::snprintf(line, sizeof(line), "%3.0f FPS  ·  %s", static_cast<double>(fpsSmoothed), renderer.backend());
    ui.text(18.0f, 72.0f, line, muted * 0.85f, 0.85f);

    // Top centre: frag count.
    std::snprintf(line, sizeof(line), "%d", hud.frags);
    ui.textShadowedCentered(static_cast<float>(w) * 0.5f, 14.0f, line, text, 3.0f);
    std::snprintf(line, sizeof(line), "OF %d", hud.fragLimit);
    ui.textCentered(static_cast<float>(w) * 0.5f, 62.0f, line, muted, 0.9f);
    if (hud.localTeam >= 0) {
      char teams[64];
      std::snprintf(teams, sizeof(teams), "RED %d   BLUE %d", hud.teamFrags[0], hud.teamFrags[1]);
      ui.textCentered(static_cast<float>(w) * 0.5f, 82.0f, teams, muted, 0.9f);
    }

    // Top right: killfeed.
    float feedY = 16.0f;
    for (auto it = hud.killfeed.rbegin(); it != hud.killfeed.rend(); ++it) {
      const float a = std::min(1.0f, it->remaining / 0.6f);
      const std::string textLine = it->killer + "  >  " + it->victim + (it->headshot ? "  *" : "");
      const float tw = ui.textWidth(textLine, 1.0f);
      const Color c = it->killerLocal ? accent.withAlpha(a) : Color(0.9f, 0.96f, 1.0f, a);
      ui.textShadowed(static_cast<float>(w) - 18.0f - tw, feedY, textLine, c, 1.0f);
      feedY += 22.0f;
    }

    // Bottom right: rail + dash + boost.
    const float barW = 220.0f;
    const float barH = 10.0f;
    const float bx = static_cast<float>(w) - 18.0f - barW;
    const float by = static_cast<float>(h) - 96.0f;
    ui.text(bx, by - 22.0f, "RAIL", muted, 0.85f);
    ui.bar(bx, by, barW, barH, hud.railCharge, Color(1.0f, 1.0f, 1.0f, 0.14f),
           hud.railCharge >= 1.0f ? Color(0.45f, 0.95f, 1.0f, 0.95f) : Color(0.35f, 0.6f, 0.75f, 0.8f));
    ui.text(bx, by + 18.0f, "DASH", muted, 0.85f);
    const float dashCharge = hud.dashCooldownTotal > 0.0f ? 1.0f - hud.dashCooldown / hud.dashCooldownTotal : 1.0f;
    ui.bar(bx, by + 40.0f, barW, barH, dashCharge, Color(1.0f, 1.0f, 1.0f, 0.14f),
           dashCharge >= 1.0f ? Color(0.9f, 0.95f, 1.0f, 0.95f) : Color(0.5f, 0.6f, 0.7f, 0.8f));
    std::snprintf(line, sizeof(line), "AIR %d", hud.airJumpsLeft);
    ui.text(bx, by + 60.0f, line, muted, 0.85f);
    if (hud.boostReady) {
      ui.rect(bx + 70.0f, by + 58.0f, 74.0f, 20.0f, accent.withAlpha(0.85f));
      ui.text(bx + 80.0f, by + 60.0f, "BOOST", Color(0.02f, 0.05f, 0.08f, 1.0f), 0.85f);
    }
    std::snprintf(line, sizeof(line), "%.1f m/s", static_cast<double>(hud.speed));
    ui.text(bx, by + 84.0f, line, muted, 0.9f);

    // Bottom left: minimap of the arena, built from the same boxes.
    drawCrosshair(hud);
    drawMinimap(hud);

    // Script chip: which .luau is driving this match.
    if (runtime && runtime->loaded()) {
      std::snprintf(line, sizeof(line), "SCRIPT  %s%s", fileName(runtime->path()).c_str(),
                    runtime->errors() > 0 ? "  (error)" : "");
      ui.text(18.0f, static_cast<float>(h) - 58.0f, line,
              runtime->errors() > 0 ? Color(1.0f, 0.6f, 0.5f, 0.95f) : accent.withAlpha(0.95f), 0.85f);
    }

    // Accuracy, bottom centre-left.
    if (hud.shots > 0) {
      std::snprintf(line, sizeof(line), "ACC %2.0f%%  %d/%d  HS %d", static_cast<double>(hud.accuracy * 100.0f),
                    hud.hits, hud.shots, hud.headshots);
      ui.text(18.0f, static_cast<float>(h) - 36.0f, line, muted, 0.9f);
    }

    // Centre overlays.
    if (hud.warmup) {
      const int n = static_cast<int>(std::ceil(hud.countdown));
      std::snprintf(line, sizeof(line), "%d", std::max(1, n));
      ui.textShadowedCentered(static_cast<float>(w) * 0.5f, static_cast<float>(h) * 0.42f, line, accent, 6.0f);
      ui.textCentered(static_cast<float>(w) * 0.5f, static_cast<float>(h) * 0.42f + 100.0f, "GET READY", muted, 1.2f);
    }
    if (hud.dead && game) {
      const KillcamState& cam = game->killcam();
      ui.textShadowedCentered(static_cast<float>(w) * 0.5f, static_cast<float>(h) * 0.30f, "GIBBED BY " + cam.killer,
                              Color(1.0f, 0.5f, 0.45f), 2.0f);
      std::snprintf(line, sizeof(line), "RESPAWNING IN %.1f", static_cast<double>(hud.respawnIn));
      ui.textCentered(static_cast<float>(w) * 0.5f, static_cast<float>(h) * 0.30f + 40.0f, line, muted, 1.0f);
      (void)deathFlash;
    }
    if (killConfirm > 0.0f) {
      const float a = std::min(1.0f, killConfirm * 1.4f);
      ui.textShadowedCentered(static_cast<float>(w) * 0.5f, static_cast<float>(h) * 0.58f,
                              "GIBBED " + killVictim, accent.withAlpha(a), 1.6f);
    }

    if (scoreboard) drawScoreboard(hud);
    if (consoleOpen) drawConsole();
  }

  void drawMinimap(const HudSnapshot& hud) {
    (void)hud;
    if (!game) return;
    const Arena& arena = game->arena();
    const float size = 190.0f;
    const float x0 = 18.0f;
    const float y0 = static_cast<float>(ui.height()) - size - 18.0f;
    ui.rect(x0 - 6.0f, y0 - 6.0f, size + 12.0f, size + 12.0f, Color(0.02f, 0.04f, 0.07f, 0.72f));
    ui.frame(x0 - 6.0f, y0 - 6.0f, size + 12.0f, size + 12.0f, 1.0f, Color(0.4f, 0.85f, 1.0f, 0.35f));
    const float spanX = std::max(1.0f, arena.bounds.max.x - arena.bounds.min.x);
    const float spanZ = std::max(1.0f, arena.bounds.max.z - arena.bounds.min.z);
    const float scale = std::min(size / spanX, size / spanZ);
    const float offX = x0 + (size - spanX * scale) * 0.5f;
    const float offY = y0 + (size - spanZ * scale) * 0.5f;
    const auto project2d = [&](float px, float pz) {
      return Vec2{offX + (px - arena.bounds.min.x) * scale, offY + (pz - arena.bounds.min.z) * scale};
    };
    for (const Box& box : arena.boxes) {
      if (box.tag == "cap") continue;
      const Vec2 a = project2d(box.min.x, box.min.z);
      const Vec2 b = project2d(box.max.x, box.max.z);
      const float height = box.max.y - box.min.y;
      const Color c = height > 6.0f ? Color(0.42f, 0.72f, 0.9f, 0.55f) : Color(0.3f, 0.5f, 0.62f, 0.4f);
      ui.rect(a.x, a.y, std::max(1.0f, b.x - a.x), std::max(1.0f, b.y - a.y), c);
    }
    for (const Bot& bot : game->bots()) {
      if (!bot.alive) continue;
      const Vec2 p = project2d(bot.pos.x, bot.pos.z);
      ui.rect(p.x - 2.5f, p.y - 2.5f, 5.0f, 5.0f, Color(1.0f, 0.45f, 0.4f, 1.0f));
    }
    const Vec2 me = project2d(game->player().pos.x, game->player().pos.z);
    ui.rect(me.x - 3.0f, me.y - 3.0f, 6.0f, 6.0f, Color(0.55f, 0.95f, 1.0f, 1.0f));
    const Vec3 forward = { -std::sin(game->player().yaw), 0.0f, -std::cos(game->player().yaw) };
    ui.line(me.x, me.y, me.x + forward.x * 26.0f, me.y + forward.z * 26.0f, 1.5f,
            Color(0.7f, 0.97f, 1.0f, 0.9f));
  }

  void drawScoreboard(const HudSnapshot& hud) {
    const int w = ui.width();
    std::vector<ScoreRow> rows = hud.scores;
    std::sort(rows.begin(), rows.end(), [](const ScoreRow& a, const ScoreRow& b) { return a.frags > b.frags; });
    const float panelW = 560.0f;
    const float rowH = 26.0f;
    const float panelH = 78.0f + rowH * static_cast<float>(rows.size());
    const float x = (static_cast<float>(w) - panelW) * 0.5f;
    const float y = 120.0f;
    ui.rect(x, y, panelW, panelH, Color(0.02f, 0.05f, 0.08f, 0.88f));
    ui.frame(x, y, panelW, panelH, 1.0f, Color(0.4f, 0.85f, 1.0f, 0.5f));
    char line[160];
    std::snprintf(line, sizeof(line), "%s  ·  %s  ·  FIRST TO %d", hud.modeLabel.c_str(), hud.mapName.c_str(),
                  hud.fragLimit);
    ui.text(x + 18.0f, y + 16.0f, line, Color(0.7f, 0.9f, 1.0f, 0.9f), 0.9f);
    ui.text(x + 18.0f, y + 42.0f, "PLAYER", Color(0.55f, 0.68f, 0.78f, 0.9f), 0.8f);
    ui.text(x + 300.0f, y + 42.0f, "FRAGS", Color(0.55f, 0.68f, 0.78f, 0.9f), 0.8f);
    ui.text(x + 400.0f, y + 42.0f, "DEATHS", Color(0.55f, 0.68f, 0.78f, 0.9f), 0.8f);
    ui.text(x + 480.0f, y + 42.0f, "STREAK", Color(0.55f, 0.68f, 0.78f, 0.9f), 0.8f);
    float ry = y + 62.0f;
    for (const ScoreRow& row : rows) {
      const Color tint = row.local ? Color(0.65f, 0.97f, 1.0f, 1.0f) : Color(0.86f, 0.93f, 1.0f, 0.85f);
      if (row.local) ui.rect(x + 8.0f, ry - 4.0f, panelW - 16.0f, rowH, Color(0.2f, 0.6f, 0.8f, 0.18f));
      ui.text(x + 18.0f, ry, row.name, tint, 0.95f);
      std::snprintf(line, sizeof(line), "%d", row.frags);
      ui.text(x + 316.0f, ry, line, tint, 0.95f);
      std::snprintf(line, sizeof(line), "%d", row.deaths);
      ui.text(x + 416.0f, ry, line, tint, 0.95f);
      std::snprintf(line, sizeof(line), "%d", row.bestStreak);
      ui.text(x + 500.0f, ry, line, tint, 0.95f);
      ry += rowH;
    }
  }

  void drawResults(const HudSnapshot& hud) {
    const int w = ui.width();
    const int h = ui.height();
    ui.rect(0.0f, 0.0f, static_cast<float>(w), static_cast<float>(h), Color(0.01f, 0.03f, 0.06f, 0.72f));
    const bool won = hud.winner == "You";
    ui.textShadowedCentered(static_cast<float>(w) * 0.5f, 90.0f, won ? "VICTORY" : "DEFEAT",
                            won ? Color(0.55f, 0.95f, 1.0f) : Color(1.0f, 0.5f, 0.45f), 3.4f);
    char line[160];
    std::snprintf(line, sizeof(line), "%s WINS  ·  %s", hud.winner.c_str(), hud.modeLabel.c_str());
    ui.textCentered(static_cast<float>(w) * 0.5f, 170.0f, line, Color(0.75f, 0.85f, 0.95f, 0.9f), 1.1f);
    std::snprintf(line, sizeof(line), "ACCURACY %.0f%%   ·   %d HITS   ·   %d HEADSHOTS",
                  static_cast<double>(hud.accuracy * 100.0f), hud.hits, hud.headshots);
    ui.textCentered(static_cast<float>(w) * 0.5f, 200.0f, line, Color(0.6f, 0.72f, 0.82f, 0.9f), 1.0f);
    ui.textCentered(static_cast<float>(w) * 0.5f, static_cast<float>(h) - 90.0f,
                    "ENTER — PLAY AGAIN        ESC — MAIN MENU", Color(0.8f, 0.9f, 1.0f, 0.85f), 1.0f);
  }

  void drawMenu() {
    const int w = ui.width();
    const int h = ui.height();
    ui.rect(0.0f, 0.0f, static_cast<float>(w), static_cast<float>(h), Color(0.01f, 0.03f, 0.05f, 0.55f));
    const float cx = static_cast<float>(w) * 0.5f;
    ui.textShadowedCentered(cx, 96.0f, "LINED", Color(0.55f, 0.95f, 1.0f), 5.0f);
    ui.textCentered(cx, 200.0f, "ONE RAILGUN · ONE SHOT · ONE KILL", Color(0.6f, 0.76f, 0.88f, 0.9f), 1.3f);
    ui.textCentered(cx, 228.0f, "NATIVE CLIENT · NO BROWSER", Color(0.4f, 0.6f, 0.72f, 0.85f), 0.9f);

    const std::string mapLabel = data.arenas.empty()
                                     ? "Causeway"
                                     : data.arenas[static_cast<size_t>(mapIndex) % data.arenas.size()].label;
    const std::string script = loadedScript();
    char rows[9][160] = {};
    std::snprintf(rows[0], sizeof(rows[0]), "PLAY SOLO VS BOTS");
    std::snprintf(rows[1], sizeof(rows[1]), "MODE            %s", modeName(kModes[modeIndex]));
    std::snprintf(rows[2], sizeof(rows[2]), "MAP             %s", mapLabel.c_str());
    std::snprintf(rows[3], sizeof(rows[3]), "BOTS            %d", bots);
    std::snprintf(rows[4], sizeof(rows[4]), "DIFFICULTY      %s", kDifficultyNames[difficultyIndex]);
    std::snprintf(rows[5], sizeof(rows[5]), "SENSITIVITY     %.2f  (%.1f cm/360)", static_cast<double>(settings.sensitivity),
                   static_cast<double>(360.0f / (settings.sensitivity * data.tun.mYawDeg * data.tun.defaultDpi) * 2.54f));
    std::snprintf(rows[6], sizeof(rows[6]), "FIELD OF VIEW   %.0f", static_cast<double>(settings.fov));
    std::snprintf(rows[7], sizeof(rows[7]), "SCRIPTS         %s", script.empty() ? "none loaded" : script.c_str());
    std::snprintf(rows[8], sizeof(rows[8]), "QUIT");

    float y = 300.0f;
    for (int i = 0; i < 9; ++i) {
      const bool selected = i == menuRow;
      const float rowW = 520.0f;
      if (selected) {
        ui.rect(cx - rowW * 0.5f, y - 6.0f, rowW, 32.0f, Color(0.2f, 0.6f, 0.8f, 0.22f));
        ui.rect(cx - rowW * 0.5f, y - 6.0f, 3.0f, 32.0f, Color(0.55f, 0.95f, 1.0f, 0.95f));
      }
      ui.text(cx - rowW * 0.5f + 18.0f, y, rows[i],
              selected ? Color(0.72f, 0.98f, 1.0f, 1.0f) : Color(0.72f, 0.82f, 0.9f, 0.82f), 1.1f);
      y += 38.0f;
    }
    ui.textCentered(cx, static_cast<float>(h) - 64.0f,
                    "UP/DOWN — SELECT        LEFT/RIGHT — CHANGE        ENTER — CONFIRM", Color(0.55f, 0.7f, 0.8f, 0.8f),
                    0.9f);
    ui.textCentered(cx, static_cast<float>(h) - 34.0f,
                    std::string("DATA ") + std::to_string(data.arenas.size()) + " ARENAS  ·  " + renderer.backend(),
                    Color(0.4f, 0.52f, 0.62f, 0.8f), 0.8f);
  }

  void drawPause() {
    const int w = ui.width();
    const int h = ui.height();
    ui.rect(0.0f, 0.0f, static_cast<float>(w), static_cast<float>(h), Color(0.01f, 0.03f, 0.05f, 0.62f));
    const float cx = static_cast<float>(w) * 0.5f;
    ui.textShadowedCentered(cx, static_cast<float>(h) * 0.30f, "PAUSED", Color(0.6f, 0.95f, 1.0f), 3.0f);
    char rows[4][160] = {};
    std::snprintf(rows[0], sizeof(rows[0]), "SENSITIVITY   %.2f", static_cast<double>(settings.sensitivity));
    std::snprintf(rows[1], sizeof(rows[1]), "FIELD OF VIEW %.0f", static_cast<double>(settings.fov));
    std::snprintf(rows[2], sizeof(rows[2]), "RESUME");
    std::snprintf(rows[3], sizeof(rows[3]), "QUIT TO MENU");
    float y = static_cast<float>(h) * 0.42f;
    for (int i = 0; i < 4; ++i) {
      const bool selected = i == pauseRow;
      ui.textCentered(cx, y, rows[i],
                      selected ? Color(0.72f, 0.98f, 1.0f, 1.0f) : Color(0.7f, 0.8f, 0.9f, 0.8f), 1.2f);
      if (selected) ui.rect(cx - 8.0f, y + 22.0f, 16.0f, 2.0f, Color(0.55f, 0.95f, 1.0f, 0.9f));
      y += 44.0f;
    }
  }

  void drawScripts() {
    const int w = ui.width();
    const int h = ui.height();
    const Color accent(0.55f, 0.95f, 1.0f, 1.0f);
    const Color muted(0.6f, 0.72f, 0.82f, 0.9f);
    ui.rect(0.0f, 0.0f, static_cast<float>(w), static_cast<float>(h), Color(0.01f, 0.03f, 0.05f, 0.86f));

    ui.textShadowed(64.0f, 54.0f, "SCRIPTS", accent, 3.0f);
    ui.text(64.0f, 104.0f, "EMBEDDED LUAU · SANDBOXED · ENGINE API", muted, 1.0f);

    // File list (left).
    const float listX = 64.0f;
    const float listY = 150.0f;
    const float rowH = 30.0f;
    ui.text(listX, listY - 26.0f, scriptDir, Color(0.42f, 0.55f, 0.66f, 0.9f), 0.8f);
    if (scriptFiles.empty()) {
      ui.text(listX, listY, "NO .LUAU FILES FOUND", Color(1.0f, 0.6f, 0.5f, 0.95f), 1.0f);
    }
    const std::string loaded = loadedScript();
    for (int i = 0; i < static_cast<int>(scriptFiles.size()); ++i) {
      const bool selected = i == scriptRow;
      const std::string name = fileName(scriptFiles[static_cast<size_t>(i)]);
      const float y = listY + static_cast<float>(i) * rowH;
      if (selected) {
        ui.rect(listX - 10.0f, y - 5.0f, 380.0f, rowH - 2.0f, Color(0.2f, 0.6f, 0.8f, 0.22f));
        ui.rect(listX - 10.0f, y - 5.0f, 3.0f, rowH - 2.0f, accent);
      }
      const bool isLoaded = !loaded.empty() && loaded == name;
      ui.text(listX, y, (isLoaded ? "● " : "  ") + name,
              selected ? Color(0.75f, 0.98f, 1.0f, 1.0f) : (isLoaded ? accent : Color(0.76f, 0.86f, 0.94f, 0.9f)),
              1.0f);
    }

    // Runtime status (right).
    const float panelX = 560.0f;
    const float panelW = static_cast<float>(w) - panelX - 64.0f;
    ui.rect(panelX, listY - 30.0f, panelW, 250.0f, Color(0.02f, 0.06f, 0.09f, 0.8f));
    ui.frame(panelX, listY - 30.0f, panelW, 250.0f, 1.0f, Color(0.4f, 0.85f, 1.0f, 0.4f));
    char line[320];
    ui.text(panelX + 18.0f, listY - 14.0f, "RUNTIME", Color(0.5f, 0.66f, 0.78f, 0.95f), 0.8f);
    std::snprintf(line, sizeof(line), "Luau VM embedded in the engine  ·  %s",
                  runtime && runtime->available() ? "scripting ON" : "scripting OFF");
    ui.text(panelX + 18.0f, listY + 10.0f, line, Color(0.8f, 0.9f, 0.98f, 0.95f), 0.95f);
    ui.text(panelX + 18.0f, listY + 48.0f, "STATE", Color(0.5f, 0.66f, 0.78f, 0.95f), 0.8f);
    std::snprintf(line, sizeof(line), "%s", loaded.empty() ? "none loaded" : loaded.c_str());
    ui.text(panelX + 18.0f, listY + 72.0f, line, loaded.empty() ? muted : accent, 0.95f);
    if (runtime && runtime->loaded()) {
      std::snprintf(line, sizeof(line), "%d tick handler(s)  ·  %d error(s)", runtime->tickSubscribers(),
                    runtime->errors());
      ui.text(panelX + 18.0f, listY + 100.0f, line, muted, 0.9f);
      if (runtime->errors() > 0) {
        ui.text(panelX + 18.0f, listY + 126.0f, runtime->lastError(), Color(1.0f, 0.55f, 0.5f, 0.95f), 0.85f);
      }
    }
    ui.text(panelX + 18.0f, listY + 168.0f, "The script reaches the match only through the Game API;", muted, 0.85f);
    ui.text(panelX + 18.0f, listY + 188.0f, "output below is the engine log (F3 toggles it).", muted, 0.85f);

    // The engine log is the script console: print() output shows up here, next
    // to the status line and the errors with their file/line.
    drawConsole();
    ui.text(64.0f, static_cast<float>(h) * 0.55f - 28.0f,
            "UP/DOWN — SELECT     ENTER — LOAD & RUN     R — RELOAD     X — UNLOAD     ESC — BACK",
            Color(0.6f, 0.76f, 0.88f, 0.9f), 0.85f);
  }

  void drawConsole() {
    const auto& lines = log::recent();
    const int w = ui.width();
    const int h = ui.height();
    const float panelH = static_cast<float>(h) * 0.45f;
    ui.rect(0.0f, static_cast<float>(h) - panelH, static_cast<float>(w), panelH, Color(0.01f, 0.02f, 0.04f, 0.85f));
    ui.rect(0.0f, static_cast<float>(h) - panelH, static_cast<float>(w), 2.0f, Color(0.4f, 0.9f, 1.0f, 0.6f));
    float y = static_cast<float>(h) - panelH + 12.0f;
    const int maxLines = static_cast<int>((panelH - 24.0f) / 18.0f);
    int count = 0;
    for (auto it = lines.rbegin(); it != lines.rend() && count < maxLines; ++it, ++count) {
      const Color c = it->level == LogLevel::Error ? Color(1.0f, 0.5f, 0.45f)
                                                   : (it->level == LogLevel::Warn ? Color(0.95f, 0.82f, 0.4f)
                                                                                 : Color(0.72f, 0.82f, 0.9f));
      char stamp[32];
      std::snprintf(stamp, sizeof(stamp), "%7.2f", it->time);
      ui.text(16.0f, y, stamp, Color(0.45f, 0.55f, 0.65f, 0.9f), 0.85f);
      ui.text(120.0f, y, it->text, c, 0.85f);
      y += 18.0f;
    }
  }
};

}  // namespace

Client::Client(ClientOptions options) : options_(std::move(options)) {}

int Client::run() {
  log::init();
  App app;
  try {
    app.data = EngineData::load();
  } catch (const std::exception& e) {
    LINED_ERROR("%s", e.what());
    std::fprintf(stderr, "%s\n", e.what());
    return 1;
  }

  const Tunables& tun = app.data.tun;
  app.settings.sensitivity = options_.sensitivity > 0.0f ? options_.sensitivity : tun.defaultSensitivity;
  app.settings.fov = options_.fov > 0.0f ? options_.fov : tun.defaultFov;
  app.bots = std::max(1, std::min(options_.bots, tun.maxPlayers - 1));
  for (size_t i = 0; i < app.data.arenas.size(); ++i) {
    if (app.data.arenas[i].id == options_.mapId) app.mapIndex = static_cast<int>(i);
  }
  const std::string mode = options_.mode;
  if (mode == "duel") app.modeIndex = 1;
  else if (mode == "tdm") app.modeIndex = 2;
  for (int i = 0; i < 3; ++i) {
    std::string name = app.kDifficultyNames[i];
    std::transform(name.begin(), name.end(), name.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    if (name == options_.difficulty) app.difficultyIndex = i;
  }

  // The scripting runtime exists for the lifetime of the client and loads its
  // startup script before the window opens (`lined --script x.luau`), so a bad
  // script is reported in the log even on a machine that cannot open a window.
  app.scriptDir = ScriptRuntime::defaultScriptDir();
  app.scriptFiles = ScriptRuntime::listScripts(app.scriptDir);
  app.runtime = std::make_unique<ScriptRuntime>(app.game.get());
  if (!options_.scriptPath.empty()) app.loadScript(options_.scriptPath);

  app.window = createWindow();
  std::string error;
  if (!app.window->create(WindowDesc{1600, 900, "Lined — native", true}, error)) {
    LINED_ERROR("window: %s", error.c_str());
    std::fprintf(stderr, "lined: %s\n", error.c_str());
    return 1;
  }
  if (!app.renderer.init(error)) {
    LINED_ERROR("renderer: %s", error.c_str());
    std::fprintf(stderr, "lined: %s\n", error.c_str());
    return 1;
  }
  LINED_INFO("%s", app.window->backend());

  if (options_.startInMatch) app.openMatch();

  double last = nowSeconds();
  while (!app.quit) {
    WindowInput& input = app.window->input();
    app.window->poll();
    if (input.shouldClose) app.quit = true;

    const double now = nowSeconds();
    const float frameDt = static_cast<float>(std::min(0.1, now - last));
    last = now;
    app.clock += frameDt;
    app.fps = frameDt > 0.0f ? 1.0f / frameDt : 0.0f;
    app.fpsSmoothed = app.fpsSmoothed <= 0.0f ? app.fps : approachf(app.fpsSmoothed, app.fps, 6.0f, frameDt);

    const int width = input.width > 0 ? input.width : 1600;
    const int height = input.height > 0 ? input.height : 900;

    switch (app.screen) {
      case Screen::Menu:
        app.updateMenu(input);
        break;
      case Screen::Match:
        app.updateMatch(input, frameDt);
        break;
      case Screen::Paused:
        app.updatePaused(input);
        break;
      case Screen::Results:
        app.updateResults(input);
        break;
      case Screen::Scripts:
        app.updateScripts(input);
        break;
    }

    // Camera: first person in a match, an orbit behind the menu, and a
    // spectator look at the killer during the death cam.
    Camera camera;
    camera.fovRad = app.settings.fov * kPi / 180.0f;
    if (app.screen == Screen::Menu || !app.game) {
      const float a = static_cast<float>(app.clock) * 0.08f;
      const Vec3 c = app.data.arenas.empty() ? Vec3{} : app.data.arenas[static_cast<size_t>(app.mapIndex) % app.data.arenas.size()].bounds.center();
      camera.pos = Vec3{c.x + std::cos(a) * 62.0f, c.y + 24.0f, c.z + std::sin(a) * 62.0f};
      const Vec3 to = c - camera.pos;
      camera.yaw = std::atan2(-to.x, -to.z);
      camera.pitch = std::atan2(to.y, std::hypot(to.x, to.z)) - 0.12f;
    } else {
      const Player& p = app.game->player();
      const KillcamState& cam = app.game->killcam();
      if (cam.active) {
        const Vec3 target = cam.victimPos + Vec3{0.0f, tun.eyeHeight, 0.0f};
        const Vec3 from = cam.position + Vec3{0.0f, tun.eyeHeight + 0.9f, 0.0f} +
                          normalize(Vec3{cam.position.x - cam.victimPos.x, 0.0f, cam.position.z - cam.victimPos.z}) * 2.5f;
        camera.pos = from;
        const Vec3 to = target - from;
        camera.yaw = std::atan2(-to.x, -to.z);
        camera.pitch = std::atan2(to.y, std::hypot(to.x, to.z));
      } else {
        const float shakeYaw = std::sin(static_cast<float>(app.clock) * 71.0f) * app.shake * 0.9f;
        const float shakePitch = std::sin(static_cast<float>(app.clock) * 57.0f + 1.7f) * app.shake * 0.7f;
        camera.pos = p.pos + Vec3{0.0f, tun.eyeHeight, 0.0f};
        camera.yaw = p.yaw + shakeYaw;
        camera.pitch = clampf(p.pitch + shakePitch, -tun.pitchLimit, tun.pitchLimit);
      }
    }
    camera.update(width, height);

    Sky sky;
    if (app.game) {
      sky.accent = app.game->arena().accent;
      sky.horizon = Color(0.07f, 0.14f, 0.2f) + app.game->arena().accent * 0.04f;
    }
    app.renderer.beginFrame(camera, width, height, sky);
    if (app.game) app.buildWorld(camera);
    app.renderer.submitWorld();

    app.ui.begin(width, height);
    if (app.screen == Screen::Menu) {
      app.drawMenu();
    } else if (app.screen == Screen::Scripts) {
      app.drawScripts();
    } else if (app.game) {
      const HudSnapshot hud = app.game->hud();
      app.drawHud(hud);
      if (app.screen == Screen::Paused) app.drawPause();
      if (app.screen == Screen::Results) app.drawResults(hud);
    }
    app.renderer.submitUi(app.ui);
    app.window->swap();
    input.newFrame();
  }

  app.renderer.shutdown();
  app.window.reset();
  LINED_INFO("client closed");
  return 0;
}

}  // namespace lined
