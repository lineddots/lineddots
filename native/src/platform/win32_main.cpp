// Win32 host for the native Lined client: window, keyboard/mouse input, the
// frame loop, arena meshing and the HUD/menu text drawn with the built-in font.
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
#include "renderer.h"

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
bool g_captured = false;
int g_fps = 0;
int g_frames = 0;
double g_fpsTimer = 0.0;

std::vector<Vertex> g_world;
const Arena* g_worldArena = nullptr;
std::vector<Vertex> g_lines;
std::vector<Vertex> g_overlay;

LARGE_INTEGER g_freq;
LARGE_INTEGER g_last;

// ---------------------------------------------------------------- geometry --

void pushQuad(std::vector<Vertex>& out, const Vec3& a, const Vec3& b, const Vec3& c, const Vec3& d,
              float r, float g, float bl, float alpha) {
  const Vertex va = {a.x, a.y, a.z, r, g, bl, alpha};
  const Vertex vb = {b.x, b.y, b.z, r, g, bl, alpha};
  const Vertex vc = {c.x, c.y, c.z, r, g, bl, alpha};
  const Vertex vd = {d.x, d.y, d.z, r, g, bl, alpha};
  out.push_back(va);
  out.push_back(vb);
  out.push_back(vc);
  out.push_back(va);
  out.push_back(vc);
  out.push_back(vd);
}

void pushBox(std::vector<Vertex>& out, const Box& box, bool cap) {
  const float x0 = box.minX, x1 = box.maxX;
  const float y0 = box.minY, y1 = box.maxY;
  const float z0 = box.minZ, z1 = box.maxZ;

  // Palette: neutral shell with a per-tag accent so the arenas read as
  // separate places without any textures.
  float r = 0.34f, g = 0.36f, b = 0.42f;
  if (cap) {
    r = 0.16f;
    g = 0.17f;
    b = 0.21f;
  } else {
    unsigned hash = 2166136261u;
    const char* tag = arenaTagName(box.tag);
    for (const char* p = tag; *p; ++p) hash = (hash ^ static_cast<unsigned char>(*p)) * 16777619u;
    const float hue = static_cast<float>(hash % 360u) / 360.0f;
    const float accent[6] = {0.30f, 0.44f, 0.38f, 0.50f, 0.36f, 0.46f};
    const float base = accent[hash % 6u];
    r = base * (0.9f + 0.2f * hue);
    g = base * (0.95f + 0.1f * (1.0f - hue));
    b = base * (1.05f - 0.15f * hue);
  }

  auto shade = [&](float k) { return Vec3{r * k, g * k, b * k}; };

  const Vec3 top = shade(1.25f);
  pushQuad(out, {x0, y1, z1}, {x1, y1, z1}, {x1, y1, z0}, {x0, y1, z0}, top.x, top.y, top.z, 1.0f);

  const Vec3 bottom = shade(0.55f);
  pushQuad(out, {x0, y0, z0}, {x1, y0, z0}, {x1, y0, z1}, {x0, y0, z1}, bottom.x, bottom.y,
           bottom.z, 1.0f);

  const Vec3 sideX = shade(0.82f);
  pushQuad(out, {x1, y0, z1}, {x1, y1, z1}, {x1, y1, z0}, {x1, y0, z0}, sideX.x, sideX.y, sideX.z,
           1.0f);
  const Vec3 sideXn = shade(0.92f);
  pushQuad(out, {x0, y0, z0}, {x0, y1, z0}, {x0, y1, z1}, {x0, y0, z1}, sideXn.x, sideXn.y,
           sideXn.z, 1.0f);

  const Vec3 sideZ = shade(0.74f);
  pushQuad(out, {x0, y0, z1}, {x0, y1, z1}, {x1, y1, z1}, {x1, y0, z1}, sideZ.x, sideZ.y, sideZ.z,
           1.0f);
  const Vec3 sideZn = shade(0.86f);
  pushQuad(out, {x1, y0, z0}, {x1, y1, z0}, {x0, y1, z0}, {x0, y0, z0}, sideZn.x, sideZn.y,
           sideZn.z, 1.0f);
}

