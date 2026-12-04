#include "renderer.h"

#include <d3dcompiler.h>

#include <cstring>

namespace lined {
namespace {

// The two world-space shaders and the sky dome shader. Kept in one source so
// the constant-buffer layout is described once.
const char kShaderSource[] = R"(
cbuffer Frame : register(b0) {
  row_major float4x4 uViewProj;
  float4 uCamera;      // xyz eye, w exposure
  float4 uSunDir;      // xyz toward the sun, w intensity
  float4 uSunColor;
  float4 uHemiSky;     // rgb, w intensity
  float4 uHemiGround;
  float4 uFillDir;     // xyz, w intensity
  float4 uFillColor;
  float4 uFogColor;    // rgb, w near
  float4 uFogFar;      // x far
  float4 uAmbient;
  float4 uSkyTop;
  float4 uSkyHorizon;
  float4 uSkyMid;
  float4 uSkyGround;
  float4 uSkySun;      // rgb, w glow
  float4 uSkyNebA;
  float4 uSkyNebB;
  float4 uSkyNebC;
  float4 uSkyParams;   // x mode, y stars, z sunSize, w band
  float4 uSkyRight;
  float4 uSkyUp;
  float4 uSkyForward;
  float4 uViewInfo;    // x aspect, y tanHalfFov, z mode, w light count
  float4 uSlotBase[6];
  float4 uSlotSeam[6];
  float4 uSlotLine[6];
  float4 uSlotParams[6];
  float4 uLightPos[24];
  float4 uLightColor[24];
  float4 uLightDir[24];
};

struct VSIn {
  float3 pos : POSITION;
  float3 nrm : NORMAL;
  float4 col : COLOR0;
  float2 uv : TEXCOORD0;
  float slot : TEXCOORD1;
};

struct PSIn {
  float4 pos : SV_POSITION;
  float3 world : TEXCOORD0;
  float3 nrm : TEXCOORD1;
  float4 col : COLOR0;
  float2 uv : TEXCOORD2;
  float slot : TEXCOORD3;
};

PSIn VSMain(VSIn i) {
  PSIn o;
  o.pos = mul(float4(i.pos, 1.0), uViewProj);
  o.world = i.pos;
  o.nrm = i.nrm;
  o.col = i.col;
  o.uv = i.uv;
  o.slot = i.slot;
  return o;
}

float hash21(float2 p) {
  return frac(sin(dot(p, float2(127.1, 311.7))) * 43758.5453);
}

float vnoise(float2 p) {
  float2 i = floor(p);
  float2 f = frac(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + float2(1.0, 0.0));
  float c = hash21(i + float2(0.0, 1.0));
  float d = hash21(i + float2(1.0, 1.0));
  return lerp(lerp(a, b, f.x), lerp(c, d, f.x), f.y);
}

float fbm(float2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; ++i) {
    s += a * vnoise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}

float3 aces(float3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return saturate((x * (a * x + b)) / (x * (c * x + d) + e));
}

float3 display(float3 hdr) {
  return pow(aces(hdr * uCamera.w), 1.0 / 2.2);
}

float4 PSMain(PSIn i) : SV_Target {
  const bool lit = (length(i.nrm) > 0.5) && (i.slot >= 0.0);

  // The HUD/menu pass: authored colours, straight out (they are already
  // display values and the target is UNORM), no lighting, fog or tonemap.
  if (uViewInfo.z > 0.5) {
    return i.col;
  }

  // Emissive geometry (fixture strips, floor paint, skyline beacons): flat
  // colour, no lighting or fog, pushed bright so it reads as a light source.
  if (!lit) {
    return float4(display(i.col.rgb * 1.6), 1.0);
  }

  int slot = clamp((int)i.slot, 0, 5);
  float3 base = uSlotBase[slot].rgb;
  float3 seamCol = uSlotSeam[slot].rgb;
  float3 lineCol = uSlotLine[slot].rgb;

  // Procedural plates: the recipes bake 2x2 panels per texture tile with a
  // hairline inset and a lit bevel, so the same pattern is rebuilt here from
  // the sampled colours (no texture files in the exe).
  float2 uv = i.uv * 2.0;
  float2 f = frac(uv);
  float2 e = min(f, 1.0 - f);
  float edge = min(e.x, e.y);
  float plate = smoothstep(0.02, 0.095, edge);
  float bevel = smoothstep(0.095, 0.125, edge) * (1.0 - smoothstep(0.125, 0.20, edge));

  float3 albedo = lerp(seamCol, base, plate);
  albedo = lerp(albedo, lineCol, bevel * 0.6);
  // Broad tonal variation (wear / dirt) so big surfaces read as material, not
  // as a flat shader colour. Low frequency on purpose: no per-pixel static.
  float2 toneUv = (abs(i.nrm.y) > 0.5) ? i.world.xz : (abs(i.nrm.x) > 0.5 ? i.world.zy : i.world.xy);
  albedo *= 0.90 + 0.16 * vnoise(toneUv * 0.35);

  float3 n = normalize(i.nrm);
  float3 V = normalize(uCamera.xyz - i.world);

  // The browser client's ambient/hemi terms come from a baked lightmap that
  // already includes bounce; a realtime renderer needs a larger constant.
  float3 lit3 = uAmbient.rgb * 3.0;
  lit3 += uHemiSky.rgb * (uHemiSky.w * 2.2 * saturate(n.y * 0.5 + 0.5));
  lit3 += uHemiGround.rgb * (uHemiSky.w * 2.2 * saturate(-n.y * 0.5 + 0.5));

  // Sun (uSunDir points toward the light).
  float3 sunL = normalize(uSunDir.xyz);
  float sunNdl = saturate(dot(n, sunL));
  lit3 += uSunColor.rgb * (uSunDir.w * sunNdl);

  // Broad cool fill from the opposite side, like the client's fill light.
  float3 fillL = normalize(uFillDir.xyz);
  lit3 += uFillColor.rgb * (uFillDir.w * saturate(dot(n, fillL)));

  // Coloured lamps. Intensity is folded into the colour on the CPU.
  int lightCount = (int)uViewInfo.w;
  for (int k = 0; k < 24; ++k) {
    if (k >= lightCount) break;
    float3 toLight = uLightPos[k].xyz - i.world;
    float dist = length(toLight);
    float range = max(uLightColor[k].w, 0.5);
    float att = saturate(1.0 - dist / range);
    att *= att;
    if (att <= 0.0) continue;
    float3 L = toLight / max(dist, 0.001);
    float cone = 1.0;
    float cosA = uLightDir[k].w;
    if (cosA > 0.0) {
      float cd = dot(-L, normalize(uLightDir[k].xyz));
      cone = saturate((cd - cosA) / max(1e-3, 1.0 - cosA));
      cone *= cone;
    }
    lit3 += uLightColor[k].rgb * (att * (saturate(dot(n, L)) * 0.85 + 0.15) * cone);
  }

  // The map's light values are authored for a Lambert BRDF, which three.js
  // scales by 1/PI. Same here, so albedo lands on the authored surface colour.
  float3 color = albedo * (lit3 * 0.31830988);

  // A little sun specular keeps the pale decks from looking chalky.
  float rough = clamp(uSlotParams[slot].y, 0.05, 1.0);
  float3 H = normalize(sunL + V);
  color += uSunColor.rgb * (uSunDir.w * pow(saturate(dot(n, H)), 48.0) * 0.1 * (1.0 - rough));

  // Distance fog, in the theme's own colour.
  float viewDist = length(uCamera.xyz - i.world);
  float fog = saturate((viewDist - uFogColor.w) / max(1.0, uFogFar.x - uFogColor.w));
  color = lerp(color, uFogColor.rgb, fog * fog * 0.92);

  return float4(display(color), 1.0);
}

// ── sky dome: one fullscreen triangle, shaded by view direction ──────────

struct SkyIn {
  float4 pos : SV_POSITION;
  float2 ndc : TEXCOORD0;
};

SkyIn VSSky(uint id : SV_VertexID) {
  SkyIn o;
  float2 p = float2((id << 1) & 2, id & 2);
  o.ndc = float2(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0);
  o.pos = float4(o.ndc, 1.0, 1.0);
  return o;
}

float4 PSSky(SkyIn i) : SV_Target {
  float2 ndc = i.ndc;
  float3 dir = normalize(uSkyForward.xyz
      + uSkyRight.xyz * (ndc.x * uViewInfo.y * uViewInfo.x)
      + uSkyUp.xyz * (ndc.y * uViewInfo.y));

  int mode = (int)uSkyParams.x;
  float e = dir.y;
  float3 col;

  if (mode == 2) {
    // space: deep violet void, fbm nebula, two star layers
    float t = saturate(e * 1.6 + 0.28);
    col = lerp(uSkyHorizon.rgb, uSkyTop.rgb, t);
    float2 g = dir.xz / (abs(e) + 0.35);
    float n1 = fbm(g * 1.6 + 4.0);
    float n2 = fbm(g * 3.1 - 7.0);
    float lane = smoothstep(0.35, 0.95, n1) * (1.0 - smoothstep(0.55, 1.0, n2));
    float haze = smoothstep(-0.15, 0.35, e); // thick dust near the horizon
    col += uSkyNebA.rgb * lane * 0.34 * haze;
    col += uSkyNebB.rgb * smoothstep(0.45, 1.0, n2) * 0.2 * haze;
    col += uSkyNebC.rgb * smoothstep(0.55, 1.0, fbm(g * 0.9 - 2.0)) * 0.16 * haze;
    col += uSkyMid.rgb * 0.3 * (1.0 - t);
  } else if (mode == 1) {
    // dusk: horizon → mid band → zenith, plus a sun disc and glow
    float band = smoothstep(-0.05, uSkyParams.w, e);
    col = lerp(uSkyHorizon.rgb, uSkyMid.rgb, band);
    col = lerp(col, uSkyTop.rgb, smoothstep(uSkyParams.w, 0.85, e));
    col += uSkySun.rgb * (pow(saturate(dot(dir, normalize(uSunDir.xyz))), 24.0) * uSkySun.w);
    float disc = smoothstep(cos(uSkyParams.z), cos(uSkyParams.z * 0.55), dot(dir, normalize(uSunDir.xyz)));
    col += uSkySun.rgb * disc * 1.4;
  } else if (mode == 3) {
    // night: navy gradient, sodium glow at the horizon, stars
    col = lerp(uSkyHorizon.rgb, uSkyTop.rgb, saturate(e * 1.5 + 0.1));
    col += uSkyMid.rgb * exp(-max(e, 0.0) * 9.0) * 0.7;
    col += uSkySun.rgb * exp(-max(e, 0.0) * 26.0) * 0.35;
  } else if (mode == 4) {
    col = uSkyTop.rgb;
  } else {
    // lab: clean vertical gradient
    col = lerp(uSkyHorizon.rgb, uSkyTop.rgb, saturate(e * 1.2 + 0.18));
  }

  if (uSkyParams.y > 0.0 && e > -0.02) {
    float2 sp = dir.xz * 320.0 / (abs(e) + 0.28);
    float cell = hash21(floor(sp));
    float s = step(0.9965, cell) * (0.45 + 0.55 * hash21(floor(sp) + 3.1));
    s *= smoothstep(-0.02, 0.25, e);
    // A soft dot instead of a single pixel.
    float2 f = frac(sp) - 0.5;
    s *= saturate(1.0 - dot(f, f) * 9.0);
    col += float3(s, s, s) * uSkyParams.y;
  }

  return float4(display(col), 1.0);
}
)";

template <typename T>
void release(T*& p) {
  if (p) {
    p->Release();
    p = nullptr;
  }
}

constexpr float kLightScale = 1.0f / 130.0f;

void setVec4(float out[4], float x, float y, float z, float w) {
  out[0] = x;
  out[1] = y;
  out[2] = z;
  out[3] = w;
}

} // namespace

