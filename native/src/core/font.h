// A 5x7 bitmap font baked into the app, so the native client ships no font
// files and needs no text stack. Glyphs are emitted as screen-space quads with
// horizontal runs merged, ready for the renderer's 2D pipeline.
#pragma once

namespace lined {

// 5 columns x 7 rows per glyph, uppercase only (lowercase is folded).
bool glyphRows(char c, unsigned char out[7]);

// One lit rectangle in HUD pixels.
struct TextQuad {
  float x, y, w, h;
};

// Width of `text` at `pixel` size (glyph 5 px + 1 px spacing).
float textWidth(const char* text, float pixel);

// Writes up to maxQuads rectangles for `text` starting at (x, y) (top-left) and
// returns how many were written. Returns -1 if the output would overflow.
int layoutText(const char* text, float x, float y, float pixel, TextQuad* out, int maxQuads);

} // namespace lined
