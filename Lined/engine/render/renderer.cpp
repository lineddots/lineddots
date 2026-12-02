#include "renderer.hpp"

#include <algorithm>
#include <cmath>

#include "../core/log.hpp"
#include "font8x16.h"

namespace lined {
namespace {

const char* kWorldVs = R"(#version 330 core
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aColor;
layout(location = 3) in float aEmissive;
uniform mat4 uViewProj;
out vec3 vNormal;
out vec3 vWorld;
out vec3 vColor;
out float vEmissive;
void main() {
  vWorld = aPos;
  vNormal = aNormal;
  vColor = aColor;
  vEmissive = aEmissive;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
)";

const char* kWorldFs = R"(#version 330 core
in vec3 vNormal;
in vec3 vWorld;
in vec3 vColor;
in float vEmissive;
uniform vec3 uEye;
uniform vec3 uSunDir;
uniform vec3 uAmbient;
uniform vec3 uFogColor;
uniform float uFogStart;
uniform float uFogEnd;
uniform int uMode;  // 0 = opaque, 1 = additive
out vec4 fragColor;
void main() {
  if (uMode == 1) {
    fragColor = vec4(vColor * vEmissive, 1.0);
    return;
  }
  vec3 n = normalize(vNormal);
  float ndl = max(dot(n, uSunDir), 0.0);
  vec3 lit = vColor * (uAmbient + vec3(1.0, 0.97, 0.92) * ndl * 0.88);
  float dist = length(vWorld - uEye);
  float fog = clamp((dist - uFogStart) / max(uFogEnd - uFogStart, 1.0), 0.0, 1.0);
  lit = mix(lit, uFogColor, fog * 0.85);
  lit = mix(lit, vColor * 1.4, clamp(vEmissive, 0.0, 1.0));
  fragColor = vec4(lit, 1.0);
}
)";

const char* kUiVs = R"(#version 330 core
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aColor;
uniform vec2 uSize;
out vec2 vUv;
out vec4 vColor;
void main() {
  vUv = aUv;
  vColor = aColor;
  vec2 ndc = vec2(aPos.x / uSize.x * 2.0 - 1.0, 1.0 - aPos.y / uSize.y * 2.0);
  gl_Position = vec4(ndc, 0.0, 1.0);
}
)";

const char* kUiFs = R"(#version 330 core
in vec2 vUv;
in vec4 vColor;
uniform sampler2D uAtlas;
out vec4 fragColor;
void main() {
  float coverage = texture(uAtlas, vUv).r;
  float a = vColor.a * coverage;
  if (a <= 0.001) discard;
  fragColor = vec4(vColor.rgb, a);
}
)";

const char* kSkyVs = R"(#version 330 core
out vec2 vUv;
void main() {
  vec2 verts[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  vec2 p = verts[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
)";

const char* kSkyFs = R"(#version 330 core
in vec2 vUv;
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uAccent;
out vec4 fragColor;
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
void main() {
  float h = vUv.y;
  vec3 c = mix(uHorizon, uTop, smoothstep(0.55, 1.0, h));
  c = mix(uGround, c, smoothstep(0.40, 0.52, h));
  vec2 cell = floor(vUv * vec2(820.0, 460.0));
  float star = step(0.9982, hash(cell)) * smoothstep(0.52, 0.8, h) * 0.85;
  float twinkle = 0.7 + 0.3 * sin(hash(cell + 7.0) * 40.0);
  c += vec3(star * twinkle);
  c += uAccent * 0.07 * exp(-pow((h - 0.47) * 16.0, 2.0));
  fragColor = vec4(c, 1.0);
}
)";

}  // namespace

void Camera::update(int width, int height) {
  const float aspect = height > 0 ? static_cast<float>(width) / static_cast<float>(height) : 1.0f;
  const Mat4 projection = Mat4::perspective(fovRad, aspect, 0.05f, 600.0f);
  const Mat4 view = Mat4::lookAt(pos, pos + forward(), up());
  viewProj = projection * view;
}