void buildWorld(const Arena& arena) {
  if (g_worldArena == &arena) return;
  g_worldArena = &arena;
  g_world.clear();
  g_world.reserve(static_cast<size_t>(arena.boxCount) * 36u);

  for (int i = 0; i < arena.boxCount; ++i) {
    const Box& box = arena.boxes[i];
    // Box 1 is the ceiling/cap slab; open-top arenas skip it so the sky shows.
    if (i == 1 && arena.openTop) continue;
    pushBox(g_world, box, i == 1);
  }

  // A faint outline of the playable footprint on the floor helps read movement.
  const float y = 0.03f;
  const float x0 = arena.minX + 1.0f, x1 = arena.maxX - 1.0f;
  const float z0 = arena.minZ + 1.0f, z1 = arena.maxZ - 1.0f;
  const float o = 0.9f;
  pushQuad(g_world, {x0, y, z0}, {x0, y, z0 + 0.15f}, {x1, y, z0 + 0.15f}, {x1, y, z0}, o, o, o,
           1.0f);
  pushQuad(g_world, {x0, y, z1 - 0.15f}, {x0, y, z1}, {x1, y, z1}, {x1, y, z1 - 0.15f}, o, o, o,
           1.0f);
  pushQuad(g_world, {x0, y, z0}, {x0 + 0.15f, y, z0}, {x0 + 0.15f, y, z1}, {x0, y, z1}, o, o, o,
           1.0f);
  pushQuad(g_world, {x1 - 0.15f, y, z0}, {x1, y, z0}, {x1, y, z1}, {x1 - 0.15f, y, z1}, o, o, o,
           1.0f);
}

// ------------------------------------------------------------------- text ---

void addText(std::vector<Vertex>& out, const char* text, float x, float y, float pixel, float r,
             float g, float b, float a) {
  static TextQuad quads[4096];
  const int n = layoutText(text, x, y, pixel, quads, 4096);
  if (n <= 0) return;
  for (int i = 0; i < n; ++i) {
    const TextQuad& q = quads[i];
    pushQuad(out, {q.x, q.y, 0}, {q.x + q.w, q.y, 0}, {q.x + q.w, q.y + q.h, 0}, {q.x, q.y + q.h, 0},
             r, g, b, a);
  }
}

void addRect(std::vector<Vertex>& out, float x, float y, float w, float h, float r, float g,
             float b, float a) {
  pushQuad(out, {x, y, 0}, {x + w, y, 0}, {x + w, y + h, 0}, {x, y + h, 0}, r, g, b, a);
}

void addTextCentered(std::vector<Vertex>& out, const char* text, float centerX, float y,
                     float pixel, float r, float g, float b, float a) {
  addText(out, text, centerX - textWidth(text, pixel) * 0.5f, y, pixel, r, g, b, a);
}

// --------------------------------------------------------------- overlays ---

void drawHud(int width, int height) {
  g_overlay.clear();
  const float w = static_cast<float>(width);
  const float h = static_cast<float>(height);

  // Crosshair.
  const float cx = w * 0.5f, cy = h * 0.5f;
  const float gap = 4.0f, len = 8.0f, thick = 2.0f;
  addRect(g_overlay, cx - gap - len, cy - thick * 0.5f, len, thick, 0.95f, 0.97f, 1.0f, 0.9f);
  addRect(g_overlay, cx + gap, cy - thick * 0.5f, len, thick, 0.95f, 0.97f, 1.0f, 0.9f);
  addRect(g_overlay, cx - thick * 0.5f, cy - gap - len, thick, len, 0.95f, 0.97f, 1.0f, 0.9f);
  addRect(g_overlay, cx - thick * 0.5f, cy + gap, thick, len, 0.95f, 0.97f, 1.0f, 0.9f);
  addRect(g_overlay, cx - 1.0f, cy - 1.0f, 2.0f, 2.0f, 0.95f, 0.97f, 1.0f, 0.9f);

  char line[160];
  const Arena& arena = g_game.currentArena();

  addRect(g_overlay, 12.0f, 12.0f, 336.0f, 96.0f, 0.03f, 0.04f, 0.06f, 0.55f);
  std::snprintf(line, sizeof(line), "%s", arena.label);
  addText(g_overlay, line, 22.0f, 20.0f, 3.0f, 0.95f, 0.97f, 1.0f, 1.0f);
  std::snprintf(line, sizeof(line), "%d FPS", g_fps);
  addText(g_overlay, line, 22.0f, 44.0f, 2.0f, 0.62f, 0.72f, 0.82f, 1.0f);
  std::snprintf(line, sizeof(line), "SPEED %.1f  POS %.0f %.0f %.0f", std::hypot(g_game.player.vel.x, g_game.player.vel.z),
                g_game.player.pos.x, g_game.player.pos.y, g_game.player.pos.z);
  addText(g_overlay, line, 22.0f, 60.0f, 2.0f, 0.62f, 0.72f, 0.82f, 1.0f);
  std::snprintf(line, sizeof(line), "%s", g_game.player.sliding ? "SLIDING" : (g_game.player.onGround ? "GROUND" : "AIR"));
  addText(g_overlay, line, 22.0f, 76.0f, 2.0f, 0.5f, 0.85f, 0.95f, 1.0f);

  std::snprintf(line, sizeof(line), "SHOTS %d   HITS %d", g_game.shots, g_game.hits);
  addText(g_overlay, line, w - 22.0f - textWidth(line, 2.0f), 20.0f, 2.0f, 0.9f, 0.92f, 0.95f,
          1.0f);

  addText(g_overlay, "WASD MOVE   SPACE JUMP   SHIFT SLIDE   MOUSE LOOK   LMB SHOOT   ESC MENU",
          22.0f, h - 26.0f, 2.0f, 0.55f, 0.62f, 0.72f, 1.0f);

  g_renderer.drawOverlay(g_overlay.data(), static_cast<int>(g_overlay.size()));
}

