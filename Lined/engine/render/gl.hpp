// Minimal OpenGL 3.3 core loader owned by the engine.
//
// The native client is the same game without the web platform: no HTML, CSS or
// JS, so it draws the whole interface itself. To do that it needs GL entry
// points, and it loads them itself (like glad) instead of depending on a
// generated loader or system GL headers. `window_glfw.cpp` supplies the
// getProcAddress function; everything else calls these function pointers.
#pragma once

#include <string>

namespace lined::gl {

using GLenum = unsigned int;
using GLuint = unsigned int;
using GLint = int;
using GLsizei = int;
using GLsizeiptr = long long;
using GLboolean = unsigned char;
using GLbitfield = unsigned int;
using GLchar = char;
using GLubyte = unsigned char;

// ── Constants we use ─────────────────────────────────────────────────────
constexpr GLenum GL_FALSE = 0, GL_TRUE = 1;
constexpr GLenum GL_POINTS = 0, GL_LINES = 1, GL_TRIANGLES = 4;
constexpr GLenum GL_SRC_ALPHA = 0x0302, GL_ONE_MINUS_SRC_ALPHA = 0x0303, GL_ONE = 1;
constexpr GLenum GL_DEPTH_TEST = 0x0B71, GL_CULL_FACE = 0x0B44, GL_BLEND = 0x0BE2;
constexpr GLbitfield GL_COLOR_BUFFER_BIT = 0x4000, GL_DEPTH_BUFFER_BIT = 0x0100;
constexpr GLenum GL_DEPTH_FUNC = 0x0B74;
constexpr GLenum GL_LESS = 0x0201, GL_LEQUAL = 0x0203;
constexpr GLenum GL_CULL_FACE_MODE = 0x0B45;
constexpr GLenum GL_BACK = 0x0405, GL_FRONT = 0x0404;
constexpr GLenum GL_ARRAY_BUFFER = 0x8892;
constexpr GLenum GL_DYNAMIC_DRAW = 0x88E8;
constexpr GLenum GL_STREAM_DRAW = 0x88E0;
constexpr GLenum GL_FLOAT = 0x1406;
constexpr GLenum GL_VERTEX_SHADER = 0x8B31, GL_FRAGMENT_SHADER = 0x8B30;
constexpr GLenum GL_COMPILE_STATUS = 0x8B81, GL_LINK_STATUS = 0x8B82;
constexpr GLenum GL_TEXTURE_2D = 0x0DE1;
constexpr GLenum GL_TEXTURE0 = 0x84C0;
constexpr GLenum GL_RED = 0x1903, GL_R8 = 0x8229, GL_RED_INTEGER = 0x8228;
constexpr GLenum GL_UNSIGNED_BYTE = 0x1401;
constexpr GLenum GL_TEXTURE_MIN_FILTER = 0x2801, GL_TEXTURE_MAG_FILTER = 0x2800;
constexpr GLenum GL_TEXTURE_WRAP_S = 0x2802, GL_TEXTURE_WRAP_T = 0x2803;
constexpr GLenum GL_LINEAR = 0x2601, GL_NEAREST = 0x2600;
constexpr GLenum GL_CLAMP_TO_EDGE = 0x812F;
constexpr GLenum GL_UNPACK_ALIGNMENT = 0x0CF5;
constexpr GLenum GL_UNPACK_ROW_LENGTH = 0x0CF2;
constexpr GLenum GL_VERSION = 0x1F02, GL_RENDERER = 0x1F01, GL_VENDOR = 0x1F00;

using PFNGLGETSTRINGPROC = const GLubyte* (*)(GLenum);
using PFNGLGETERRORPROC = GLenum (*)();
using PFNGLVIEWPORTPROC = void (*)(GLint, GLint, GLsizei, GLsizei);
using PFNGLCLEARCOLORPROC = void (*)(float, float, float, float);
using PFNGLCLEARPROC = void (*)(GLbitfield);
using PFNGLENABLEPROC = void (*)(GLenum);
using PFNGLDISABLEPROC = void (*)(GLenum);
using PFNGLBLENDFUNCPROC = void (*)(GLenum, GLenum);
using PFNGLDEPTHMASKPROC = void (*)(GLboolean);
using PFNGLDEPTHFUNCPROC = void (*)(GLenum);
using PFNGLCULLFACEPROC = void (*)(GLenum);
using PFNGLGENBUFFERSPROC = void (*)(GLsizei, GLuint*);
using PFNGLDELETEBUFFERSPROC = void (*)(GLsizei, const GLuint*);
using PFNGLBINDBUFFERPROC = void (*)(GLenum, GLuint);
using PFNGLBUFFERDATAPROC = void (*)(GLenum, GLsizeiptr, const void*, GLenum);
using PFNGLGENVERTEXARRAYSPROC = void (*)(GLsizei, GLuint*);
using PFNGLDELETEVERTEXARRAYSPROC = void (*)(GLsizei, const GLuint*);
using PFNGLBINDVERTEXARRAYPROC = void (*)(GLuint);
using PFNGLENABLEVERTEXATTRIBARRAYPROC = void (*)(GLuint);
using PFNGLVERTEXATTRIBPOINTERPROC = void (*)(GLuint, GLint, GLenum, GLboolean, GLsizei, const void*);
using PFNGLCREATESHADERPROC = GLuint (*)(GLenum);
using PFNGLSHADERSOURCEPROC = void (*)(GLuint, GLsizei, const GLchar* const*, const GLint*);
using PFNGLCOMPILESHADERPROC = void (*)(GLuint);
using PFNGLGETSHADERIVPROC = void (*)(GLuint, GLenum, GLint*);
using PFNGLGETSHADERINFOLOGPROC = void (*)(GLuint, GLsizei, GLsizei*, GLchar*);
using PFNGLDELETESHADERPROC = void (*)(GLuint);
using PFNGLCREATEPROGRAMPROC = GLuint (*)();
using PFNGLATTACHSHADERPROC = void (*)(GLuint, GLuint);
using PFNGLLINKPROGRAMPROC = void (*)(GLuint);
using PFNGLGETPROGRAMIVPROC = void (*)(GLuint, GLenum, GLint*);
using PFNGLGETPROGRAMINFOLOGPROC = void (*)(GLuint, GLsizei, GLsizei*, GLchar*);
using PFNGLDELETEPROGRAMPROC = void (*)(GLuint);
using PFNGLUSEPROGRAMPROC = void (*)(GLuint);
using PFNGLGETUNIFORMLOCATIONPROC = GLint (*)(GLuint, const GLchar*);
using PFNGLUNIFORMMATRIX4FVPROC = void (*)(GLint, GLsizei, GLboolean, const float*);
using PFNGLUNIFORM1FPROC = void (*)(GLint, float);
using PFNGLUNIFORM2FPROC = void (*)(GLint, float, float);
using PFNGLUNIFORM3FPROC = void (*)(GLint, float, float, float);
using PFNGLUNIFORM4FPROC = void (*)(GLint, float, float, float, float);
using PFNGLUNIFORM1IPROC = void (*)(GLint, GLint);
using PFNGLGENTEXTURESPROC = void (*)(GLsizei, GLuint*);
using PFNGLDELETETEXTURESPROC = void (*)(GLsizei, const GLuint*);
using PFNGLBINDTEXTUREPROC = void (*)(GLenum, GLuint);
using PFNGLTEXIMAGE2DPROC = void (*)(GLenum, GLint, GLint, GLsizei, GLsizei, GLint, GLenum, GLenum, const void*);
using PFNGLTEXPARAMETERIPROC = void (*)(GLenum, GLenum, GLint);
using PFNGLACTIVETEXTUREPROC = void (*)(GLenum);
using PFNGLPIXELSTOREIPROC = void (*)(GLenum, GLint);
using PFNGLDRAWARRAYSPROC = void (*)(GLenum, GLint, GLsizei);

// Every entry point the client uses. One list so loading and declaring can't
// drift apart.
#define LINED_GL_FUNCTIONS(X)                                                                       \
  X(PFNGLGETSTRINGPROC, GetString) X(PFNGLGETERRORPROC, GetError) X(PFNGLVIEWPORTPROC, Viewport)       \
  X(PFNGLCLEARCOLORPROC, ClearColor) X(PFNGLCLEARPROC, Clear) X(PFNGLENABLEPROC, Enable)               \
  X(PFNGLDISABLEPROC, Disable) X(PFNGLBLENDFUNCPROC, BlendFunc) X(PFNGLDEPTHMASKPROC, DepthMask)        \
  X(PFNGLDEPTHFUNCPROC, DepthFunc) X(PFNGLCULLFACEPROC, CullFace) X(PFNGLGENBUFFERSPROC, GenBuffers)   \
  X(PFNGLDELETEBUFFERSPROC, DeleteBuffers) X(PFNGLBINDBUFFERPROC, BindBuffer)                           \
  X(PFNGLBUFFERDATAPROC, BufferData) X(PFNGLGENVERTEXARRAYSPROC, GenVertexArrays)                      \
  X(PFNGLDELETEVERTEXARRAYSPROC, DeleteVertexArrays) X(PFNGLBINDVERTEXARRAYPROC, BindVertexArray)         \
  X(PFNGLENABLEVERTEXATTRIBARRAYPROC, EnableVertexAttribArray)                                          \
  X(PFNGLVERTEXATTRIBPOINTERPROC, VertexAttribPointer) X(PFNGLCREATESHADERPROC, CreateShader)            \
  X(PFNGLSHADERSOURCEPROC, ShaderSource) X(PFNGLCOMPILESHADERPROC, CompileShader)                        \
  X(PFNGLGETSHADERIVPROC, GetShaderiv) X(PFNGLGETSHADERINFOLOGPROC, GetShaderInfoLog)                    \
  X(PFNGLDELETESHADERPROC, DeleteShader) X(PFNGLCREATEPROGRAMPROC, CreateProgram)                        \
  X(PFNGLATTACHSHADERPROC, AttachShader) X(PFNGLLINKPROGRAMPROC, LinkProgram)                             \
  X(PFNGLGETPROGRAMIVPROC, GetProgramiv) X(PFNGLGETPROGRAMINFOLOGPROC, GetProgramInfoLog)                  \
  X(PFNGLDELETEPROGRAMPROC, DeleteProgram) X(PFNGLUSEPROGRAMPROC, UseProgram)                              \
  X(PFNGLGETUNIFORMLOCATIONPROC, GetUniformLocation) X(PFNGLUNIFORMMATRIX4FVPROC, UniformMatrix4fv)        \
  X(PFNGLUNIFORM1FPROC, Uniform1f) X(PFNGLUNIFORM2FPROC, Uniform2f) X(PFNGLUNIFORM3FPROC, Uniform3f)      \
  X(PFNGLUNIFORM4FPROC, Uniform4f) X(PFNGLUNIFORM1IPROC, Uniform1i) X(PFNGLGENTEXTURESPROC, GenTextures)   \
  X(PFNGLDELETETEXTURESPROC, DeleteTextures) X(PFNGLBINDTEXTUREPROC, BindTexture)                        \
  X(PFNGLTEXIMAGE2DPROC, TexImage2D) X(PFNGLTEXPARAMETERIPROC, TexParameteri)                            \
  X(PFNGLACTIVETEXTUREPROC, ActiveTexture) X(PFNGLPIXELSTOREIPROC, PixelStorei) X(PFNGLDRAWARRAYSPROC, DrawArrays)

#define LINED_GL_DECLARE(type, name) extern type name;
LINED_GL_FUNCTIONS(LINED_GL_DECLARE)
#undef LINED_GL_DECLARE

// Loads every entry point. `getProc` is the platform's getProcAddress.
bool load(void* (*getProc)(const char*));

// Human-readable GPU text for the HUD ("NVIDIA ... / 4.6 ...").
const char* gpuName();
const char* gpuVersion();

// Compiles + links a program; on failure `error` gets the driver's log and 0 is
// returned. Deleting the shaders afterwards is the caller's job only on success.
GLuint buildProgram(const char* vertexSource, const char* fragmentSource, std::string& error);

}  // namespace lined::gl