Vec3 Camera::forward() const {
  const float cp = std::cos(pitch);
  return {-std::sin(yaw) * cp, std::sin(pitch), -std::cos(yaw) * cp};
}

Vec3 Camera::right() const { return {std::cos(yaw), 0.0f, -std::sin(yaw)}; }

Vec3 Camera::up() const {
  const Vec3 f = forward();
  const Vec3 r = right();
  return normalize(cross(r, f));
}

bool Camera::project(const Vec3& world, int width, int height, float& sx, float& sy) const {
  float clip[4] = {};
  viewProj.transformPoint(world, clip);
  if (clip[3] <= 0.0001f) return false;
  const float nx = clip[0] / clip[3];
  const float ny = clip[1] / clip[3];
  sx = (nx * 0.5f + 0.5f) * static_cast<float>(width);
  sy = (0.5f - ny * 0.5f) * static_cast<float>(height);
  return true;
}

bool Renderer::init(std::string& error) {
  worldProgram_ = gl::buildProgram(kWorldVs, kWorldFs, error);
  if (!worldProgram_) return false;
  uiProgram_ = gl::buildProgram(kUiVs, kUiFs, error);
  if (!uiProgram_) return false;
  skyProgram_ = gl::buildProgram(kSkyVs, kSkyFs, error);
  if (!skyProgram_) return false;

  // The baked 8x16 font atlas plus a solid-white cell in its last row.
  std::vector<unsigned char> atlas(Ui::kAtlasW * Ui::kAtlasH, 0);
  for (int i = 0; i <= Ui::kLastChar - Ui::kFirstChar; ++i) {
    const int col = i % Ui::kCols;
    const int row = i / Ui::kCols;
    for (int y = 0; y < Ui::kCellH; ++y) {
      const int dstY = row * Ui::kCellH + y;
      const int dstX = col * Ui::kCellW;
      for (int x = 0; x < Ui::kCellW; ++x) {
        const unsigned char bits = kLinedFont[i][y];
        atlas[static_cast<size_t>(dstY) * Ui::kAtlasW + dstX + x] = (bits & (0x80 >> x)) ? 255 : 0;
      }
    }
  }
  for (int y = 6 * Ui::kCellH; y < Ui::kAtlasH; ++y) {
    for (int x = 0; x < Ui::kAtlasW; ++x) atlas[static_cast<size_t>(y) * Ui::kAtlasW + x] = 255;
  }

  gl::PixelStorei(gl::GL_UNPACK_ALIGNMENT, 1);
  gl::GenTextures(1, &atlas_);
  gl::BindTexture(gl::GL_TEXTURE_2D, atlas_);
  gl::TexImage2D(gl::GL_TEXTURE_2D, 0, gl::GL_R8, Ui::kAtlasW, Ui::kAtlasH, 0, gl::GL_RED,
                 gl::GL_UNSIGNED_BYTE, atlas.data());
  gl::TexParameteri(gl::GL_TEXTURE_2D, gl::GL_TEXTURE_MIN_FILTER, gl::GL_NEAREST);
  gl::TexParameteri(gl::GL_TEXTURE_2D, gl::GL_TEXTURE_MAG_FILTER, gl::GL_NEAREST);
  gl::TexParameteri(gl::GL_TEXTURE_2D, gl::GL_TEXTURE_WRAP_S, gl::GL_CLAMP_TO_EDGE);
  gl::TexParameteri(gl::GL_TEXTURE_2D, gl::GL_TEXTURE_WRAP_T, gl::GL_CLAMP_TO_EDGE);

  const auto makeVao = [](gl::GLuint& vao, gl::GLuint& vbo, int strideBytes, bool uiLayout) {
    gl::GenVertexArrays(1, &vao);
    gl::GenBuffers(1, &vbo);
    gl::BindVertexArray(vao);
    gl::BindBuffer(gl::GL_ARRAY_BUFFER, vbo);
    if (uiLayout) {
      gl::EnableVertexAttribArray(0);
      gl::VertexAttribPointer(0, 2, gl::GL_FLOAT, gl::GL_FALSE, strideBytes, reinterpret_cast<void*>(0));
      gl::EnableVertexAttribArray(1);
      gl::VertexAttribPointer(1, 2, gl::GL_FLOAT, gl::GL_FALSE, strideBytes, reinterpret_cast<void*>(8));
      gl::EnableVertexAttribArray(2);
      gl::VertexAttribPointer(2, 4, gl::GL_FLOAT, gl::GL_FALSE, strideBytes, reinterpret_cast<void*>(16));
    } else {
      gl::EnableVertexAttribArray(0);
      gl::VertexAttribPointer(0, 3, gl::GL_FLOAT, gl::GL_FALSE, strideBytes, reinterpret_cast<void*>(0));
      gl::EnableVertexAttribArray(1);
      gl::VertexAttribPointer(1, 3, gl::GL_FLOAT, gl::GL_FALSE, strideBytes, reinterpret_cast<void*>(12));
      gl::EnableVertexAttribArray(2);
      gl::VertexAttribPointer(2, 3, gl::GL_FLOAT, gl::GL_FALSE, strideBytes, reinterpret_cast<void*>(24));
      gl::EnableVertexAttribArray(3);
      gl::VertexAttribPointer(3, 1, gl::GL_FLOAT, gl::GL_FALSE, strideBytes, reinterpret_cast<void*>(36));
    }
    gl::BindVertexArray(0);
  };
  const int worldStride = sizeof(WorldVertex);
  makeVao(worldVao_, worldVbo_, worldStride, false);
  makeVao(addVao_, addVbo_, worldStride, false);
  makeVao(uiVao_, uiVbo_, sizeof(UiVertex), true);
  gl::GenVertexArrays(1, &skyVao_);

  gl::Enable(gl::GL_DEPTH_TEST);
  gl::DepthFunc(gl::GL_LEQUAL);
  gl::Enable(gl::GL_CULL_FACE);
  gl::CullFace(gl::GL_BACK);
  gl::BlendFunc(gl::GL_SRC_ALPHA, gl::GL_ONE_MINUS_SRC_ALPHA);
  LINED_INFO("renderer up: %s / %s", gl::gpuName(), gl::gpuVersion());
  return true;
}

