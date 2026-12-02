// The native renderer: OpenGL 3.3 core, one dynamic vertex batch for the world
// and one for the UI.
//
// It is a thin drawing library, like the web client's Three.js layer: the game
// decides what exists (arena boxes, soldiers, beams) and calls these builders;
// the renderer never knows about the rules. Everything is lighting-free-ish flat
// shading (a sun + ambient + fog), deliberately readable rather than fancy.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "../core/data.hpp"
#include "../core/math.hpp"
#include "gl.hpp"
#include "ui.hpp"

namespace lined {

struct WorldVertex {
  Vec3 pos;
  Vec3 normal;
  Color color;
  float emissive = 0.0f;
};

struct Camera {
  Vec3 pos;
  float yaw = 0.0f;
  float pitch = 0.0f;
  float fovRad = 90.0f * kPi / 180.0f;
  Mat4 viewProj;

  void update(int width, int height);
  Vec3 forward() const;
  Vec3 right() const;
  Vec3 up() const;
  // Projects a world point to pixels (top-left origin). False when behind.
  bool project(const Vec3& world, int width, int height, float& sx, float& sy) const;
};

// The design-code sky: a vertical gradient plus a horizon haze and stars.
struct Sky {
  Color top = Color(0.03f, 0.05f, 0.10f);
  Color horizon = Color(0.09f, 0.18f, 0.27f);
  Color ground = Color(0.02f, 0.03f, 0.05f);
  Color accent = Color(0.36f, 0.88f, 1.0f);
};

class Renderer {
 public:
  bool init(std::string& error);
  void shutdown();

  void beginFrame(const Camera& camera, int width, int height, const Sky& sky);

  // ── World builders (queued; one draw call per batch) ─────────────────────
  void box(const Box& box, const Color& base, const Color& trim, bool drawCap, bool trimEdges);
  void grid(const Arena& arena, const Color& color, float spacing);
  void figure(const Vec3& feet, float radius, float height, const Color& body, const Color& visor,
              float alpha = 1.0f);
  void shadow(const Vec3& feet, float radius);
  void beam(const Vec3& a, const Vec3& b, const Color& core, const Color& glow, float coreRadius,
            float glowRadius, float alpha);
  void helix(const Vec3& a, const Vec3& b, float radius, float turnLength, const Color& color, float alpha);
  void impact(const Vec3& point, const Vec3& normal, const Color& color, float radius, float alpha);
  void submitWorld();

  // ── UI (2D geometry built by Ui) ─────────────────────────────────────────
  void submitUi(const Ui& ui);

  int worldTriangles() const { return worldTriangles_; }
  int uiTriangles() const { return uiTriangles_; }
  const char* backend() const { return gl::gpuName(); }

 private:
  void quad(std::vector<WorldVertex>& out, const Vec3& a, const Vec3& b, const Vec3& c, const Vec3& d,
            const Vec3& normal, const Color& color, float emissive);
  void drawBatch(gl::GLuint vao, gl::GLuint vbo, const std::vector<WorldVertex>& verts, bool additive);

  gl::GLuint worldProgram_ = 0;
  gl::GLuint uiProgram_ = 0;
  gl::GLuint skyProgram_ = 0;
  gl::GLuint atlas_ = 0;
  gl::GLuint skyVao_ = 0;

  gl::GLuint worldVao_ = 0, worldVbo_ = 0;
  gl::GLuint addVao_ = 0, addVbo_ = 0;
  gl::GLuint uiVao_ = 0, uiVbo_ = 0;

  std::vector<WorldVertex> world_;
  std::vector<WorldVertex> additive_;
  int worldVertices_ = 0;
  int uiVertices_ = 0;
  int worldTriangles_ = 0;
  int uiTriangles_ = 0;

  Camera camera_;
  int width_ = 0;
  int height_ = 0;
};

}  // namespace lined
