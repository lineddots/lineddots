// Win32 host for the native Lined client: window, keyboard/mouse input, the
// frame loop, light selection and the HUD/menu drawn with the built-in font.
// Everything visual is generated in code — the app ships no HTML, CSS, JS,
// images or font files.
#include <windows.h>
#include <windowsx.h>

#include <cmath>
#include <cstdio>
#include <cstring>
#include <vector>

#include "audio_win32.h"
#include "font.h"
#include "game.h"
#include "lightset.h"
#include "renderer.h"
#include "world.h"

namespace {

using namespace lined;

constexpr int kDefaultWidth = 1280;
constexpr int kDefaultHeight = 800;
constexpr float kFovY = 1.22f; // ~70 degrees

Renderer g_renderer;
Game g_game;
SfxMixer g_sfx;
AudioOutput g_audio;
HWND g_hwnd = nullptr;
bool g_quit = false;
bool g_keys[256] = {};
float g_mouseDx = 0.0f;
float g_mouseDy = 0.0f;
bool g_fireHeld = false;
int g_weaponSlot = 0;
bool g_fragPressed = false;
bool g_jumpPressed = false;
bool g_crouchPressed = false;
bool g_dashPressed = false;
bool g_boostPressed = false;
bool g_captured = false;
int g_fps = 0;
int g_frames = 0;
double g_fpsTimer = 0.0;

WorldMesh g_mesh;
std::vector<Vertex> g_overlay;
std::vector<Vertex> g_tracerMesh;
std::vector<Vertex> g_botMesh;
LightSample g_lights[Renderer::kMaxLights];

LARGE_INTEGER g_freq;
LARGE_INTEGER g_last;

// ── palette (the site's HUD tokens) ───────────────────────────────────────
constexpr float kAccent[3] = {0.404f, 0.910f, 0.976f}; // #67e8f9
constexpr float kText[3] = {0.945f, 0.965f, 0.980f};
constexpr float kDim[3] = {0.545f, 0.596f, 0.659f};
constexpr float kPanel[4] = {0.016f, 0.024f, 0.039f, 0.62f};

// ------------------------------------------------------------------- text ---

void pushQuad(std::vector<Vertex>& out, float x, float y, float w, float h, const float rgba[4]) {
  const float ax = x, ay = y, bx = x + w, by = y + h;
  const Vertex a = {ax, ay, 0, 0, 0, 0, rgba[0], rgba[1], rgba[2], rgba[3], 0, 0, -1};
  const Vertex b = {bx, ay, 0, 0, 0, 0, rgba[0], rgba[1], rgba[2], rgba[3], 0, 0, -1};
  const Vertex c = {bx, by, 0, 0, 0, 0, rgba[0], rgba[1], rgba[2], rgba[3], 0, 0, -1};
  const Vertex d = {ax, by, 0, 0, 0, 0, rgba[0], rgba[1], rgba[2], rgba[3], 0, 0, -1};
  out.push_back(a);
  out.push_back(b);
  out.push_back(c);
  out.push_back(a);
  out.push_back(c);
  out.push_back(d);
}

void addText(std::vector<Vertex>& out, const char* text, float x, float y, float pixel,
             const float rgb[3], float alpha = 1.0f) {
  static TextQuad quads[4096];
  const int n = layoutText(text, x, y, pixel, quads, 4096);
  const float rgba[4] = {rgb[0], rgb[1], rgb[2], alpha};
  for (int i = 0; i < n; ++i) {
    pushQuad(out, quads[i].x, quads[i].y, quads[i].w, quads[i].h, rgba);
  }
}

void addTextCentered(std::vector<Vertex>& out, const char* text, float centerX, float y,
                     float pixel, const float rgb[3], float alpha = 1.0f) {
  addText(out, text, centerX - textWidth(text, pixel) * 0.5f, y, pixel, rgb, alpha);
}

void addPanel(std::vector<Vertex>& out, float x, float y, float w, float h) {
  pushQuad(out, x, y, w, h, kPanel);
}

// -------------------------------------------------------------------- hud ---

// ── bot / frag geometry ────────────────────────────────────────────────────
// Bots have no model assets: they are drawn as shaded two-box figures in their
// own colour, on the same unlit path as the emissive fixtures, so they read
// clearly against the themed map. Per-face shading is baked into the colours.

void pushShadedTri(std::vector<Vertex>& out, Vec3 a, Vec3 b, Vec3 c, Vec3 col, float shade) {
  const Vertex verts[3] = {
      {a.x, a.y, a.z, 0, 0, 0, col.x * shade, col.y * shade, col.z * shade, 1.0f, 0, 0, -1},
      {b.x, b.y, b.z, 0, 0, 0, col.x * shade, col.y * shade, col.z * shade, 1.0f, 0, 0, -1},
      {c.x, c.y, c.z, 0, 0, 0, col.x * shade, col.y * shade, col.z * shade, 1.0f, 0, 0, -1},
  };
  out.insert(out.end(), verts, verts + 3);
}

void pushShadedQuad(std::vector<Vertex>& out, Vec3 a, Vec3 b, Vec3 c, Vec3 d, Vec3 col, float shade) {
  pushShadedTri(out, a, b, c, col, shade);
  pushShadedTri(out, a, c, d, col, shade);
}

void pushSolidBox(std::vector<Vertex>& out, float x0, float y0, float z0, float x1, float y1, float z1,
                  Vec3 col) {
  pushShadedQuad(out, {x0, y1, z1}, {x1, y1, z1}, {x1, y1, z0}, {x0, y1, z0}, col, 1.05f); // top
  pushShadedQuad(out, {x0, y0, z0}, {x1, y0, z0}, {x1, y0, z1}, {x0, y0, z1}, col, 0.42f); // bottom
  pushShadedQuad(out, {x1, y0, z1}, {x1, y1, z1}, {x1, y1, z0}, {x1, y0, z0}, col, 0.90f); // +x
  pushShadedQuad(out, {x0, y0, z0}, {x0, y1, z0}, {x0, y1, z1}, {x0, y0, z1}, col, 0.72f); // -x
  pushShadedQuad(out, {x0, y0, z1}, {x0, y1, z1}, {x1, y1, z1}, {x1, y0, z1}, col, 0.84f); // +z
  pushShadedQuad(out, {x1, y0, z0}, {x1, y1, z0}, {x0, y1, z0}, {x0, y0, z0}, col, 0.66f); // -z
}

const Vec3 kBotColors[kMaxBots] = {
    {1.00f, 0.42f, 0.30f}, {1.00f, 0.66f, 0.24f}, {0.96f, 0.34f, 0.58f},
    {0.80f, 0.51f, 1.00f}, {1.00f, 0.84f, 0.32f}, {0.95f, 0.42f, 0.36f},
    {0.86f, 0.56f, 0.30f},
};

void buildBotMesh(std::vector<Vertex>& out) {
  out.clear();
  for (int i = 0; i < g_game.botCount; ++i) {
    if (!g_game.botAlive[i] || !g_game.bots[i].brain) continue;
    const Vec3 eye = botEye(g_game.bots[i]);
    const float feetY = eye.y - kBotHeight * kBotEyeFrac;
    const Vec3 c = kBotColors[i % kMaxBots];
    const float r = 0.30f;
    // Torso.
    pushSolidBox(out, eye.x - r, feetY + 0.02f, eye.z - r, eye.x + r, feetY + 1.46f, eye.z + r, c);
    // Head, a touch brighter so silhouettes read at distance.
    const Vec3 head = {c.x * 1.25f, c.y * 1.25f, c.z * 1.25f};
    pushSolidBox(out, eye.x - 0.20f, feetY + 1.48f, eye.z - 0.20f, eye.x + 0.20f, feetY + 1.80f,
                 eye.z + 0.20f, head);
    // A short barrel pointing where the bot looks.
    const float yaw = botYaw(g_game.bots[i]);
    const Vec3 look = {std::sin(yaw), 0.0f, std::cos(yaw)};
    const Vec3 muzzle = {eye.x + look.x * 0.55f, eye.y - 0.25f, eye.z + look.z * 0.55f};
    pushSolidBox(out, muzzle.x - 0.06f, muzzle.y - 0.06f, muzzle.z - 0.06f, muzzle.x + 0.06f,
                 muzzle.y + 0.06f, muzzle.z + 0.06f, head);
  }
  if (g_game.grenadeLive) {
    const Vec3 p = g_game.grenade.pos;
    const float pulse = 0.6f + 0.4f * std::fabs(std::sin(g_game.matchTime * 14.0f));
    const Vec3 c = {1.0f * pulse, 0.55f * pulse, 0.25f * pulse};
    pushSolidBox(out, p.x - 0.12f, p.y - 0.12f, p.z - 0.12f, p.x + 0.12f, p.y + 0.12f, p.z + 0.12f, c);
  }
}

// ── hud ────────────────────────────────────────────────────────────────────

void drawHud(int width, int height) {
  g_overlay.clear();
  const float w = static_cast<float>(width);
  const float h = static_cast<float>(height);
  const float cx = w * 0.5f, cy = h * 0.5f;
  char line[192];

  const float danger[3] = {0.98f, 0.36f, 0.36f};
  const float warn[3] = {0.98f, 0.78f, 0.32f};

  // Damage flash: red edge vignette (four strips, no shader needed).
  if (g_game.damageFlash > 0.01f) {
    const float a = std::fmin(0.55f, g_game.damageFlash * 0.55f);
    const float red[4] = {0.85f, 0.10f, 0.10f, a};
    const float band = h * 0.16f;
    pushQuad(g_overlay, 0.0f, 0.0f, w, band, red);
    pushQuad(g_overlay, 0.0f, h - band, w, band, red);
    pushQuad(g_overlay, 0.0f, 0.0f, w * 0.07f, h, red);
    pushQuad(g_overlay, w - w * 0.07f, 0.0f, w * 0.07f, h, red);
  }

  // Crosshair: four accent ticks; the inner marks flare on a hit.
  const float gap = 5.0f, len = 9.0f, t = 2.0f;
  const float cross[4] = {kAccent[0], kAccent[1], kAccent[2], 0.92f};
  pushQuad(g_overlay, cx - gap - len, cy - t * 0.5f, len, t, cross);
  pushQuad(g_overlay, cx + gap, cy - t * 0.5f, len, t, cross);
  pushQuad(g_overlay, cx - t * 0.5f, cy - gap - len, t, len, cross);
  pushQuad(g_overlay, cx - t * 0.5f, cy + gap, t, len, cross);
  if (g_game.hitMarker > 0.0f) {
    const float k = std::fmin(1.0f, g_game.hitMarker * 4.0f);
    const float mark[4] = {1.0f, 0.95f, 0.9f, k};
    const float d = 7.0f, l = 7.0f, th = 2.0f;
    pushQuad(g_overlay, cx - d - l, cy - d - l, l, th, mark);
    pushQuad(g_overlay, cx - d - l, cy - d - l, th, l, mark);
    pushQuad(g_overlay, cx + d, cy - d - l, l, th, mark);
    pushQuad(g_overlay, cx + d + l - th, cy - d - l, th, l, mark);
    pushQuad(g_overlay, cx - d - l, cy + d, l, th, mark);
    pushQuad(g_overlay, cx - d - l, cy + d + l - th, th, l, mark);
    pushQuad(g_overlay, cx + d, cy + d, l, th, mark);
    pushQuad(g_overlay, cx + d + l - th, cy + d + l - th, th, l, mark);
  }

  // Top-left: arena, score, bots alive, perf.
  const Arena& arena = g_game.currentArena();
  addPanel(g_overlay, 20.0f, 20.0f, 330.0f, 96.0f);
  pushQuad(g_overlay, 20.0f, 20.0f, 3.0f, 96.0f, cross);
  addText(g_overlay, arena.label, 34.0f, 30.0f, 3.0f, kText);
  std::snprintf(line, sizeof(line), "%d / %d FRAGS", g_game.frags, Game::kFragLimitInt);
  addText(g_overlay, line, 34.0f, 56.0f, 2.0f, kAccent);
  std::snprintf(line, sizeof(line), "%d BOTS ALIVE   %d FPS", g_game.livingBots(), g_fps);
  addText(g_overlay, line, 34.0f, 74.0f, 2.0f, kDim);
  std::snprintf(line, sizeof(line), "%s", g_game.player.sliding() ? "SLIDING"
                                     : g_game.player.onGround ? "GROUNDED" : "AIRBORNE");
  addText(g_overlay, line, 34.0f, 92.0f, 2.0f, kAccent);

  // Top-right: kill feed.
  float feedY = 24.0f;
  for (int i = 0; i < g_game.feed.count; ++i) {
    const KillFeed::Entry& e = g_game.feed.entries[i];
    const float fade = std::fmin(1.0f, std::fmax(0.0f, 1.0f - (e.age - 4.2f) / 1.3f));
    std::snprintf(line, sizeof(line), "%s  %s  %s", e.killer, e.headshot ? "HS" : "->", e.victim);
    const float pw = textWidth(line, 2.0f) + 22.0f;
    const float panel[4] = {kPanel[0], kPanel[1], kPanel[2], kPanel[3] * fade};
    pushQuad(g_overlay, w - 20.0f - pw, feedY, pw, 26.0f, panel);
    const bool yours = std::strcmp(e.killer, "YOU") == 0;
    const float tone[3] = {yours ? kAccent[0] : kText[0], yours ? kAccent[1] : kText[1],
                           yours ? kAccent[2] : kText[2]};
    addText(g_overlay, line, w - 20.0f - pw + 11.0f, feedY + 7.0f, 2.0f, tone, fade);
    feedY += 30.0f;
  }

  // Scoreboard (hold Tab).
  if (g_keys[VK_TAB]) {
    const int n = g_game.scoreboardSize();
    const float rowH = 30.0f;
    const float panelW = 520.0f;
    const float panelH = rowH * static_cast<float>(n) + 74.0f;
    const float px = cx - panelW * 0.5f;
    const float py = cy - panelH * 0.5f;
    const float solid[4] = {0.012f, 0.018f, 0.030f, 0.90f};
    pushQuad(g_overlay, px, py, panelW, panelH, solid);
    pushQuad(g_overlay, px, py, 3.0f, panelH, cross);
    addText(g_overlay, "FREE FOR ALL", px + 20.0f, py + 16.0f, 3.0f, kText);
    addText(g_overlay, "FRAGS", px + panelW - 140.0f, py + 18.0f, 2.0f, kDim);
    addText(g_overlay, "DEATHS", px + panelW - 70.0f, py + 18.0f, 2.0f, kDim);
    for (int i = 0; i < n; ++i) {
      const float y = py + 54.0f + static_cast<float>(i) * rowH;
      const bool local = g_game.scoreLocal(i);
      const bool dead = !g_game.scoreAlive(i);
      if (local) {
        const float bar[4] = {kAccent[0], kAccent[1], kAccent[2], 0.12f};
        pushQuad(g_overlay, px + 10.0f, y - 5.0f, panelW - 20.0f, rowH - 4.0f, bar);
      }
      const float tone[3] = {dead ? kDim[0] : (local ? kAccent[0] : kText[0]),
                             dead ? kDim[1] : (local ? kAccent[1] : kText[1]),
                             dead ? kDim[2] : (local ? kAccent[2] : kText[2])};
      addText(g_overlay, g_game.scoreName(i), px + 24.0f, y, 2.0f, tone);
      std::snprintf(line, sizeof(line), "%d", g_game.scoreFrags(i));
      addText(g_overlay, line, px + panelW - 140.0f, y, 2.0f, kText);
      std::snprintf(line, sizeof(line), "%d", g_game.scoreDeaths(i));
      addText(g_overlay, line, px + panelW - 70.0f, y, 2.0f, kDim);
      if (dead) addText(g_overlay, "DEAD", px + panelW - 200.0f, y, 2.0f, danger);
    }
  }

  // Bottom-left: health.
  std::snprintf(line, sizeof(line), "%d", g_game.health);
  const float healthTone[3] = {g_game.health > 50 ? kText[0] : danger[0],
                               g_game.health > 50 ? kText[1] : danger[1],
                               g_game.health > 50 ? kText[2] : danger[2]};
  addText(g_overlay, line, 24.0f, h - 96.0f, 8.0f, healthTone);
  const float hpW = textWidth(line, 8.0f);
  addText(g_overlay, "HP", 24.0f + hpW + 10.0f, h - 66.0f, 2.0f, kDim);
  if (g_game.invuln > 0.0f) addText(g_overlay, "SPAWN SHIELD", 24.0f, h - 124.0f, 2.0f, kAccent);

  // Bottom-centre: weapon, charge and frag.
  const char* weapon = g_game.weaponLabel();
  const float charge = g_game.weaponCharge();
  addTextCentered(g_overlay, weapon, cx, h - 96.0f, 3.0f, kText);
  const float barW = 190.0f, barH = 4.0f;
  const float barBack[4] = {0.12f, 0.15f, 0.19f, 0.9f};
  const float barFill[4] = {kAccent[0], kAccent[1], kAccent[2], 0.9f};
  pushQuad(g_overlay, cx - barW * 0.5f, h - 78.0f, barW, barH, barBack);
  pushQuad(g_overlay, cx - barW * 0.5f, h - 78.0f, barW * charge, barH, barFill);
  addTextCentered(g_overlay, g_game.fragReady ? "FRAG READY" : "FRAG RECHARGING", cx, h - 68.0f, 2.0f,
                  g_game.fragReady ? kAccent : kDim);

  // Bottom-right: speed.
  std::snprintf(line, sizeof(line), "%.1f", std::hypot(g_game.player.vel.x, g_game.player.vel.z));
  addText(g_overlay, line, w - 24.0f - textWidth(line, 3.0f), h - 70.0f, 3.0f, kText);
  addText(g_overlay, "M/S", w - 24.0f - textWidth("M/S", 2.0f), h - 48.0f, 2.0f, kDim);

  addTextCentered(g_overlay, "1-4 WEAPON   G FRAG   TAB SCORES   ESC MENU", cx, h - 26.0f, 2.0f,
                  kDim, 0.9f);

  // Death / match-over overlays.
  if (!g_game.alive && !g_game.matchOver) {
    const float veil[4] = {0.02f, 0.01f, 0.01f, 0.55f};
    pushQuad(g_overlay, 0.0f, 0.0f, w, h, veil);
    addTextCentered(g_overlay, "YOU WERE FRAGGED", cx, cy - 40.0f, 5.0f, danger);
    std::snprintf(line, sizeof(line), "RESPAWNING IN %.1f", std::fmax(0.0f, g_game.respawnTimer));
    addTextCentered(g_overlay, line, cx, cy + 24.0f, 3.0f, kText);
  }
  if (g_game.matchOver) {
    const float veil[4] = {0.01f, 0.015f, 0.03f, 0.72f};
    pushQuad(g_overlay, 0.0f, 0.0f, w, h, veil);
    const bool won = g_game.winner == 0;
    addTextCentered(g_overlay, "MATCH OVER", cx, cy - 120.0f, 6.0f, kText);
    std::snprintf(line, sizeof(line), "%s WINS", g_game.scoreName(g_game.winner));
    addTextCentered(g_overlay, line, cx, cy - 40.0f, 4.0f, won ? kAccent : warn);
    std::snprintf(line, sizeof(line), "%d - %d", g_game.frags, Game::kFragLimitInt);
    addTextCentered(g_overlay, line, cx, cy + 20.0f, 3.0f, kDim);
    addTextCentered(g_overlay, "SPACE TO PLAY AGAIN   ESC FOR THE MENU", cx, cy + 90.0f, 2.0f, kDim);
  }

  g_renderer.drawOverlay(g_overlay.data(), static_cast<int>(g_overlay.size()));
}

void drawMenu(int width, int height, double time) {
  g_overlay.clear();
  const float w = static_cast<float>(width);
  const float h = static_cast<float>(height);
  const float cx = w * 0.5f;

  const float veil[4] = {0.012f, 0.016f, 0.028f, 0.74f};
  pushQuad(g_overlay, 0.0f, 0.0f, w, h, veil);

  addTextCentered(g_overlay, "LINED", cx, 48.0f, 14.0f, kText);
  const float titleW = textWidth("LINED", 14.0f);
  const float glow[4] = {kAccent[0], kAccent[1], kAccent[2], 0.95f};
  pushQuad(g_overlay, cx - titleW * 0.5f, 168.0f, titleW, 3.0f, glow);
  addTextCentered(g_overlay, "NATIVE CLIENT", cx, 182.0f, 3.0f, kAccent);
  addTextCentered(g_overlay, "FREE-FOR-ALL  VS  BOTS", cx, 208.0f, 2.0f, kDim);

  const int count = arenaCount();
  const float rowH = 32.0f;
  const float listTop = 250.0f;
  const float listW = 640.0f;
  const float listH = rowH * static_cast<float>(count) + 20.0f;
  addPanel(g_overlay, cx - listW * 0.5f, listTop - 12.0f, listW, listH);

  for (int i = 0; i < count; ++i) {
    const Arena& a = arenaAt(i);
    const bool selected = i == g_game.menuIndex;
    const float y = listTop + static_cast<float>(i) * rowH;

    if (selected) {
      const float bar[4] = {kAccent[0], kAccent[1], kAccent[2], 0.16f};
      pushQuad(g_overlay, cx - listW * 0.5f + 8.0f, y - 6.0f, listW - 16.0f, rowH - 6.0f, bar);
      pushQuad(g_overlay, cx - listW * 0.5f + 8.0f, y - 6.0f, 3.0f, rowH - 6.0f, glow);
    }

    addText(g_overlay, a.label, cx - listW * 0.5f + 30.0f, y, 3.0f, selected ? kText : kDim);
    if (a.theme) {
      char meta[160];
      std::snprintf(meta, sizeof(meta), "%.0f X %.0f M   %d LIGHTS   %d SPAWNS", a.maxX - a.minX,
                    a.maxZ - a.minZ, a.lightCount, a.spawnCount);
      const float faint[3] = {0.32f, 0.36f, 0.42f};
      addText(g_overlay, meta, cx + listW * 0.5f - 30.0f - textWidth(meta, 2.0f), y + 5.0f, 2.0f,
              selected ? kDim : faint);
    }
  }

  // Match settings.
  const float optTop = listTop + listH + 16.0f;
  const float optW = 640.0f;
  addPanel(g_overlay, cx - optW * 0.5f, optTop, optW, 78.0f);
  char line[128];
  std::snprintf(line, sizeof(line), "<  BOTS: %d  >", g_game.botCount);
  addText(g_overlay, line, cx - optW * 0.5f + 30.0f, optTop + 16.0f, 3.0f, kText);
  std::snprintf(line, sizeof(line), "DIFFICULTY: %s  [D]", g_game.difficultyLabel());
  addText(g_overlay, line, cx - optW * 0.5f + 30.0f, optTop + 48.0f, 3.0f, kAccent);

  const float pulse = 0.6f + 0.4f * static_cast<float>(std::sin(time * 2.0));
  const float prompt[3] = {kAccent[0] * pulse, kAccent[1] * pulse, kAccent[2] * pulse};
  addTextCentered(g_overlay, "PRESS ENTER TO DEPLOY", cx, optTop + 112.0f, 3.0f, prompt);
  addTextCentered(g_overlay, "UP / DOWN MAP    LEFT / RIGHT BOTS    D DIFFICULTY    ESC QUIT", cx,
                  h - 40.0f, 2.0f, kDim);

  g_renderer.drawOverlay(g_overlay.data(), static_cast<int>(g_overlay.size()));
}

// ---------------------------------------------------------------- capture ---

void setCapture(bool on) {
  if (g_captured == on) return;
  g_captured = on;
  if (on) {
    SetCapture(g_hwnd);
    while (ShowCursor(FALSE) >= 0) {
    }
    RECT rc = {};
    GetClientRect(g_hwnd, &rc);
    POINT center = {(rc.right - rc.left) / 2, (rc.bottom - rc.top) / 2};
    ClientToScreen(g_hwnd, &center);
    SetCursorPos(center.x, center.y);
    g_mouseDx = 0.0f;
    g_mouseDy = 0.0f;
  } else {
    ReleaseCapture();
    while (ShowCursor(TRUE) < 0) {
    }
  }
}

// ------------------------------------------------------------------ frame ---

void pushWorldQuad(std::vector<Vertex>& out, Vec3 a, Vec3 b, Vec3 c, Vec3 d, Vec3 col) {
  auto v = [&](Vec3 p) {
    Vertex out2;
    out2.x = p.x;
    out2.y = p.y;
    out2.z = p.z;
    out2.nx = 0.0f;
    out2.ny = 0.0f;
    out2.nz = 0.0f;
    out2.r = col.x;
    out2.g = col.y;
    out2.b = col.z;
    out2.a = 1.0f;
    out2.u = 0.0f;
    out2.v = 0.0f;
    out2.slot = -1.0f;
    return out2;
  };
  out.push_back(v(a));
  out.push_back(v(b));
  out.push_back(v(c));
  out.push_back(v(a));
  out.push_back(v(c));
  out.push_back(v(d));
}

// Rail beams: camera-facing quads along each live shot, hot white-cyan that
// cools to amber on a hit, fading out with the tracer.
void drawTracers(const Vec3& eye) {
  g_tracerMesh.clear();
  for (const Game::Tracer& t : g_game.tracers) {
    if (t.live <= 0.0f) continue;
    const float fade = t.live / Game::kTracerLife;
    Vec3 d = t.b - t.a;
    const float len = length(d);
    if (len < 1e-3f) continue;
    d = d * (1.0f / len);
    const Vec3 mid = (t.a + t.b) * 0.5f;
    Vec3 side = cross(d, eye - mid);
    if (lengthSq(side) < 1e-6f) continue;
    side = normalize(side) * (0.018f + 0.01f * fade);
    // Your beams are cyan; enemy rails are warm so they read as incoming fire.
    const Vec3 head = t.enemy ? Vec3{1.0f, 0.42f, 0.26f}
                              : (t.hit ? Vec3{1.0f, 0.72f, 0.32f} : Vec3{0.62f, 0.9f, 1.0f});
    const Vec3 col = head * (0.5f + 1.1f * fade);
    pushWorldQuad(g_tracerMesh, t.a + side, t.a - side, t.b - side, t.b + side, col);
  }
  if (!g_tracerMesh.empty()) {
    g_renderer.drawTriangles(g_tracerMesh.data(), static_cast<int>(g_tracerMesh.size()));
  }
}

void renderFrame(double time) {
  const int w = g_renderer.width();
  const int h = g_renderer.height();
  if (w <= 0 || h <= 0) return;
  const float aspect = static_cast<float>(w) / static_cast<float>(h);

  const Arena& arena = g_game.currentArena();
  if (g_mesh.arena != &arena) buildWorld(arena, g_mesh);
  const Theme& theme = arena.theme ? *arena.theme : Theme{};

  Vec3 eye;
  Vec3 forward;
  if (g_game.playing()) {
    eye = playerEye(g_game.player);
    forward = dirFromAngles(g_game.yaw, g_game.pitch);
  } else {
    // Menu: slow orbit around the highlighted map.
    const Vec3 center = {(arena.minX + arena.maxX) * 0.5f, arena.spawnY + 3.0f,
                         (arena.minZ + arena.maxZ) * 0.5f};
    const float radius = 0.45f * std::fmax(arena.maxX - arena.minX, arena.maxZ - arena.minZ) + 14.0f;
    const float angle = static_cast<float>(time) * 0.08f;
    eye = {center.x + std::cos(angle) * radius, center.y + radius * 0.5f,
           center.z + std::sin(angle) * radius};
    forward = normalize(center - eye);
  }

  g_renderer.beginFrame(theme);
  g_renderer.setCamera(eye, forward, kFovY, aspect);
  const int lightCount = selectLights(arena, eye, Renderer::kMaxLights, g_lights);
  g_renderer.setLights(g_lights, lightCount);

  g_renderer.drawSky();
  g_renderer.drawTriangles(g_mesh.lit.data(), static_cast<int>(g_mesh.lit.size()));
  g_renderer.drawTriangles(g_mesh.emissive.data(), static_cast<int>(g_mesh.emissive.size()));
  if (g_game.playing()) {
    buildBotMesh(g_botMesh);
    if (!g_botMesh.empty()) {
      g_renderer.drawTriangles(g_botMesh.data(), static_cast<int>(g_botMesh.size()));
    }
    drawTracers(eye);
  }

  if (g_game.playing()) {
    drawHud(w, h);
  } else {
    drawMenu(w, h, time);
  }
  g_renderer.endFrame();
}

// ------------------------------------------------------------------- app ----

LRESULT CALLBACK wndProc(HWND hwnd, UINT msg, WPARAM wparam, LPARAM lparam) {
  switch (msg) {
    case WM_SIZE: {
      const int w = LOWORD(lparam);
      const int h = HIWORD(lparam);
      if (w > 0 && h > 0) g_renderer.resize(w, h);
      return 0;
    }
    case WM_KEYDOWN: {
      const int key = static_cast<int>(wparam);
      const bool wasDown = key >= 0 && key < 256 && g_keys[key];
      if (key >= 0 && key < 256) g_keys[key] = true;
      // One-shot jumps/dashes/slides: only on the first press, not on the
      // Windows key-repeat, so the edges mean the same thing as in the browser.
      if (g_game.playing() && !wasDown) {
        if (key == VK_SPACE) g_jumpPressed = true;
        if (key == VK_CONTROL) g_crouchPressed = true;
        if (key == VK_SHIFT) g_dashPressed = true;
      }
      if (key == VK_ESCAPE) {
        if (g_game.playing()) {
          g_game.backToMenu();
          setCapture(false);
        } else {
          g_quit = true;
        }
      } else if (!g_game.playing()) {
        if (key == VK_UP) g_game.menuMove(-1);
        if (key == VK_DOWN) g_game.menuMove(1);
        if (key == VK_LEFT) g_game.menuBots(-1);
        if (key == VK_RIGHT) g_game.menuBots(1);
        if (key == 'D') g_game.menuDifficulty(1);
        if (key == VK_RETURN) {
          g_game.menuConfirm();
          setCapture(true);
        }
      } else if (g_game.playing() && !wasDown) {
        // Weapon slots, frag throw (the web client's loadout keys).
        if (key >= '1' && key <= '4') g_weaponSlot = key - '0';
        if (key == 'G') g_fragPressed = true;
      }
      return 0;
    }
    case WM_KEYUP: {
      const int key = static_cast<int>(wparam);
      if (key >= 0 && key < 256) g_keys[key] = false;
      return 0;
    }
    case WM_LBUTTONDOWN:
      if (g_game.playing()) g_fireHeld = true;
      return 0;
    case WM_LBUTTONUP:
      g_fireHeld = false;
      return 0;
    case WM_MOUSEWHEEL:
      if (g_game.playing()) g_game.cycleWeapon(GET_WHEEL_DELTA_WPARAM(wparam) > 0 ? 1 : -1);
      return 0;
    case WM_RBUTTONDOWN:
      // Boost jump (the web client's right mouse): shove off the aimed surface.
      if (g_game.playing()) g_boostPressed = true;
      return 0;
    case WM_MOUSEMOVE: {
      if (!g_captured) return 0;
      RECT rc = {};
      GetClientRect(hwnd, &rc);
      const int cx = (rc.right - rc.left) / 2;
      const int cy = (rc.bottom - rc.top) / 2;
      const int mx = GET_X_LPARAM(lparam);
      const int my = GET_Y_LPARAM(lparam);
      g_mouseDx += static_cast<float>(mx - cx);
      g_mouseDy += static_cast<float>(my - cy);
      if (mx != cx || my != cy) {
        POINT p = {cx, cy};
        ClientToScreen(hwnd, &p);
        SetCursorPos(p.x, p.y);
      }
      return 0;
    }
    case WM_KILLFOCUS:
      setCapture(false);
      std::memset(g_keys, 0, sizeof(g_keys));
      g_jumpPressed = g_crouchPressed = g_dashPressed = g_boostPressed = false;
      g_fireHeld = false;
      g_weaponSlot = 0;
      g_fragPressed = false;
      return 0;
    case WM_CLOSE:
      g_quit = true;
      return 0;
    case WM_DESTROY:
      PostQuitMessage(0);
      return 0;
    default:
      return DefWindowProc(hwnd, msg, wparam, lparam);
  }
}

bool createWindow(HINSTANCE instance, int width, int height, HWND* out) {
  WNDCLASSEX wc = {};
  wc.cbSize = sizeof(wc);
  wc.style = CS_HREDRAW | CS_VREDRAW | CS_OWNDC;
  wc.lpfnWndProc = wndProc;
  wc.hInstance = instance;
  wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
  wc.lpszClassName = L"LinedNativeWindow";
  if (!RegisterClassEx(&wc)) return false;

  RECT rc = {0, 0, width, height};
  AdjustWindowRect(&rc, WS_OVERLAPPEDWINDOW, FALSE);
  HWND hwnd = CreateWindowEx(0, wc.lpszClassName, L"Lined", WS_OVERLAPPEDWINDOW, CW_USEDEFAULT,
                             CW_USEDEFAULT, rc.right - rc.left, rc.bottom - rc.top, nullptr,
                             nullptr, instance, nullptr);
  if (!hwnd) return false;
  ShowWindow(hwnd, SW_SHOW);
  UpdateWindow(hwnd);
  *out = hwnd;
  return true;
}

} // namespace

