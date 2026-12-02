// Platform window + input seam.
//
// The engine talks to this interface only; `window_glfw.cpp` is the desktop
// implementation (GLFW + an OpenGL 3.3 core context). A headless or dedicated
// server build can provide its own implementation without touching game code —
// the same split the web client uses to keep its simulation renderer-free.
#pragma once

#include <memory>
#include <string>

namespace lined {

struct WindowDesc {
  int width = 1600;
  int height = 900;
  std::string title = "Lined";
  bool vsync = true;
};

// Key codes match GLFW's stable values so the mapping below is readable.
namespace key {
enum {
  Space = 32,
  Equal = 61,
  Minus = 45,
  Esc = 256,
  Enter = 257,
  Tab = 258,
  Right = 262,
  Left = 263,
  Down = 264,
  Up = 265,
  A = 65,
  C = 67,
  D = 68,
  F = 70,
  G = 71,
  M = 77,
  Q = 81,
  R = 82,
  S = 83,
  W = 87,
  X = 88,
  Y = 89,
  LeftShift = 340,
  LeftControl = 341,
  LeftAlt = 342,
  F1 = 290,
  F3 = 292,
};
}  // namespace key

struct WindowInput {
  int width = 0;
  int height = 0;
  bool resized = false;
  bool focused = true;
  bool shouldClose = false;
  bool mouseCaptured = false;

  float mouseX = 0.0f;
  float mouseY = 0.0f;
  float mouseDX = 0.0f;  // accumulated this frame
  float mouseDY = 0.0f;
  float scrollY = 0.0f;
  bool mouseDown[3] = {false, false, false};
  bool mousePressed[3] = {false, false, false};
  bool keys[512] = {};
  bool keysPressed[512] = {};

  bool down(int keyCode) const { return keyCode >= 0 && keyCode < 512 && keys[keyCode]; }
  bool pressed(int keyCode) const { return keyCode >= 0 && keyCode < 512 && keysPressed[keyCode]; }

  // Clears one-frame state; the client calls this after consuming a frame.
  void newFrame() {
    mouseDX = mouseDY = scrollY = 0.0f;
    mousePressed[0] = mousePressed[1] = mousePressed[2] = false;
    for (bool& k : keysPressed) k = false;
    resized = false;
    shouldClose = false;
  }
};

class IWindow {
 public:
  virtual ~IWindow() = default;
  virtual bool create(const WindowDesc& desc, std::string& error) = 0;
  virtual void poll() = 0;
  virtual void swap() = 0;
  virtual void captureMouse(bool captured) = 0;
  virtual WindowInput& input() = 0;
  virtual const char* backend() const = 0;
};

std::unique_ptr<IWindow> createWindow();

}  // namespace lined