bool Renderer::init(HWND hwnd, int width, int height) {
  hwnd_ = hwnd;
  if (!createSwapChain(width, height)) return false;
  if (!createStates()) return false;
  if (!createShaders()) return false;
  if (!ensureVertexCapacity(65536)) return false;

  D3D11_BUFFER_DESC cb = {};
  cb.ByteWidth = sizeof(FrameConstants);
  cb.Usage = D3D11_USAGE_DYNAMIC;
  cb.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
  cb.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
  return SUCCEEDED(device_->CreateBuffer(&cb, nullptr, &constant_));
}

bool Renderer::createShaders() {
  UINT flags = D3DCOMPILE_ENABLE_STRICTNESS | D3DCOMPILE_OPTIMIZATION_LEVEL3;
  ID3DBlob* vsBlob = nullptr;
  ID3DBlob* psBlob = nullptr;
  ID3DBlob* skyVsBlob = nullptr;
  ID3DBlob* skyPsBlob = nullptr;
  ID3DBlob* errors = nullptr;

  auto compile = [&](const char* entry, const char* target, ID3DBlob** out) {
    ID3DBlob* err = nullptr;
    HRESULT hr = D3DCompile(kShaderSource, sizeof(kShaderSource) - 1, "lined.hlsl", nullptr, nullptr,
                            entry, target, flags, 0, out, &err);
    if (FAILED(hr) && err) {
      OutputDebugStringA(static_cast<const char*>(err->GetBufferPointer()));
      err->Release();
    }
    return SUCCEEDED(hr);
  };

  bool ok = compile("VSMain", "vs_5_0", &vsBlob) && compile("PSMain", "ps_5_0", &psBlob) &&
            compile("VSSky", "vs_5_0", &skyVsBlob) && compile("PSSky", "ps_5_0", &skyPsBlob);

  if (ok) {
    ok = SUCCEEDED(device_->CreateVertexShader(vsBlob->GetBufferPointer(), vsBlob->GetBufferSize(),
                                               nullptr, &vs_));
  }
  if (ok) {
    ok = SUCCEEDED(device_->CreatePixelShader(psBlob->GetBufferPointer(), psBlob->GetBufferSize(),
                                              nullptr, &ps_));
  }
  if (ok) {
    ok = SUCCEEDED(device_->CreateVertexShader(skyVsBlob->GetBufferPointer(),
                                               skyVsBlob->GetBufferSize(), nullptr, &skyVs_));
  }
  if (ok) {
    ok = SUCCEEDED(device_->CreatePixelShader(skyPsBlob->GetBufferPointer(),
                                              skyPsBlob->GetBufferSize(), nullptr, &skyPs_));
  }
  if (ok) {
    const D3D11_INPUT_ELEMENT_DESC elems[] = {
        {"POSITION", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, 0, D3D11_INPUT_PER_VERTEX_DATA, 0},
        {"NORMAL", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, 12, D3D11_INPUT_PER_VERTEX_DATA, 0},
        {"COLOR", 0, DXGI_FORMAT_R32G32B32A32_FLOAT, 0, 24, D3D11_INPUT_PER_VERTEX_DATA, 0},
        {"TEXCOORD", 0, DXGI_FORMAT_R32G32_FLOAT, 0, 40, D3D11_INPUT_PER_VERTEX_DATA, 0},
        {"TEXCOORD", 1, DXGI_FORMAT_R32_FLOAT, 0, 48, D3D11_INPUT_PER_VERTEX_DATA, 0},
    };
    ok = SUCCEEDED(device_->CreateInputLayout(elems, 5, vsBlob->GetBufferPointer(),
                                              vsBlob->GetBufferSize(), &layout_));
  }

  release(vsBlob);
  release(psBlob);
  release(skyVsBlob);
  release(skyPsBlob);
  release(errors);
  return ok;
}

