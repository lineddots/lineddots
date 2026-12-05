// Win32 host for the native Lined client: window, keyboard/mouse input, the
// frame loop, light selection and the HUD/menu drawn with the built-in font.
// Everything visual is generated in code — the app ships no HTML, CSS, JS,
// images or font files.
#include <windows.h>
#include <windowsx.h>

#include <cmath>
#include <cstdio>
#include <cstring>
#include <utility>
#include <vector>

#include "anticheat_win32.h"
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

// ── hud + menu ─────────────────────────────────────────────────────────────
// Both screens live in lined_ui.inc: the homepage deck styling, scaled to the
// window height. drawHud(int,int) and drawMenu(int,int,double) keep the
// signatures renderFrame() already calls.

#include "lined_ui.inc"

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
  HWND hwnd = CreateWindowEx(0, wc.lpszClassName, L"Lined", WS_OVERLAPPEDWINDOW,
                             CW_USEDEFAULT, CW_USEDEFAULT, rc.right - rc.left,
                             rc.bottom - rc.top, nullptr, nullptr, instance, nullptr);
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
    MessageBox(nullptr, L"Could not start Direct3D 11 on this machine.", L"Lined",
               MB_ICONERROR);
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
  bool guardStarted = false;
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

    // The game comes first: the guard is engaged only once a frame is on
    // screen, so its start-up checks (a Secure Boot dialog, say) can never be
    // what the player sees instead of the menu. It stays best effort — a
    // refusal is logged to LinedAnticheat.log and play continues.
    if (!guardStarted) {
      guardStarted = true;
      startAntiCheat();
    }
  }

  stopAntiCheat();
  setCapture(false);
  g_audio.shutdown();
  g_sfx.stopAll();
  g_renderer.shutdown();
  DestroyWindow(g_hwnd);
  return 0;
}
