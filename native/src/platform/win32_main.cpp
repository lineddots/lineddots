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
HWND g_hwnd = nullptr;
bool g_quit = false;
bool g_keys[256] = {};
float g_mouseDx = 0.0f;
float g_mouseDy = 0.0f;
bool g_shootQueued = false;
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

void drawHud(int width, int height) {
  g_overlay.clear();
  const float w = static_cast<float>(width);
  const float h = static_cast<float>(height);
  const float cx = w * 0.5f, cy = h * 0.5f;
  char line[192];

  // Crosshair: four thin accent ticks, no dot (the site's rail crosshair).
  const float gap = 5.0f, len = 9.0f, t = 2.0f;
  const float cross[4] = {kAccent[0], kAccent[1], kAccent[2], 0.92f};
  pushQuad(g_overlay, cx - gap - len, cy - t * 0.5f, len, t, cross);
  pushQuad(g_overlay, cx + gap, cy - t * 0.5f, len, t, cross);
  pushQuad(g_overlay, cx - t * 0.5f, cy - gap - len, t, len, cross);
  pushQuad(g_overlay, cx - t * 0.5f, cy + gap, t, len, cross);

  // Top-left: map + perf.
  const Arena& arena = g_game.currentArena();
  addPanel(g_overlay, 20.0f, 20.0f, 300.0f, 74.0f);
  pushQuad(g_overlay, 20.0f, 20.0f, 3.0f, 74.0f, cross);
  addText(g_overlay, arena.label, 34.0f, 30.0f, 3.0f, kText);
  std::snprintf(line, sizeof(line), "%d FPS", g_fps);
  addText(g_overlay, line, 34.0f, 56.0f, 2.0f, kDim);
  std::snprintf(line, sizeof(line), "%s", g_game.player.sliding() ? "SLIDING" : (g_game.player.onGround ? "GROUNDED" : "AIRBORNE"));
  addText(g_overlay, line, 34.0f, 74.0f, 2.0f, kAccent);

  // Top-right: sandbox tag.
  const char* mode = "SANDBOX";
  const float tagW = textWidth(mode, 2.0f) + 26.0f;
  addPanel(g_overlay, w - 20.0f - tagW, 20.0f, tagW, 30.0f);
  addText(g_overlay, mode, w - 20.0f - tagW + 13.0f, 28.0f, 2.0f, kAccent);

  // Bottom-left: speed readout.
  const float speed = std::hypot(g_game.player.vel.x, g_game.player.vel.z);
  std::snprintf(line, sizeof(line), "%.1f", speed);
  addText(g_overlay, line, 24.0f, h - 84.0f, 6.0f, kText);
  const float numW = textWidth(line, 6.0f);
  addText(g_overlay, "M/S", 24.0f + numW + 8.0f, h - 62.0f, 2.0f, kDim);

  // Bottom-right: shot tally.
  std::snprintf(line, sizeof(line), "%d / %d", g_game.hits, g_game.shots);
  addText(g_overlay, line, w - 24.0f - textWidth(line, 3.0f), h - 66.0f, 3.0f, kText);
  addText(g_overlay, "HITS / SHOTS", w - 24.0f - textWidth("HITS / SHOTS", 2.0f), h - 40.0f, 2.0f,
          kDim);

  addTextCentered(g_overlay, "WASD MOVE   SPACE JUMP   SHIFT DASH   CTRL SLIDE   LMB FIRE", cx,
                  h - 26.0f, 2.0f, kDim, 0.9f);

  g_renderer.drawOverlay(g_overlay.data(), static_cast<int>(g_overlay.size()));
}