int WINAPI WinMain(HINSTANCE instance, HINSTANCE, LPSTR, int) {
  SetProcessDPIAware();

  if (!createWindow(instance, kDefaultWidth, kDefaultHeight, &g_hwnd)) {
    MessageBox(nullptr, L"Could not create the game window.", L"Lined", MB_ICONERROR);
    return 1;
  }

  RECT rc = {};
  GetClientRect(g_hwnd, &rc);
  if (!g_renderer.init(g_hwnd, rc.right - rc.left, rc.bottom - rc.top)) {
    MessageBox(nullptr, L"Could not start Direct3D 11 on this machine.", L"Lined", MB_ICONERROR);
    DestroyWindow(g_hwnd);
    return 1;
  }

  // Audio is optional: a machine with no playback device (or a busy one) still
  // gets the game, just silently.
  g_audio.init(&g_sfx, 48000);

  g_game.begin();
  QueryPerformanceFrequency(&g_freq);
  QueryPerformanceCounter(&g_last);

  double time = 0.0;
  MSG msg = {};
  while (!g_quit) {
    while (PeekMessage(&msg, nullptr, 0, 0, PM_REMOVE)) {
      TranslateMessage(&msg);
      DispatchMessage(&msg);
    }
    if (g_quit) break;

    LARGE_INTEGER now;
    QueryPerformanceCounter(&now);
    double dt = static_cast<double>(now.QuadPart - g_last.QuadPart) /
                static_cast<double>(g_freq.QuadPart);
    g_last = now;
    if (dt > 0.05) dt = 0.05; // never simulate a long stall in one step
    time += dt;

    g_frames += 1;
    g_fpsTimer += dt;
    if (g_fpsTimer >= 0.5) {
      g_fps = static_cast<int>(static_cast<double>(g_frames) / g_fpsTimer + 0.5);
      g_frames = 0;
      g_fpsTimer = 0.0;
    }

    if (g_captured && g_game.playing()) {
      if (g_mouseDx != 0.0f || g_mouseDy != 0.0f) {
        g_game.look(g_mouseDx, g_mouseDy);
        g_mouseDx = 0.0f;
        g_mouseDy = 0.0f;
      }
    } else {
      g_mouseDx = 0.0f;
      g_mouseDy = 0.0f;
    }

    InputState input;
    input.forward = g_keys['W'] != 0;
    input.back = g_keys['S'] != 0;
    input.left = g_keys['A'] != 0;
    input.right = g_keys['D'] != 0;
    input.jump = g_keys[VK_SPACE] != 0;
    input.crouch = g_keys[VK_CONTROL] != 0;
    input.jumpPressed = g_jumpPressed;
    input.crouchPressed = g_crouchPressed;
    input.dashPressed = g_dashPressed;
    input.boostPressed = g_boostPressed;
    input.fire = g_fireHeld;
    input.fragPressed = g_fragPressed;
    input.weaponSlot = g_weaponSlot;
    g_jumpPressed = g_crouchPressed = g_dashPressed = g_boostPressed = false;
    g_fragPressed = false;
    g_weaponSlot = 0;

    g_game.update(static_cast<float>(dt), input);

    // Drain this frame's sound events into the procedural mixer, positioned
    // against the live camera, then top up the waveOut buffers.
    if (g_game.playing()) g_sfx.setListener(playerEye(g_game.player), g_game.yaw);
    SfxEvent sound;
    while (g_game.sfx.pop(sound)) g_sfx.play(sound);
    g_audio.update();

    renderFrame(time);
  }

  setCapture(false);
  g_audio.shutdown();
  g_sfx.stopAll();
  g_renderer.shutdown();
  DestroyWindow(g_hwnd);
  return 0;
}