void Renderer::shutdown() {
  if (worldVbo_) gl::DeleteBuffers(1, &worldVbo_);
  if (addVbo_) gl::DeleteBuffers(1, &addVbo_);
  if (uiVbo_) gl::DeleteBuffers(1, &uiVbo_);
  if (worldVao_) gl::DeleteVertexArrays(1, &worldVao_);
  if (addVao_) gl::DeleteVertexArrays(1, &addVao_);
  if (uiVao_) gl::DeleteVertexArrays(1, &uiVao_);
  if (skyVao_) gl::DeleteVertexArrays(1, &skyVao_);
  if (atlas_) gl::DeleteTextures(1, &atlas_);
  if (worldProgram_) gl::DeleteProgram(worldProgram_);
  if (uiProgram_) gl::DeleteProgram(uiProgram_);
  if (skyProgram_) gl::DeleteProgram(skyProgram_);
  worldProgram_ = uiProgram_ = skyProgram_ = 0;
}

void Renderer::beginFrame(const Camera& camera, int width, int height, const Sky& sky) {
  camera_ = camera;
  width_ = width;
  height_ = height;
  world_.clear();
  additive_.clear();
  worldVertices_ = 0;
  uiVertices_ = 0;

  gl::Viewport(0, 0, width, height);
  gl::ClearColor(sky.ground.r, sky.ground.g, sky.ground.b, 1.0f);
  gl::Clear(gl::GL_COLOR_BUFFER_BIT | gl::GL_DEPTH_BUFFER_BIT);

  // Sky first: a fullscreen gradient behind everything.
  gl::Disable(gl::GL_DEPTH_TEST);
  gl::DepthMask(gl::GL_FALSE);
  gl::Disable(gl::GL_CULL_FACE);
  gl::UseProgram(skyProgram_);
  gl::Uniform3f(gl::GetUniformLocation(skyProgram_, "uTop"), sky.top.r, sky.top.g, sky.top.b);
  gl::Uniform3f(gl::GetUniformLocation(skyProgram_, "uHorizon"), sky.horizon.r, sky.horizon.g, sky.horizon.b);
  gl::Uniform3f(gl::GetUniformLocation(skyProgram_, "uGround"), sky.ground.r, sky.ground.g, sky.ground.b);
  gl::Uniform3f(gl::GetUniformLocation(skyProgram_, "uAccent"), sky.accent.r, sky.accent.g, sky.accent.b);
  gl::BindVertexArray(skyVao_);
  gl::DrawArrays(gl::GL_TRIANGLES, 0, 3);
  gl::BindVertexArray(0);
  gl::Enable(gl::GL_DEPTH_TEST);
  gl::DepthMask(gl::GL_TRUE);
  gl::Enable(gl::GL_CULL_FACE);
}

