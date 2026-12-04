#include "renderer.h"

#include <d3dcompiler.h>

#include <cstring>

namespace lined {
namespace {

const char kShaderSource[] = R"(
cbuffer Frame : register(b0) {
  row_major float4x4 uMvp;
};

struct VSIn {
  float3 pos : POSITION;
  float4 col : COLOR0;
};

struct PSIn {
  float4 pos : SV_POSITION;
  float4 col : COLOR0;
};

PSIn VSMain(VSIn input) {
  PSIn output;
  output.pos = mul(float4(input.pos, 1.0f), uMvp);
  output.col = input.col;
  return output;
}

float4 PSMain(PSIn input) : SV_Target {
  return input.col;
}
)";

template <typename T>
void release(T*& p) {
  if (p) {
    p->Release();
    p = nullptr;
  }
}

} // namespace

bool Renderer::init(HWND hwnd, int width, int height) {
  hwnd_ = hwnd;
  if (!createSwapChain(width, height)) return false;
  if (!createStates()) return false;
  if (!ensureVertexCapacity(16384)) return false;

  ID3DBlob* vsBlob = nullptr;
  ID3DBlob* psBlob = nullptr;
  ID3DBlob* errors = nullptr;
  UINT flags = D3DCOMPILE_ENABLE_STRICTNESS | D3DCOMPILE_OPTIMIZATION_LEVEL3;
  HRESULT hr = D3DCompile(kShaderSource, sizeof(kShaderSource) - 1, "lined.hlsl", nullptr,
                          nullptr, "VSMain", "vs_5_0", flags, 0, &vsBlob, &errors);
  if (FAILED(hr)) {
    if (errors) {
      OutputDebugStringA(static_cast<const char*>(errors->GetBufferPointer()));
      errors->Release();
    }
    release(vsBlob);
    return false;
  }
  release(errors);

  hr = D3DCompile(kShaderSource, sizeof(kShaderSource) - 1, "lined.hlsl", nullptr, nullptr,
                  "PSMain", "ps_5_0", flags, 0, &psBlob, &errors);
  if (FAILED(hr)) {
    if (errors) {
      OutputDebugStringA(static_cast<const char*>(errors->GetBufferPointer()));
      errors->Release();
    }
    release(vsBlob);
    release(psBlob);
    return false;
  }
  release(errors);

  hr = device_->CreateVertexShader(vsBlob->GetBufferPointer(), vsBlob->GetBufferSize(), nullptr, &vs_);
  if (SUCCEEDED(hr)) {
    hr = device_->CreatePixelShader(psBlob->GetBufferPointer(), psBlob->GetBufferSize(), nullptr, &ps_);
  }
  if (SUCCEEDED(hr)) {
    const D3D11_INPUT_ELEMENT_DESC elems[] = {
        {"POSITION", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, 0, D3D11_INPUT_PER_VERTEX_DATA, 0},
        {"COLOR", 0, DXGI_FORMAT_R32G32B32A32_FLOAT, 0, 12, D3D11_INPUT_PER_VERTEX_DATA, 0},
    };
    hr = device_->CreateInputLayout(elems, 2, vsBlob->GetBufferPointer(), vsBlob->GetBufferSize(),
                                    &layout_);
  }
  release(vsBlob);
  release(psBlob);
  if (FAILED(hr)) return false;

  D3D11_BUFFER_DESC cb = {};
  cb.ByteWidth = sizeof(Mat4);
  cb.Usage = D3D11_USAGE_DYNAMIC;
  cb.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
  cb.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
  if (FAILED(device_->CreateBuffer(&cb, nullptr, &constant_))) return false;

  return true;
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
    // Fall back to WARP so the app still starts on machines with no usable GPU
    // driver (RDP sessions, VMs, old laptops).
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
  const int capacity = vertices < 4096 ? 4096 : vertices;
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

void Renderer::beginFrame(float r, float g, float b, float a) {
  if (!context_) return;
  const float clear[4] = {r, g, b, a};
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
  context_->IASetInputLayout(layout_);
  context_->VSSetShader(vs_, nullptr, 0);
  context_->PSSetShader(ps_, nullptr, 0);
  context_->VSSetConstantBuffers(0, 1, &constant_);
}

void Renderer::setCamera(const Vec3& eye, const Vec3& forward, float fovYRad, float aspect) {
  const Vec3 up = {0.0f, 1.0f, 0.0f};
  const Mat4 view = viewLh(eye, forward, up);
  const Mat4 proj = perspectiveLh(fovYRad, aspect > 0.01f ? aspect : 1.0f, 0.06f, 400.0f);
  mvp_ = proj * view; // row-vector: p * view * proj
  overlay_ = orthoLh(static_cast<float>(width_), static_cast<float>(height_));
}

void Renderer::endFrame() {
  if (swap_) swap_->Present(1, 0);
}

void Renderer::shutdown() {
  release(blend_);
  release(raster_);
  release(depthOff_);
  release(depthOn_);
  release(vertices_);
  release(constant_);
  release(layout_);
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

namespace {

bool submit(ID3D11DeviceContext* context, ID3D11Buffer* vb, ID3D11Buffer* cb, const Mat4& matrix,
            const Vertex* verts, int count, D3D11_PRIMITIVE_TOPOLOGY topology) {
  if (!context || !vb || !cb || !verts || count <= 0) return false;

  D3D11_MAPPED_SUBRESOURCE mapped = {};
  if (FAILED(context->Map(vb, 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) return false;
  std::memcpy(mapped.pData, verts, sizeof(Vertex) * static_cast<size_t>(count));
  context->Unmap(vb, 0);

  D3D11_MAPPED_SUBRESOURCE cbMapped = {};
  if (FAILED(context->Map(cb, 0, D3D11_MAP_WRITE_DISCARD, 0, &cbMapped))) return false;
  std::memcpy(cbMapped.pData, &matrix, sizeof(Mat4));
  context->Unmap(cb, 0);

  const UINT stride = sizeof(Vertex);
  const UINT offset = 0;
  context->IASetVertexBuffers(0, 1, &vb, &stride, &offset);
  context->IASetPrimitiveTopology(topology);
  context->Draw(static_cast<UINT>(count), 0);
  return true;
}

} // namespace

void Renderer::drawTriangles(const Vertex* verts, int count) {
  if (count <= 0 || !ensureVertexCapacity(count)) return;
  ID3D11RenderTargetView* rtvs[1] = {rtv_};
  context_->OMSetRenderTargets(1, rtvs, dsv_);
  context_->OMSetDepthStencilState(depthOn_, 0);
  submit(context_, vertices_, constant_, mvp_, verts, count, D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
}

void Renderer::drawLines(const Vertex* verts, int count) {
  if (count <= 0 || !ensureVertexCapacity(count)) return;
  ID3D11RenderTargetView* rtvs[1] = {rtv_};
  context_->OMSetRenderTargets(1, rtvs, dsv_);
  context_->OMSetDepthStencilState(depthOn_, 0);
  submit(context_, vertices_, constant_, mvp_, verts, count, D3D11_PRIMITIVE_TOPOLOGY_LINELIST);
}

void Renderer::drawOverlay(const Vertex* verts, int count) {
  if (count <= 0 || !ensureVertexCapacity(count)) return;
  ID3D11RenderTargetView* rtvs[1] = {rtv_};
  context_->OMSetRenderTargets(1, rtvs, nullptr);
  context_->OMSetDepthStencilState(depthOff_, 0);
  submit(context_, vertices_, constant_, overlay_, verts, count,
         D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
}

} // namespace lined
