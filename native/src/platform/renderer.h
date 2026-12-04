// Direct3D 11 renderer for the native client: one vertex-coloured pipeline,
// used for both the 3D arena (perspective, depth tested) and the HUD/menu
// (screen-space ortho, depth off, alpha blended). No external assets.
#pragma once

#include <windows.h>

#include <d3d11.h>

#include "math3d.h"

namespace lined {

struct Vertex {
  float x, y, z;
  float r, g, b, a;
};

class Renderer {
 public:
  bool init(HWND hwnd, int width, int height);
  void shutdown();

  bool resize(int width, int height);
  int width() const { return width_; }
  int height() const { return height_; }

  // Frame setup. Clears colour + depth to `clear`.
  void beginFrame(float r, float g, float b, float a = 1.0f);
  void setCamera(const Vec3& eye, const Vec3& forward, float fovYRad, float aspect);
  void endFrame();

  // World-space geometry (camera matrix).
  void drawTriangles(const Vertex* verts, int count);
  void drawLines(const Vertex* verts, int count);

  // Screen-space geometry in HUD pixels, (0,0) at the top-left.
  void drawOverlay(const Vertex* verts, int count);

 private:
  bool createSwapChain(int width, int height);
  bool createDepth(int width, int height);
  bool createStates();
  bool ensureVertexCapacity(int vertices);

  HWND hwnd_ = nullptr;
  int width_ = 0;
  int height_ = 0;

  ID3D11Device* device_ = nullptr;
  ID3D11DeviceContext* context_ = nullptr;
  IDXGISwapChain* swap_ = nullptr;
  ID3D11RenderTargetView* rtv_ = nullptr;
  ID3D11Texture2D* depthTex_ = nullptr;
  ID3D11DepthStencilView* dsv_ = nullptr;

  ID3D11VertexShader* vs_ = nullptr;
  ID3D11PixelShader* ps_ = nullptr;
  ID3D11InputLayout* layout_ = nullptr;
  ID3D11Buffer* constant_ = nullptr;
  ID3D11Buffer* vertices_ = nullptr;
  int vertexCapacity_ = 0;

  ID3D11DepthStencilState* depthOn_ = nullptr;
  ID3D11DepthStencilState* depthOff_ = nullptr;
  ID3D11RasterizerState* raster_ = nullptr;
  ID3D11BlendState* blend_ = nullptr;

  Mat4 mvp_;               // camera * projection, set per frame
  Mat4 overlay_;           // screen ortho, set per frame
};

} // namespace lined