void drawMenu(int width, int height, double time) {
  g_overlay.clear();
  const float w = static_cast<float>(width);
  const float h = static_cast<float>(height);
  const float cx = w * 0.5f;

  addRect(g_overlay, 0.0f, 0.0f, w, h, 0.02f, 0.03f, 0.05f, 0.55f);

  addTextCentered(g_overlay, "LINED", cx, 64.0f, 11.0f, 0.96f, 0.98f, 1.0f, 1.0f);
  addTextCentered(g_overlay, "NATIVE CLIENT", cx, 158.0f, 3.0f, 0.45f, 0.78f, 0.92f, 1.0f);
  addTextCentered(g_overlay, "STAGE 1 - SANDBOX MOVEMENT AND SHOOTING", cx, 182.0f, 2.0f, 0.5f,
                  0.56f, 0.64f, 1.0f);

  const int count = arenaCount();
  const float rowH = 34.0f;
  const float listTop = 232.0f;
  const int visible = 10;
  const int first = (g_game.menuIndex / visible) * visible;
  const float listW = 520.0f;
  addRect(g_overlay, cx - listW * 0.5f, listTop - 14.0f, listW,
          rowH * static_cast<float>(count < visible ? count : visible) + 28.0f, 0.04f, 0.05f,
          0.08f, 0.72f);

  for (int i = 0; i < count && i < visible; ++i) {
    const int index = first + i;
    if (index >= count) break;
    const Arena& a = arenaAt(index);
    const bool selected = index == g_game.menuIndex;
    const float y = listTop + static_cast<float>(i) * rowH;
    if (selected) {
      addRect(g_overlay, cx - listW * 0.5f + 8.0f, y - 6.0f, listW - 16.0f, rowH - 6.0f, 0.12f,
              0.35f, 0.48f, 0.9f);
    }
    addText(g_overlay, a.label, cx - listW * 0.5f + 28.0f, y, 3.0f,
            selected ? 0.98f : 0.62f, selected ? 0.99f : 0.68f, 1.0f, 1.0f);
    char meta[96];
    std::snprintf(meta, sizeof(meta), "%d BOXES  %d SPAWNS", a.boxCount, a.spawnCount);
    addText(g_overlay, meta, cx + listW * 0.5f - 28.0f - textWidth(meta, 2.0f), y + 6.0f, 2.0f,
            selected ? 0.85f : 0.4f, selected ? 0.92f : 0.45f, selected ? 1.0f : 0.55f, 1.0f);
  }

  const float pulse = 0.55f + 0.45f * static_cast<float>(std::fabs(std::sin(time * 1.8)));
  addTextCentered(g_overlay, "PRESS ENTER TO PLAY", cx, listTop + rowH * 10.0f + 26.0f, 3.0f,
                  0.55f + 0.25f * pulse, 0.9f, 0.8f, 1.0f);
  addTextCentered(g_overlay, "UP / DOWN SELECT   ESC QUIT", cx, h - 40.0f, 2.0f, 0.5f, 0.56f, 0.64f,
                  1.0f);

  g_renderer.drawOverlay(g_overlay.data(), static_cast<int>(g_overlay.size()));
}

