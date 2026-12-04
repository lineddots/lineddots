// Direct3D 11 renderer for the native client.
//
// The world pass shades per-pixel in linear space the way the browser client
// does: per-slot albedo with procedural plate seams, sun + hemisphere + fill,
// the map's own coloured lights (nearest N per frame), distance fog, ACES tone
// mapping and sRGB output. A second pass draws the theme's sky dome as a
// direction-shaded fullscreen triangle (nebula + stars for space maps, gradient
// + sun disc for dusk), and a third draws HUD/menu quads in screen space.
#pragma once

#include <windows.h>

#include <d3d11.h>

#include "arena_data.h"
#include "lightset.h"
#include "math3d.h"
#include "vertex.h"

namespace lined {

class Renderer {
 public:
  static constexpr int kMaxLights = 24;

  bool init(HWND hwnd, int width, int height);
  void shutdown();

  bool resize(int width, int height);
  int width() const { return width_; }
  int height() const { return height_; }

  void beginFrame(const Theme& theme, float alpha = 1.0f);
  void endFrame();

  void setCamera(const Vec3& eye, const Vec3& forward, float fovYRad, float aspect);
  void setLights(const LightSample* lights, int count);

  void drawSky();
  void drawTriangles(const Vertex* verts, int count);
  void drawOverlay(const Vertex* verts, int count);

 private:
  struct FrameConstants {
    float viewProj[16];
    float camera[4];      // xyz eye, w exposure
    float sunDir[4];      // xyz toward the sun, w intensity
    float sunColor[4];
    float hemiSky[4];     // rgb, w intensity
    float hemiGround[4];
    float fillDir[4];
    float fillColor[4];
    float fogColor[4];    // rgb, w near
    float fogFar[4];      // x far
    float ambient[4];
    float skyTop[4];
    float skyHorizon[4];
    float skyMid[4];
    float skyGround[4];
    float skySun[4];      // rgb, w glow
    float skyNebA[4];
    float skyNebB[4];
    float skyNebC[4];
    float skyParams[4];   // mode, stars, sunSize, band
    float skyRight[4];
    float skyUp[4];
    float skyForward[4];
    float viewInfo[4];    // aspect, tanHalfFov, mode (0 world, 1 overlay), lights
    float slotBase[6][4];
    float slotSeam[6][4];
    float slotLine[6][4];
    float slotParams[6][4]; // tile, roughness, metalness
    float lightPos[kMaxLights][4];
    float lightColor[kMaxLights][4]; // rgb = colour × intensity, w = range
    float lightDir[kMaxLights][4];   // xyz cone axis, w = cos(angle) (0 = none)
  };

  bool createSwapChain(int width, int height);
  bool createDepth(int width, int height);
  bool createStates();
  bool createShaders();
  bool ensureVertexCapacity(int vertices);
  void buildConstants(FrameConstants& out, bool overlay) const;
  void uploadConstants(const FrameConstants& constants);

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
  ID3D11VertexShader* skyVs_ = nullptr;
  ID3D11PixelShader* skyPs_ = nullptr;
  ID3D11InputLayout* layout_ = nullptr;
  ID3D11Buffer* constant_ = nullptr;
  ID3D11Buffer* vertices_ = nullptr;
  int vertexCapacity_ = 0;

  ID3D11DepthStencilState* depthOn_ = nullptr;
  ID3D11DepthStencilState* depthOff_ = nullptr;
  ID3D11DepthStencilState* depthSky_ = nullptr;
  ID3D11RasterizerState* raster_ = nullptr;
  ID3D11BlendState* blend_ = nullptr;

  Theme theme_;
  Vec3 eye_;
  Vec3 forward_ = {0.0f, 0.0f, 1.0f};
  Mat4 viewProj_;
  Mat4 overlay_ = Mat4::identity();
  float aspect_ = 1.0f;
  float tanHalfFov_ = 0.7f;
  LightSample lights_[kMaxLights];
  int lightCount_ = 0;
};

} // namespace lined