bool Renderer::createSwapChain(int width, int height) {
  DXGI_SWAP_CHAIN_DESC desc = {};
  desc.BufferCount = 1;
  desc.BufferDesc.Width = static_cast<UINT>(width);
  desc.BufferDesc.Height = static_cast<UINT>(height);
  desc.BufferDesc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
  desc.BufferDesc.RefreshRate.Numerator = 60;
  desc.BufferDesc.RefreshRate.Denominator = 1;
  desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
  desc.OutputWindow = hwnd_;
  desc.SampleDesc.Count = 1;
  desc.SampleDesc.Quality = 0;
  desc.Windowed = TRUE;
  desc.SwapEffect = DXGI_SWAP_EFFECT_DISCARD;

  const D3D_FEATURE_LEVEL levels[] = {D3D_FEATURE_LEVEL_11_0, D3D_FEATURE_LEVEL_10_1,
                                      D3D_FEATURE_LEVEL_10_0};
  D3D_FEATURE_LEVEL created = D3D_FEATURE_LEVEL_11_0;
  HRESULT hr = D3D11CreateDeviceAndSwapChain(
      nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT, levels, 3,
      D3D11_SDK_VERSION, &desc, &swap_, &device_, &created, &context_);
  if (FAILED(hr)) {
    // Fall back to WARP so the app still starts with no usable GPU driver
    // (RDP sessions, VMs, old laptops).
    release(swap_);
    release(device_);
    release(context_);
    hr = D3D11CreateDeviceAndSwapChain(
        nullptr, D3D_DRIVER_TYPE_WARP, nullptr, D3D11_CREATE_DEVICE_BGRA_SUPPORT, levels, 3,
        D3D11_SDK_VERSION, &desc, &swap_, &device_, &created, &context_);
    if (FAILED(hr)) return false;
  }

  ID3D11Texture2D* backBuffer = nullptr;
  hr = swap_->GetBuffer(0, __uuidof(ID3D11Texture2D), reinterpret_cast<void**>(&backBuffer));
  if (SUCCEEDED(hr)) hr = device_->CreateRenderTargetView(backBuffer, nullptr, &rtv_);
  release(backBuffer);
  if (FAILED(hr)) return false;

  width_ = width;
  height_ = height;
  return createDepth(width, height);
}

