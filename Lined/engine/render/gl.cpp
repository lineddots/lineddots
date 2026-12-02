#include "gl.hpp"

#include <cstring>
#include <vector>

namespace lined::gl {

#define LINED_GL_DEFINE(type, name) type name = nullptr;
LINED_GL_FUNCTIONS(LINED_GL_DEFINE)
#undef LINED_GL_DEFINE

namespace {
std::string g_gpuName = "unknown";
std::string g_gpuVersion = "unknown";
}  // namespace

bool load(void* (*getProc)(const char*)) {
  if (!getProc) return false;
  bool ok = true;
  const auto loadOne = [&](const char* name, void** target) {
    *target = getProc(name);
    if (!*target) ok = false;
  };
#define LINED_GL_LOAD(type, name) loadOne("gl" #name, reinterpret_cast<void**>(&name));
  LINED_GL_FUNCTIONS(LINED_GL_LOAD)
#undef LINED_GL_LOAD
  if (!ok) return false;
  const auto text = [](GLenum key) -> std::string {
    const GLubyte* s = GetString(key);
    return s ? std::string(reinterpret_cast<const char*>(s)) : std::string("unknown");
  };
  g_gpuName = text(GL_RENDERER);
  g_gpuVersion = text(GL_VERSION);
  return true;
}

const char* gpuName() { return g_gpuName.c_str(); }
const char* gpuVersion() { return g_gpuVersion.c_str(); }

GLuint buildProgram(const char* vertexSource, const char* fragmentSource, std::string& error) {
  const auto compile = [&](GLenum type, const char* source) -> GLuint {
    const GLuint shader = CreateShader(type);
    ShaderSource(shader, 1, &source, nullptr);
    CompileShader(shader);
    GLint status = 0;
    GetShaderiv(shader, GL_COMPILE_STATUS, &status);
    if (!status) {
      char log[4096] = {};
      GLsizei length = 0;
      GetShaderInfoLog(shader, sizeof(log) - 1, &length, log);
      log[length] = '\0';
      error += "shader compile failed:\n";
      error += log;
      DeleteShader(shader);
      return 0;
    }
    return shader;
  };

  const GLuint vs = compile(GL_VERTEX_SHADER, vertexSource);
  if (!vs) return 0;
  const GLuint fs = compile(GL_FRAGMENT_SHADER, fragmentSource);
  if (!fs) {
    DeleteShader(vs);
    return 0;
  }
  const GLuint program = CreateProgram();
  AttachShader(program, vs);
  AttachShader(program, fs);
  LinkProgram(program);
  GLint status = 0;
  GetProgramiv(program, GL_LINK_STATUS, &status);
  DeleteShader(vs);
  DeleteShader(fs);
  if (!status) {
    char log[4096] = {};
    GLsizei length = 0;
    GetProgramInfoLog(program, sizeof(log) - 1, &length, log);
    log[length] = '\0';
    error += "program link failed:\n";
    error += log;
    DeleteProgram(program);
    return 0;
  }
  return program;
}

}  // namespace lined::gl
