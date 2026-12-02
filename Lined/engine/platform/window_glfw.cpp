// Desktop window + OpenGL context through GLFW, plus the engine's GL loading.
// All keyboard/mouse events are routed into the engine's WindowInput; the rest
// of the engine never sees a GLFW type.
#include "window.hpp"

#include <cstdio>
#include <string>

// GLFW must not drag in a system <GL/gl.h>: the engine owns its own GL
// types and loads every entry point through gl::load below.
#define GLFW_INCLUDE_NONE
#include <GLFW/glfw3.h>

#include "../core/log.hpp"
#include "../render/gl.hpp"

namespace lined {
namespace {

class GlfwWindow final : public IWindow {
 public:
  ~GlfwWindow() override {
    if (handle_) {
      glfwDestroyWindow(handle_);
      handle_ = nullptr;
    }
    if (glfwInitialized_) glfwTerminate();
  }

  bool create(const WindowDesc& desc, std::string& error) override {
    glfwSetErrorCallback([](int code, const char* text) {
      LINED_ERROR("glfw error %d: %s", code, text ? text : "?");
    });
    if (!glfwInit()) {
      error = "GLFW could not start — is there a desktop session / display?";
      return false;
    }
    glfwInitialized_ = true;
    glfwWindowHint(GLFW_CONTEXT_VERSION_MAJOR, 3);
    glfwWindowHint(GLFW_CONTEXT_VERSION_MINOR, 3);
    glfwWindowHint(GLFW_OPENGL_PROFILE, GLFW_OPENGL_CORE_PROFILE);
    glfwWindowHint(GLFW_OPENGL_FORWARD_COMPAT, GLFW_TRUE);
    glfwWindowHint(GLFW_SAMPLES, 0);
    glfwWindowHint(GLFW_VISIBLE, GLFW_TRUE);
    handle_ = glfwCreateWindow(desc.width, desc.height, desc.title.c_str(), nullptr, nullptr);
    if (!handle_) {
      error = "could not create a window / OpenGL 3.3 context";
      return false;
    }
    glfwMakeContextCurrent(handle_);
    glfwSwapInterval(desc.vsync ? 1 : 0);
    if (!gl::load(reinterpret_cast<void* (*)(const char*)>(glfwGetProcAddress))) {
      error = "OpenGL 3.3 is missing a required entry point (driver too old?)";
      return false;
    }
    input_.width = desc.width;
    input_.height = desc.height;

    glfwSetWindowUserPointer(handle_, this);
    glfwSetKeyCallback(handle_, [](GLFWwindow* window, int keyCode, int, int action, int) {
      auto* self = static_cast<GlfwWindow*>(glfwGetWindowUserPointer(window));
      if (!self || keyCode < 0 || keyCode >= 512) return;
      if (action == GLFW_PRESS || action == GLFW_REPEAT) {
        if (action == GLFW_PRESS) self->input_.keysPressed[keyCode] = true;
        self->input_.keys[keyCode] = true;
      } else if (action == GLFW_RELEASE) {
        self->input_.keys[keyCode] = false;
      }
    });
    glfwSetMouseButtonCallback(handle_, [](GLFWwindow* window, int button, int action, int) {
      auto* self = static_cast<GlfwWindow*>(glfwGetWindowUserPointer(window));
      if (!self || button < 0 || button > 2) return;
      if (action == GLFW_PRESS) {
        self->input_.mouseDown[button] = true;
        self->input_.mousePressed[button] = true;
      } else if (action == GLFW_RELEASE) {
        self->input_.mouseDown[button] = false;
      }
    });
    glfwSetCursorPosCallback(handle_, [](GLFWwindow* window, double x, double y) {
      auto* self = static_cast<GlfwWindow*>(glfwGetWindowUserPointer(window));
      if (!self) return;
      const float fx = static_cast<float>(x);
      const float fy = static_cast<float>(y);
      if (self->input_.mouseCaptured) {
        self->input_.mouseDX += fx - self->input_.mouseX;
        self->input_.mouseDY += fy - self->input_.mouseY;
      }
      self->input_.mouseX = fx;
      self->input_.mouseY = fy;
    });
    glfwSetScrollCallback(handle_, [](GLFWwindow* window, double, double yoffset) {
      auto* self = static_cast<GlfwWindow*>(glfwGetWindowUserPointer(window));
      if (self) self->input_.scrollY += static_cast<float>(yoffset);
    });
    glfwSetFramebufferSizeCallback(handle_, [](GLFWwindow* window, int width, int height) {
      auto* self = static_cast<GlfwWindow*>(glfwGetWindowUserPointer(window));
      if (!self) return;
      self->input_.width = width;
      self->input_.height = height;
      self->input_.resized = true;
    });
    glfwSetWindowFocusCallback(handle_, [](GLFWwindow* window, int focused) {
      auto* self = static_cast<GlfwWindow*>(glfwGetWindowUserPointer(window));
      if (self) self->input_.focused = focused == GLFW_TRUE;
    });
    std::snprintf(backendText_, sizeof(backendText_), "GLFW / OpenGL 3.3 / %s", gl::gpuName());
    return true;
  }

  void poll() override {
    glfwPollEvents();
    input_.shouldClose = glfwWindowShouldClose(handle_) == GLFW_TRUE;
  }

  void swap() override { glfwSwapBuffers(handle_); }

  void captureMouse(bool captured) override {
    if (captured == input_.mouseCaptured) return;
    input_.mouseCaptured = captured;
    input_.mouseDX = input_.mouseDY = 0.0f;
    glfwSetInputMode(handle_, GLFW_CURSOR, captured ? GLFW_CURSOR_DISABLED : GLFW_CURSOR_NORMAL);
    if (captured && glfwRawMouseMotionSupported()) {
      glfwSetInputMode(handle_, GLFW_RAW_MOUSE_MOTION, GLFW_TRUE);
    }
  }

  WindowInput& input() override { return input_; }
  const char* backend() const override { return backendText_; }

 private:
  GLFWwindow* handle_ = nullptr;
  bool glfwInitialized_ = false;
  WindowInput input_;
  char backendText_[160] = "GLFW";
};

}  // namespace

std::unique_ptr<IWindow> createWindow() { return std::unique_ptr<IWindow>(new GlfwWindow()); }

}  // namespace lined