bool Renderer::createDepth(int width, int height) {
  release(dsv_);
  release(depthTex_);

  D3D11_TEXTURE2D_DESC desc = {};
  desc.Width = static_cast<UINT>(width);
  desc.Height = static_cast<UINT>(height);
  desc.MipLevels = 1;
  desc.ArraySize = 1;
  desc.Format = DXGI_FORMAT_D24_UNORM_S8_UINT;
  desc.SampleDesc.Count = 1;
  desc.Usage = D3D11_USAGE_DEFAULT;
  desc.BindFlags = D3D11_BIND_DEPTH_STENCIL;
  if (FAILED(device_->CreateTexture2D(&desc, nullptr, &depthTex_))) return false;
  return SUCCEEDED(device_->CreateDepthStencilView(depthTex_, nullptr, &dsv_));
}

bool Renderer::createStates() {
  D3D11_DEPTH_STENCIL_DESC depthOn = {};
  depthOn.DepthEnable = TRUE;
  depthOn.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ALL;
  depthOn.DepthFunc = D3D11_COMPARISON_LESS;
  if (FAILED(device_->CreateDepthStencilState(&depthOn, &depthOn_))) return false;

  D3D11_DEPTH_STENCIL_DESC depthOff = {};
  depthOff.DepthEnable = FALSE;
  depthOff.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ZERO;
  depthOff.DepthFunc = D3D11_COMPARISON_ALWAYS;
  if (FAILED(device_->CreateDepthStencilState(&depthOff, &depthOff_))) return false;
  depthSky_ = depthOff_;

  D3D11_RASTERIZER_DESC raster = {};
  raster.FillMode = D3D11_FILL_SOLID;
  raster.CullMode = D3D11_CULL_NONE;
  raster.FrontCounterClockwise = FALSE;
  raster.DepthClipEnable = TRUE;
  if (FAILED(device_->CreateRasterizerState(&raster, &raster_))) return false;

  D3D11_BLEND_DESC blend = {};
  blend.RenderTarget[0].BlendEnable = TRUE;
  blend.RenderTarget[0].SrcBlend = D3D11_BLEND_SRC_ALPHA;
  blend.RenderTarget[0].DestBlend = D3D11_BLEND_INV_SRC_ALPHA;
  blend.RenderTarget[0].BlendOp = D3D11_BLEND_OP_ADD;
  blend.RenderTarget[0].SrcBlendAlpha = D3D11_BLEND_ONE;
  blend.RenderTarget[0].DestBlendAlpha = D3D11_BLEND_INV_SRC_ALPHA;
  blend.RenderTarget[0].BlendOpAlpha = D3D11_BLEND_OP_ADD;
  blend.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
  return SUCCEEDED(device_->CreateBlendState(&blend, &blend_));
}