// --------------------------------------------------------------- capture ----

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

void drawTracers() {
  g_lines.clear();
  for (const Tracer& t : g_game.tracers) {
    if (t.live <= 0.0f) continue;
    const float a = t.live / Game::kTracerLife;
    const float r = t.hit ? 1.0f : 0.75f;
    const float g = t.hit ? 0.85f : 0.8f;
    const float b = t.hit ? 0.45f : 0.95f;
    const Vertex v0 = {t.a.x, t.a.y, t.a.z, r, g, b, a};
    const Vertex v1 = {t.b.x, t.b.y, t.b.z, r, g, b, a};
    g_lines.push_back(v0);
    g_lines.push_back(v1);
    if (t.hit) {
      // A small 3D cross marks where the shot landed.
      const float s = 0.06f + 0.1f * a;
      const Vertex c0 = {t.b.x - s, t.b.y, t.b.z, 1.0f, 0.95f, 0.7f, a};
      const Vertex c1 = {t.b.x + s, t.b.y, t.b.z, 1.0f, 0.95f, 0.7f, a};
      const Vertex c2 = {t.b.x, t.b.y - s, t.b.z, 1.0f, 0.95f, 0.7f, a};
      const Vertex c3 = {t.b.x, t.b.y + s, t.b.z, 1.0f, 0.95f, 0.7f, a};
      const Vertex c4 = {t.b.x, t.b.y, t.b.z - s, 1.0f, 0.95f, 0.7f, a};
      const Vertex c5 = {t.b.x, t.b.y, t.b.z + s, 1.0f, 0.95f, 0.7f, a};
      g_lines.push_back(c0);
      g_lines.push_back(c1);
      g_lines.push_back(c2);
      g_lines.push_back(c3);
      g_lines.push_back(c4);
      g_lines.push_back(c5);
    }
  }
  if (!g_lines.empty()) g_renderer.drawLines(g_lines.data(), static_cast<int>(g_lines.size()));
}

void renderFrame(double time) {
  const int w = g_renderer.width();
  const int h = g_renderer.height();
  if (w <= 0 || h <= 0) return;
  const float aspect = static_cast<float>(w) / static_cast<float>(h);

  if (g_game.playing()) {
    const Arena& arena = *g_game.arena;
    buildWorld(arena);
    g_renderer.beginFrame(0.055f, 0.065f, 0.085f);
    const Vec3 eye = playerEye(g_game.player);
    g_renderer.setCamera(eye, dirFromAngles(g_game.yaw, g_game.pitch), kFovY, aspect);
    g_renderer.drawTriangles(g_world.data(), static_cast<int>(g_world.size()));
    drawTracers();
    drawHud(w, h);
  } else {
    const Arena& arena = g_game.currentArena();
    buildWorld(arena);
    g_renderer.beginFrame(0.02f, 0.025f, 0.04f);
    const Vec3 center = {(arena.minX + arena.maxX) * 0.5f, arena.spawnY + 2.0f,
                         (arena.minZ + arena.maxZ) * 0.5f};
    const float radius = 0.5f * std::fmax(arena.maxX - arena.minX, arena.maxZ - arena.minZ) + 12.0f;
    const float angle = static_cast<float>(time) * 0.12f;
    const Vec3 eye = {center.x + std::cos(angle) * radius, center.y + radius * 0.55f,
                      center.z + std::sin(angle) * radius};
    g_renderer.setCamera(eye, normalize(center - eye), kFovY, aspect);
    g_renderer.drawTriangles(g_world.data(), static_cast<int>(g_world.size()));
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
      if (key >= 0 && key < 256) g_keys[key] = true;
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
                             CW_USEDEFAULT, CW_USEDEFAULT, rc.right - rc.left, rc.bottom - rc.top,
                             nullptr, nullptr, instance, nullptr);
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

    MoveInput input;
    input.forward = g_keys['W'] != 0;
    input.back = g_keys['S'] != 0;
    input.left = g_keys['A'] != 0;
    input.right = g_keys['D'] != 0;
    input.jump = g_keys[VK_SPACE] != 0;
    input.crouch = (g_keys[VK_SHIFT] != 0) || (g_keys[VK_CONTROL] != 0);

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
