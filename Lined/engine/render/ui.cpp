#include "ui.hpp"

#include <algorithm>
#include <cmath>

namespace lined {

void Ui::begin(int width, int height) {
  width_ = width;
  height_ = height;
  vertices_.clear();
}

void Ui::addQuad(float x0, float y0, float x1, float y1, float u0, float v0, float u1, float v1, const Color& c) {
  const UiVertex a{x0, y0, u0, v0, c};
  const UiVertex b{x1, y0, u1, v0, c};
  const UiVertex d{x1, y1, u1, v1, c};
  const UiVertex e{x0, y1, u0, v1, c};
  vertices_.insert(vertices_.end(), {a, b, d, a, d, e});
}

void Ui::rect(float x, float y, float w, float h, const Color& color) {
  // Any point inside the atlas's white cell draws an untextured quad.
  const float u = (0.5f * kCellW) / static_cast<float>(kAtlasW);
  const float v = (6 * kCellH + 0.5f * kCellH) / static_cast<float>(kAtlasH);
  addQuad(x, y, x + w, y + h, u, v, u, v, color);
}

void Ui::frame(float x, float y, float w, float h, float thickness, const Color& color) {
  rect(x, y, w, thickness, color);
  rect(x, y + h - thickness, w, thickness, color);
  rect(x, y, thickness, h, color);
  rect(x + w - thickness, y, thickness, h, color);
}

void Ui::line(float x0, float y0, float x1, float y1, float thickness, const Color& color) {
  const float dx = x1 - x0;
  const float dy = y1 - y0;
  const float len = std::sqrt(dx * dx + dy * dy);
  if (len < 1e-4f) return;
  const float nx = -dy / len * thickness * 0.5f;
  const float ny = dx / len * thickness * 0.5f;
  const float u = (0.5f * kCellW) / static_cast<float>(kAtlasW);
  const float v = (6 * kCellH + 0.5f * kCellH) / static_cast<float>(kAtlasH);
  const UiVertex a{x0 + nx, y0 + ny, u, v, color};
  const UiVertex b{x1 + nx, y1 + ny, u, v, color};
  const UiVertex c{x1 - nx, y1 - ny, u, v, color};
  const UiVertex d{x0 - nx, y0 - ny, u, v, color};
  vertices_.insert(vertices_.end(), {a, b, c, a, c, d});
}

void Ui::bar(float x, float y, float w, float h, float fraction, const Color& back, const Color& fill) {
  rect(x, y, w, h, back);
  const float f = clampf(fraction, 0.0f, 1.0f);
  if (f > 0.0f) rect(x, y, w * f, h, fill);
}

static void glyphUv(char ch, float& u0, float& v0, float& u1, float& v1) {
  const int code = std::max(Ui::kFirstChar, std::min(Ui::kLastChar, static_cast<int>(static_cast<unsigned char>(ch))));
  const int index = code - Ui::kFirstChar;
  const int col = index % Ui::kCols;
  const int row = index / Ui::kCols;
  u0 = static_cast<float>(col * Ui::kCellW) / static_cast<float>(Ui::kAtlasW);
  v0 = static_cast<float>(row * Ui::kCellH) / static_cast<float>(Ui::kAtlasH);
  u1 = static_cast<float>(col * Ui::kCellW + Ui::kCellW) / static_cast<float>(Ui::kAtlasW);
  v1 = static_cast<float>(row * Ui::kCellH + Ui::kCellH) / static_cast<float>(Ui::kAtlasH);
}

float Ui::textWidth(const std::string& line, float scale) const {
  return static_cast<float>(line.size()) * static_cast<float>(kCellW) * scale;
}

void Ui::text(float x, float y, const std::string& line, const Color& color, float scale) {
  const float cw = static_cast<float>(kCellW) * scale;
  const float chh = static_cast<float>(kCellH) * scale;
  float cursor = x;
  for (const char raw : line) {
    if (raw != ' ') {
      float u0 = 0.0f, v0 = 0.0f, u1 = 0.0f, v1 = 0.0f;
      glyphUv(raw, u0, v0, u1, v1);
      addQuad(cursor, y, cursor + cw, y + chh, u0, v0, u1, v1, color);
    }
    cursor += cw;
  }
}

void Ui::textCentered(float cx, float y, const std::string& line, const Color& color, float scale) {
  text(cx - textWidth(line, scale) * 0.5f, y, line, color, scale);
}

void Ui::textShadowed(float x, float y, const std::string& line, const Color& color, float scale) {
  text(x + scale, y + scale, line, Color(0.0f, 0.0f, 0.0f, color.a * 0.75f), scale);
  text(x, y, line, color, scale);
}

void Ui::textShadowedCentered(float cx, float y, const std::string& line, const Color& color, float scale) {
  const float x = cx - textWidth(line, scale) * 0.5f;
  textShadowed(x, y, line, color, scale);
}

}  // namespace lined