bool Renderer::resize(int width, int height) {
  if (!swap_ || width <= 0 || height <= 0) return false;
  if (width == width_ && height == height_) return true;

  ID3D11RenderTargetView* none[1] = {nullptr};
  context_->OMSetRenderTargets(1, none, nullptr);
  context_->Flush();
  release(rtv_);
  release(dsv_);
  release(depthTex_);

  if (FAILED(swap_->ResizeBuffers(0, static_cast<UINT>(width), static_cast<UINT>(height),
                                  DXGI_FORMAT_UNKNOWN, 0))) {
    return false;
  }
  ID3D11Texture2D* backBuffer = nullptr;
  HRESULT hr = swap_->GetBuffer(0, __uuidof(ID3D11Texture2D), reinterpret_cast<void**>(&backBuffer));
  if (SUCCEEDED(hr)) hr = device_->CreateRenderTargetView(backBuffer, nullptr, &rtv_);
  release(backBuffer);
  if (FAILED(hr)) return false;

  width_ = width;
  height_ = height;
  return createDepth(width, height);
}

bool Renderer::ensureVertexCapacity(int vertices) {
  if (vertices <= vertexCapacity_ && vertices_) return true;
  release(vertices_);
  const int capacity = vertices < 8192 ? 8192 : vertices;
  D3D11_BUFFER_DESC desc = {};
  desc.ByteWidth = static_cast<UINT>(capacity * sizeof(Vertex));
  desc.Usage = D3D11_USAGE_DYNAMIC;
  desc.BindFlags = D3D11_BIND_VERTEX_BUFFER;
  desc.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
  if (FAILED(device_->CreateBuffer(&desc, nullptr, &vertices_))) {
    vertexCapacity_ = 0;
    return false;
  }
  vertexCapacity_ = capacity;
  return true;
}