void Renderer::quad(std::vector<WorldVertex>& out, const Vec3& a, const Vec3& b, const Vec3& c, const Vec3& d,
                    const Vec3& normal, const Color& color, float emissive) {
  const WorldVertex va{a, normal, color, emissive};
  const WorldVertex vb{b, normal, color, emissive};
  const WorldVertex vc{c, normal, color, emissive};
  const WorldVertex vd{d, normal, color, emissive};
  out.insert(out.end(), {va, vb, vc, va, vc, vd});
}

void Renderer::box(const Box& b, const Color& base, const Color& trim, bool drawCap, bool trimEdges) {
  const Vec3& lo = b.min;
  const Vec3& hi = b.max;
  const Vec3 p000{lo.x, lo.y, lo.z}, p100{hi.x, lo.y, lo.z}, p110{hi.x, hi.y, lo.z}, p010{lo.x, hi.y, lo.z};
  const Vec3 p001{lo.x, lo.y, hi.z}, p101{hi.x, lo.y, hi.z}, p111{hi.x, hi.y, hi.z}, p011{lo.x, hi.y, hi.z};
  const bool cap = b.tag == "cap";
  if (drawCap || !cap) quad(world_, p010, p110, p111, p011, {0, 1, 0}, base, 0.0f);  // top
  quad(world_, p000, p001, p101, p100, {0, -1, 0}, base, 0.0f);                      // bottom
  quad(world_, p001, p011, p111, p101, {0, 0, 1}, base, 0.0f);                        // +z
  quad(world_, p100, p110, p010, p000, {0, 0, -1}, base, 0.0f);                       // -z
  quad(world_, p101, p111, p110, p100, {1, 0, 0}, base, 0.0f);                        // +x
  quad(world_, p000, p010, p011, p001, {-1, 0, 0}, base, 0.0f);                       // -x

  if (!trimEdges) return;
  // A bright edge light along the top rim: the engine's "designed" arena read.
  const float t = 0.045f;
  const float y = hi.y + 0.001f;
  quad(world_, {lo.x, y, lo.z - t}, {hi.x, y, lo.z - t}, {hi.x, y, lo.z + t}, {lo.x, y, lo.z + t}, {0, 1, 0},
       trim, 1.2f);
  quad(world_, {lo.x, y, hi.z - t}, {hi.x, y, hi.z - t}, {hi.x, y, hi.z + t}, {lo.x, y, hi.z + t}, {0, 1, 0},
       trim, 1.2f);
  quad(world_, {lo.x - t, y, lo.z}, {lo.x + t, y, lo.z}, {lo.x + t, y, hi.z}, {lo.x - t, y, hi.z}, {0, 1, 0},
       trim, 1.2f);
  quad(world_, {hi.x - t, y, lo.z}, {hi.x + t, y, lo.z}, {hi.x + t, y, hi.z}, {hi.x - t, y, hi.z}, {0, 1, 0},
       trim, 1.2f);
}

