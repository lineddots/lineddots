// Immediate-mode UI geometry built in design code.
//
// The native client has no HTML or CSS: every panel, bar, crosshair and line of
// text in its HUD, menus, scoreboard and console is a quad generated here each
// frame. Coordinates are CSS-like: pixels, origin top-left, y down, so the
// layout code reads like the web client's UI. `Renderer::submitUi` uploads and
// draws the batch; this class never touches GL itself.
#pragma once

#include <string>
#include <vector>

#include "../core/math.hpp"

namespace lined {

struct UiVertex {
  float x = 0.0f, y = 0.0f;  // pixels, top-left origin
  float u = 0.0f, v = 0.0f;  // font atlas coordinates
  Color color;
};

class Ui {
 public:
  // The atlas baked by scripts/bake-native-font.py: 16 columns x 7 rows of
  // 8x16 cells (the last row's first cell is solid white for flat rects).
  static constexpr int kCellW = 8;
  static constexpr int kCellH = 16;
  static constexpr int kCols = 16;
  static constexpr int kRows = 7;
  static constexpr int kAtlasW = kCellW * kCols;
  static constexpr int kAtlasH = kCellH * kRows;
  static constexpr int kFirstChar = 32;
  static constexpr int kLastChar = 126;

  void begin(int width, int height);
  int width() const { return width_; }
  int height() const { return height_; }

  void rect(float x, float y, float w, float h, const Color& color);
  void frame(float x, float y, float w, float h, float thickness, const Color& color);
  void line(float x0, float y0, float x1, float y1, float thickness, const Color& color);
  void bar(float x, float y, float w, float h, float fraction, const Color& back, const Color& fill);
  void text(float x, float y, const std::string& line, const Color& color, float scale = 1.0f);
  void textCentered(float cx, float y, const std::string& line, const Color& color, float scale = 1.0f);
  // Text with a dark drop shadow behind it, for overlays on the 3D scene.
  void textShadowed(float x, float y, const std::string& line, const Color& color, float scale = 1.0f);
  void textShadowedCentered(float cx, float y, const std::string& line, const Color& color, float scale = 1.0f);
  float textWidth(const std::string& line, float scale = 1.0f) const;

  const std::vector<UiVertex>& vertices() const { return vertices_; }

 private:
  void addQuad(float x0, float y0, float x1, float y1, float u0, float v0, float u1, float v1, const Color& c);
  int width_ = 0;
  int height_ = 0;
  std::vector<UiVertex> vertices_;
};

}  // namespace lined