void Renderer::beginFrame(const Theme& theme, float alpha) {
  if (!context_) return;
  theme_ = theme;
  const float clear[4] = {theme.backgroundR, theme.backgroundG, theme.backgroundB, alpha};
  ID3D11RenderTargetView* rtvs[1] = {rtv_};
  context_->OMSetRenderTargets(1, rtvs, dsv_);
  context_->ClearRenderTargetView(rtv_, clear);
  if (dsv_) context_->ClearDepthStencilView(dsv_, D3D11_CLEAR_DEPTH | D3D11_CLEAR_STENCIL, 1.0f, 0);

  D3D11_VIEWPORT vp = {};
  vp.Width = static_cast<float>(width_);
  vp.Height = static_cast<float>(height_);
  vp.MinDepth = 0.0f;
  vp.MaxDepth = 1.0f;
  context_->RSSetViewports(1, &vp);
  context_->RSSetState(raster_);
  context_->OMSetBlendState(blend_, nullptr, 0xffffffff);
}

void Renderer::setCamera(const Vec3& eye, const Vec3& forward, float fovYRad, float aspect) {
  eye_ = eye;
  forward_ = normalize(forward);
  aspect_ = aspect > 0.01f ? aspect : 1.0f;
  tanHalfFov_ = std::tan(fovYRad * 0.5f);

  const Vec3 up = {0.0f, 1.0f, 0.0f};
  const Mat4 view = viewLh(eye, forward_, up);
  const Mat4 proj = perspectiveLh(fovYRad, aspect_, 0.06f, 600.0f);
  // Row-vector convention (p * view * proj), so the view is multiplied first.
  viewProj_ = view * proj;
  overlay_ = orthoLh(static_cast<float>(width_), static_cast<float>(height_));
}

void Renderer::setLights(const LightSample* lights, int count) {
  lightCount_ = 0;
  if (!lights) return;
  if (count > kMaxLights) count = kMaxLights;
  for (int i = 0; i < count; ++i) lights_[i] = lights[i];
  lightCount_ = count;
}