void Renderer::grid(const Arena& arena, const Color& color, float spacing) {
  const float y = arena.bounds.min.y + 1.0f + 0.008f;  // just above the floor slab
  const float t = 0.02f;
  for (float x = arena.bounds.min.x; x <= arena.bounds.max.x; x += spacing) {
    quad(world_, {x - t, y, arena.bounds.min.z}, {x + t, y, arena.bounds.min.z},
         {x + t, y, arena.bounds.max.z}, {x - t, y, arena.bounds.max.z}, {0, 1, 0}, color, 0.55f);
  }
  for (float z = arena.bounds.min.z; z <= arena.bounds.max.z; z += spacing) {
    quad(world_, {arena.bounds.min.x, y, z - t}, {arena.bounds.max.x, y, z - t},
         {arena.bounds.max.x, y, z + t}, {arena.bounds.min.x, y, z + t}, {0, 1, 0}, color, 0.55f);
  }
}

void Renderer::figure(const Vec3& feet, float radius, float height, const Color& body, const Color& visor,
                      float alpha) {
  (void)alpha;
  const float w = radius * 1.25f;
  const float bodyBottom = feet.y + height * 0.22f;
  const float bodyTop = feet.y + height * 0.82f;
  const float headBottom = bodyTop;
  const float headTop = feet.y + height;
  const Box torso{{feet.x - w, bodyBottom, feet.z - w * 0.62f},
                  {feet.x + w, bodyTop, feet.z + w * 0.62f}, "soldier"};
  const Box head{{feet.x - radius * 0.72f, headBottom, feet.z - radius * 0.72f},
                 {feet.x + radius * 0.72f, headTop, feet.z + radius * 0.72f}, "head"};
  const Color dark = body * 0.75f;
  box(torso, body, body * 1.3f, true, false);
  box(head, Color(body.r * 0.55f, body.g * 0.55f, body.b * 0.55f), visor, true, false);
  // Visor band: where the soldier looks, so aim direction reads at a distance.
  const float vy0 = headBottom + (headTop - headBottom) * 0.35f;
  const float vy1 = headBottom + (headTop - headBottom) * 0.58f;
  quad(world_, {feet.x - radius * 0.74f, vy0, feet.z - radius * 0.74f},
       {feet.x + radius * 0.74f, vy0, feet.z - radius * 0.74f},
       {feet.x + radius * 0.74f, vy1, feet.z - radius * 0.74f},
       {feet.x - radius * 0.74f, vy1, feet.z - radius * 0.74f}, {0, 0, -1}, visor, 0.2f);
  // Team/shadow-dark boots keep the silhouette grounded.
  const Box legs{{feet.x - radius * 0.62f, feet.y, feet.z - radius * 0.5f},
                 {feet.x + radius * 0.62f, bodyBottom, feet.z + radius * 0.5f}, "legs"};
  box(legs, dark, body, true, false);
}

void Renderer::shadow(const Vec3& feet, float radius) {
  const float y = feet.y + 0.012f;
  const Color c(0.0f, 0.0f, 0.0f, 1.0f);
  const float r = radius * 1.5f;
  quad(world_, {feet.x - r, y, feet.z}, {feet.x, y, feet.z - r}, {feet.x + r, y, feet.z}, {feet.x, y, feet.z + r},
       {0, 1, 0}, Color(0.02f, 0.03f, 0.05f, 1.0f), 0.0f);
  (void)c;
}

void Renderer::beam(const Vec3& a, const Vec3& b, const Color& core, const Color& glow, float coreRadius,
                    float glowRadius, float alpha) {
  const Vec3 axis = normalize(b - a);
  const float len = length(b - a);
  if (len < 0.05f) return;
  const Vec3 view = normalize(camera_.pos - a);
  Vec3 side = cross(axis, view);
  if (lengthSq(side) < 1e-6f) side = cross(axis, Vec3{0.0f, 1.0f, 0.0f});
  side = normalize(side);
  const auto ribbon = [&](float r, const Color& color, float intensity) {
    const Color c = color.withAlpha(1.0f);
    quad(additive_, a - side * r, a + side * r, b + side * r, b - side * r, view, c, intensity * alpha);
  };
  ribbon(glowRadius, glow, 1.6f);
  ribbon(coreRadius, core, 4.0f);
}