void drawMenu(int width, int height, double time) {
  g_overlay.clear();
  const float w = static_cast<float>(width);
  const float h = static_cast<float>(height);
  const float cx = w * 0.5f;

  const float veil[4] = {0.012f, 0.016f, 0.028f, 0.72f};
  pushQuad(g_overlay, 0.0f, 0.0f, w, h, veil);

  addTextCentered(g_overlay, "LINED", cx, 58.0f, 16.0f, kText);
  const float titleW = textWidth("LINED", 16.0f);
  const float glow[4] = {kAccent[0], kAccent[1], kAccent[2], 0.95f};
  pushQuad(g_overlay, cx - titleW * 0.5f, 186.0f, titleW, 3.0f, glow);
  addTextCentered(g_overlay, "NATIVE CLIENT", cx, 202.0f, 3.0f, kAccent);
  addTextCentered(g_overlay, "STAGE 1 - MOVEMENT + SHOOTING SANDBOX", cx, 230.0f, 2.0f, kDim);

  const int count = arenaCount();
  const float rowH = 38.0f;
  const float listTop = 278.0f;
  const float listW = 620.0f;
  const float listH = rowH * static_cast<float>(count) + 24.0f;
  addPanel(g_overlay, cx - listW * 0.5f, listTop - 12.0f, listW, listH);

  for (int i = 0; i < count; ++i) {
    const Arena& a = arenaAt(i);
    const bool selected = i == g_game.menuIndex;
    const float y = listTop + static_cast<float>(i) * rowH;

    if (selected) {
      const float bar[4] = {kAccent[0], kAccent[1], kAccent[2], 0.16f};
      pushQuad(g_overlay, cx - listW * 0.5f + 8.0f, y - 7.0f, listW - 16.0f, rowH - 6.0f, bar);
      pushQuad(g_overlay, cx - listW * 0.5f + 8.0f, y - 7.0f, 3.0f, rowH - 6.0f, glow);
    }

    addText(g_overlay, a.label, cx - listW * 0.5f + 30.0f, y, 3.0f, selected ? kText : kDim);
    if (a.theme) {
      char meta[160];
      const float spanX = a.maxX - a.minX;
      const float spanZ = a.maxZ - a.minZ;
      std::snprintf(meta, sizeof(meta), "%.0f X %.0f M   %d LIGHTS   %d SPAWNS", spanX, spanZ,
                    a.lightCount, a.spawnCount);
      const float faint[3] = {0.32f, 0.36f, 0.42f};
      addText(g_overlay, meta, cx + listW * 0.5f - 30.0f - textWidth(meta, 2.0f), y + 6.0f, 2.0f,
              selected ? kDim : faint);
    }
  }

  const float pulse = 0.6f + 0.4f * static_cast<float>(std::sin(time * 2.0));
  const float prompt[3] = {kAccent[0] * pulse, kAccent[1] * pulse, kAccent[2] * pulse};
  addTextCentered(g_overlay, "PRESS ENTER TO DEPLOY", cx, h - 84.0f, 3.0f, prompt);
  addTextCentered(g_overlay, "UP / DOWN SELECT     ESC QUIT", cx, h - 46.0f, 2.0f, kDim);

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
  for (const Tracer& t : g_game.tracers) {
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
    const Vec3 head = t.hit ? Vec3{1.0f, 0.72f, 0.32f} : Vec3{0.62f, 0.9f, 1.0f};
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
  if (g_game.playing()) drawTracers(eye);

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
        if (key == VK_RETURN) {
          g_game.menuConfirm();
          setCapture(true);
        }
      }
      return 0;
    }
    case WM_KEYUP: {
      const int key = static_cast<int>(wparam);
      if (key >= 0 && key < 256) g_keys[key] = false;
      return 0;
    }
    case WM_LBUTTONDOWN:
      if (g_game.playing()) g_shootQueued = true;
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
    g_jumpPressed = g_crouchPressed = g_dashPressed = g_boostPressed = false;

    if (g_shootQueued) {
      g_game.shoot();
      g_shootQueued = false;
    }

    g_game.update(static_cast<float>(dt), input);
    renderFrame(time);
  }

  setCapture(false);
  g_renderer.shutdown();
  DestroyWindow(g_hwnd);
  return 0;
}