void Renderer::buildConstants(FrameConstants& c, bool overlay) const {
  std::memset(&c, 0, sizeof(c));
  const float* m = overlay ? overlay_.m : viewProj_.m;
  for (int i = 0; i < 16; ++i) c.viewProj[i] = m[i];

  setVec4(c.camera, eye_.x, eye_.y, eye_.z, theme_.exposure);
  setVec4(c.sunDir, theme_.sunX, theme_.sunY, theme_.sunZ, theme_.sunIntensity);
  setVec4(c.sunColor, theme_.sunR, theme_.sunG, theme_.sunB, 0.0f);
  setVec4(c.hemiSky, theme_.hemiSkyR, theme_.hemiSkyG, theme_.hemiSkyB, theme_.hemiIntensity);
  setVec4(c.hemiGround, theme_.hemiGroundR, theme_.hemiGroundG, theme_.hemiGroundB, 0.0f);
  setVec4(c.fillDir, theme_.fillX, theme_.fillY, theme_.fillZ, theme_.fillIntensity);
  setVec4(c.fillColor, theme_.fillR, theme_.fillG, theme_.fillB, 0.0f);
  setVec4(c.fogColor, theme_.fogR, theme_.fogG, theme_.fogB, theme_.fogNear);
  setVec4(c.fogFar, theme_.fogFar, 0.0f, 0.0f, 0.0f);
  setVec4(c.ambient, theme_.ambientR, theme_.ambientG, theme_.ambientB, 0.0f);

  const SkyStyle& sky = theme_.sky;
  setVec4(c.skyTop, sky.topR, sky.topG, sky.topB, 0.0f);
  setVec4(c.skyHorizon, sky.horizonR, sky.horizonG, sky.horizonB, 0.0f);
  setVec4(c.skyMid, sky.midR, sky.midG, sky.midB, 0.0f);
  setVec4(c.skyGround, sky.groundR, sky.groundG, sky.groundB, 0.0f);
  setVec4(c.skySun, sky.sunR, sky.sunG, sky.sunB, sky.sunGlow);
  setVec4(c.skyNebA, sky.nebulaR[0], sky.nebulaG[0], sky.nebulaB[0], 0.0f);
  setVec4(c.skyNebB, sky.nebulaR[1], sky.nebulaG[1], sky.nebulaB[1], 0.0f);
  setVec4(c.skyNebC, sky.nebulaR[2], sky.nebulaG[2], sky.nebulaB[2], 0.0f);
  setVec4(c.skyParams, static_cast<float>(sky.mode), sky.stars, sky.sunSize, sky.band);

  const Vec3 up = {0.0f, 1.0f, 0.0f};
  Vec3 right = cross(up, forward_);
  if (lengthSq(right) < 1e-8f) right = cross({0.0f, 0.0f, 1.0f}, forward_);
  right = normalize(right);
  const Vec3 camUp = cross(forward_, right);
  setVec4(c.skyRight, right.x, right.y, right.z, 0.0f);
  setVec4(c.skyUp, camUp.x, camUp.y, camUp.z, 0.0f);
  setVec4(c.skyForward, forward_.x, forward_.y, forward_.z, 0.0f);

  setVec4(c.viewInfo, aspect_, tanHalfFov_, overlay ? 1.0f : 0.0f, static_cast<float>(lightCount_));

  for (int s = 0; s < 6; ++s) {
    const SlotStyle& slot = theme_.slots[s];
    setVec4(c.slotBase[s], slot.baseR, slot.baseG, slot.baseB, 0.0f);
    setVec4(c.slotSeam[s], slot.seamR, slot.seamG, slot.seamB, 0.0f);
    setVec4(c.slotLine[s], slot.lineR, slot.lineG, slot.lineB, 0.0f);
    setVec4(c.slotParams[s], slot.tile, slot.roughness, slot.metalness, 0.0f);
  }

  for (int i = 0; i < lightCount_; ++i) {
    const LightSample& l = lights_[i];
    setVec4(c.lightPos[i], l.pos.x, l.pos.y, l.pos.z, 1.0f);
    setVec4(c.lightColor[i], l.color.x * l.intensity * kLightScale,
            l.color.y * l.intensity * kLightScale, l.color.z * l.intensity * kLightScale, l.range);
    const float cosA = l.spotAngle > 0.0f ? std::cos(l.spotAngle) : 0.0f;
    setVec4(c.lightDir[i], l.spotDir.x, l.spotDir.y, l.spotDir.z, cosA);
  }
}