void Renderer::helix(const Vec3& a, const Vec3& b, float radius, float turnLength, const Color& color,
                     float alpha) {
  const Vec3 axis = b - a;
  const float len = length(axis);
  if (len < 0.05f || turnLength <= 0.01f) return;
  const Vec3 dir = axis / len;
  Vec3 u = cross(dir, Vec3{0.0f, 1.0f, 0.0f});
  if (lengthSq(u) < 1e-6f) u = cross(dir, Vec3{1.0f, 0.0f, 0.0f});
  u = normalize(u);
  const Vec3 v = cross(dir, u);
  constexpr int kSegments = 96;
  const float turns = len / turnLength;
  for (int i = 0; i < kSegments; ++i) {
    const float t0 = static_cast<float>(i) / kSegments;
    const float t1 = static_cast<float>(i + 1) / kSegments;
    const float a0 = t0 * turns * kTau;
    const float a1 = t1 * turns * kTau;
    const Vec3 p0 = a + dir * (len * t0) + (u * std::cos(a0) + v * std::sin(a0)) * radius;
    const Vec3 p1 = a + dir * (len * t1) + (u * std::cos(a1) + v * std::sin(a1)) * radius;
    const Vec3 view = normalize(camera_.pos - p0);
    Vec3 side = cross(p1 - p0, view);
    if (lengthSq(side) < 1e-8f) continue;
    side = normalize(side) * (radius * 0.22f);
    quad(additive_, p0 - side, p0 + side, p1 + side, p1 - side, view, color, 2.2f * alpha);
  }
}

void Renderer::impact(const Vec3& point, const Vec3& normal, const Color& color, float radius, float alpha) {
  Vec3 u = cross(normal, Vec3{0.0f, 1.0f, 0.0f});
  if (lengthSq(u) < 1e-6f) u = cross(normal, Vec3{1.0f, 0.0f, 0.0f});
  u = normalize(u);
  const Vec3 v = cross(normal, u);
  const Vec3 center = point + normal * 0.01f;
  constexpr int kSegments = 12;
  for (int i = 0; i < kSegments; ++i) {
    const float a0 = static_cast<float>(i) / kSegments * kTau;
    const float a1 = static_cast<float>(i + 1) / kSegments * kTau;
    const Vec3 inner0 = center + (u * std::cos(a0) + v * std::sin(a0)) * (radius * 0.45f);
    const Vec3 outer0 = center + (u * std::cos(a0) + v * std::sin(a0)) * radius;
    const Vec3 inner1 = center + (u * std::cos(a1) + v * std::sin(a1)) * (radius * 0.45f);
    const Vec3 outer1 = center + (u * std::cos(a1) + v * std::sin(a1)) * radius;
    quad(additive_, inner0, outer0, outer1, inner1, normal, color, 3.0f * alpha);
  }
}