void Renderer::uploadConstants(const FrameConstants& constants) {
  D3D11_MAPPED_SUBRESOURCE mapped = {};
  if (FAILED(context_->Map(constant_, 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) return;
  std::memcpy(mapped.pData, &constants, sizeof(FrameConstants));
  context_->Unmap(constant_, 0);
  context_->VSSetConstantBuffers(0, 1, &constant_);
  context_->PSSetConstantBuffers(0, 1, &constant_);
}

void Renderer::drawSky() {
  if (!skyVs_ || !skyPs_) return;
  FrameConstants constants;
  buildConstants(constants, false);
  uploadConstants(constants);

  ID3D11RenderTargetView* rtvs[1] = {rtv_};
  context_->OMSetRenderTargets(1, rtvs, nullptr);
  context_->OMSetDepthStencilState(depthSky_, 0);
  context_->IASetInputLayout(nullptr);
  context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
  context_->VSSetShader(skyVs_, nullptr, 0);
  context_->PSSetShader(skyPs_, nullptr, 0);
  context_->Draw(3, 0);
}

void Renderer::drawTriangles(const Vertex* verts, int count) {
  if (count <= 0 || !verts || !ensureVertexCapacity(count)) return;

  FrameConstants constants;
  buildConstants(constants, false);
  uploadConstants(constants);

  D3D11_MAPPED_SUBRESOURCE mapped = {};
  if (FAILED(context_->Map(vertices_, 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) return;
  std::memcpy(mapped.pData, verts, sizeof(Vertex) * static_cast<size_t>(count));
  context_->Unmap(vertices_, 0);

  ID3D11RenderTargetView* rtvs[1] = {rtv_};
  context_->OMSetRenderTargets(1, rtvs, dsv_);
  context_->OMSetDepthStencilState(depthOn_, 0);
  context_->IASetInputLayout(layout_);
  const UINT stride = sizeof(Vertex);
  const UINT offset = 0;
  context_->IASetVertexBuffers(0, 1, &vertices_, &stride, &offset);
  context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
  context_->VSSetShader(vs_, nullptr, 0);
  context_->PSSetShader(ps_, nullptr, 0);
  context_->Draw(static_cast<UINT>(count), 0);
}

void Renderer::drawOverlay(const Vertex* verts, int count) {
  if (count <= 0 || !verts || !ensureVertexCapacity(count)) return;

  FrameConstants constants;
  buildConstants(constants, true);
  uploadConstants(constants);

  D3D11_MAPPED_SUBRESOURCE mapped = {};
  if (FAILED(context_->Map(vertices_, 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) return;
  std::memcpy(mapped.pData, verts, sizeof(Vertex) * static_cast<size_t>(count));
  context_->Unmap(vertices_, 0);

  ID3D11RenderTargetView* rtvs[1] = {rtv_};
  context_->OMSetRenderTargets(1, rtvs, nullptr);
  context_->OMSetDepthStencilState(depthOff_, 0);
  context_->IASetInputLayout(layout_);
  const UINT stride = sizeof(Vertex);
  const UINT offset = 0;
  context_->IASetVertexBuffers(0, 1, &vertices_, &stride, &offset);
  context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
  context_->VSSetShader(vs_, nullptr, 0);
  context_->PSSetShader(ps_, nullptr, 0);
  context_->Draw(static_cast<UINT>(count), 0);
}

void Renderer::endFrame() {
  if (swap_) swap_->Present(1, 0);
}

void Renderer::shutdown() {
  release(blend_);
  release(raster_);
  depthSky_ = nullptr; // aliases depthOff_
  release(depthOff_);
  release(depthOn_);
  release(vertices_);
  release(constant_);
  release(layout_);
  release(skyPs_);
  release(skyVs_);
  release(ps_);
  release(vs_);
  release(dsv_);
  release(depthTex_);
  release(rtv_);
  release(swap_);
  release(context_);
  release(device_);
  vertexCapacity_ = 0;
  width_ = 0;
  height_ = 0;
}

} // namespace lined