void Renderer::drawBatch(gl::GLuint vao, gl::GLuint vbo, const std::vector<WorldVertex>& verts, bool additive) {
  if (verts.empty()) return;
  gl::UseProgram(worldProgram_);
  const Mat4& vp = camera_.viewProj;
  gl::UniformMatrix4fv(gl::GetUniformLocation(worldProgram_, "uViewProj"), 1, gl::GL_FALSE, vp.m);
  gl::Uniform3f(gl::GetUniformLocation(worldProgram_, "uEye"), camera_.pos.x, camera_.pos.y, camera_.pos.z);
  const Vec3 sun = normalize(Vec3{0.45f, 0.82f, 0.36f});
  gl::Uniform3f(gl::GetUniformLocation(worldProgram_, "uSunDir"), sun.x, sun.y, sun.z);
  gl::Uniform3f(gl::GetUniformLocation(worldProgram_, "uAmbient"), 0.42f, 0.48f, 0.58f);
  gl::Uniform3f(gl::GetUniformLocation(worldProgram_, "uFogColor"), 0.09f, 0.16f, 0.24f);
  gl::Uniform1f(gl::GetUniformLocation(worldProgram_, "uFogStart"), 55.0f);
  gl::Uniform1f(gl::GetUniformLocation(worldProgram_, "uFogEnd"), 260.0f);
  gl::Uniform1i(gl::GetUniformLocation(worldProgram_, "uMode"), additive ? 1 : 0);
  if (additive) gl::BlendFunc(gl::GL_ONE, gl::GL_ONE);
  gl::BindVertexArray(vao);
  gl::BindBuffer(gl::GL_ARRAY_BUFFER, vbo);
  gl::BufferData(gl::GL_ARRAY_BUFFER, static_cast<gl::GLsizeiptr>(verts.size() * sizeof(WorldVertex)),
                 verts.data(), gl::GL_DYNAMIC_DRAW);
  gl::DrawArrays(gl::GL_TRIANGLES, 0, static_cast<gl::GLsizei>(verts.size()));
  gl::BindVertexArray(0);
  if (additive) gl::BlendFunc(gl::GL_SRC_ALPHA, gl::GL_ONE_MINUS_SRC_ALPHA);
}

void Renderer::submitWorld() {
  gl::Enable(gl::GL_CULL_FACE);
  gl::DepthMask(gl::GL_TRUE);
  gl::Disable(gl::GL_BLEND);
  drawBatch(worldVao_, worldVbo_, world_, false);
  // Additive pass: beams and impacts over the scene, never occluding each other.
  gl::Disable(gl::GL_CULL_FACE);
  gl::DepthMask(gl::GL_FALSE);
  gl::Enable(gl::GL_BLEND);
  drawBatch(addVao_, addVbo_, additive_, true);
  gl::DepthMask(gl::GL_TRUE);
  gl::Disable(gl::GL_BLEND);
  gl::Enable(gl::GL_CULL_FACE);
  worldVertices_ = static_cast<int>(world_.size() + additive_.size());
  worldTriangles_ = worldVertices_ / 3;
}

void Renderer::submitUi(const Ui& ui) {
  const int count = static_cast<int>(ui.vertices().size());
  uiVertices_ = count;
  uiTriangles_ = count / 3;
  if (count == 0) return;
  gl::Disable(gl::GL_DEPTH_TEST);
  gl::DepthMask(gl::GL_FALSE);
  gl::Disable(gl::GL_CULL_FACE);
  gl::Enable(gl::GL_BLEND);
  gl::BlendFunc(gl::GL_SRC_ALPHA, gl::GL_ONE_MINUS_SRC_ALPHA);
  gl::UseProgram(uiProgram_);
  gl::Uniform2f(gl::GetUniformLocation(uiProgram_, "uSize"), static_cast<float>(width_),
                static_cast<float>(height_));
  gl::Uniform1i(gl::GetUniformLocation(uiProgram_, "uAtlas"), 0);
  gl::ActiveTexture(gl::GL_TEXTURE0);
  gl::BindTexture(gl::GL_TEXTURE_2D, atlas_);
  gl::BindVertexArray(uiVao_);
  gl::BindBuffer(gl::GL_ARRAY_BUFFER, uiVbo_);
  gl::BufferData(gl::GL_ARRAY_BUFFER, static_cast<gl::GLsizeiptr>(ui.vertices().size() * sizeof(UiVertex)),
                 ui.vertices().data(), gl::GL_STREAM_DRAW);
  gl::DrawArrays(gl::GL_TRIANGLES, 0, count);
  gl::BindVertexArray(0);
  gl::Enable(gl::GL_DEPTH_TEST);
  gl::DepthMask(gl::GL_TRUE);
  gl::Disable(gl::GL_BLEND);
}

}  // namespace lined
