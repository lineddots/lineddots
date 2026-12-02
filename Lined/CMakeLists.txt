cmake_minimum_required(VERSION 3.20)
project(LinedEngine LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release CACHE STRING "" FORCE)
endif()

option(LINED_USE_SYSTEM_GLFW "Use an installed GLFW 3 instead of fetching it" OFF)
option(LINED_BUILD_LAUNCHER "Build the desktop launcher" ON)
option(LINED_BUILD_SCRIPTING "Embed the Luau scripting runtime (.luau gameplay scripts)" ON)
set(LINED_LUAU_SOURCE_DIR "" CACHE PATH "Existing Luau checkout to build instead of downloading 0.748")

# ── engine + game simulation (no window, no GPU context) ────────────────────
# `lined_engine` links without GLFW and runs headless: it is what a dedicated
# server binary will use. The renderer lives here too, but it only holds GL
# function pointers until a window creates a context.
add_library(lined_engine STATIC
  engine/core/log.cpp
  engine/core/data.cpp
  engine/physics/collide.cpp
  game/player.cpp
  game/weapon.cpp
  game/bot.cpp
  game/game.cpp
  engine/render/gl.cpp
  engine/render/ui.cpp
  engine/render/renderer.cpp
)
target_include_directories(lined_engine PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})

# ── scripting runtime (embedded Luau) ───────────────────────────────────────
# Luau is compiled into the engine and reached through its C API; there is no
# external interpreter process. It is a *default-on* dependency, and CI can
# still configure -DLINED_BUILD_SCRIPTING=OFF to build a smaller headless binary
# (the stub keeps every call site unchanged).
if(LINED_BUILD_SCRIPTING)
  set(LUAU_BUILD_CLI OFF CACHE BOOL "" FORCE)
  set(LUAU_BUILD_TESTS OFF CACHE BOOL "" FORCE)
  set(LUAU_BUILD_WEB OFF CACHE BOOL "" FORCE)
  if(LINED_LUAU_SOURCE_DIR)
    add_subdirectory("${LINED_LUAU_SOURCE_DIR}" "${CMAKE_BINARY_DIR}/_luau" EXCLUDE_FROM_ALL)
  else()
    include(FetchContent)
    FetchContent_Declare(luau
      GIT_REPOSITORY https://github.com/luau-lang/luau
      GIT_TAG 0.748
      GIT_SHALLOW TRUE)
    FetchContent_MakeAvailable(luau)
  endif()
  add_library(lined_script STATIC
    engine/script/script_runtime.cpp
    engine/script/script_paths.cpp)
  target_include_directories(lined_script PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})
  target_link_libraries(lined_script PRIVATE Luau.VM Luau.Compiler)
else()
  message(STATUS "Lined: scripting disabled (LINED_BUILD_SCRIPTING=OFF)")
  add_library(lined_script STATIC
    engine/script/script_runtime_stub.cpp
    engine/script/script_paths.cpp)
  target_include_directories(lined_script PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})
endif()

add_executable(lined_headless tools/headless_sim.cpp)
target_link_libraries(lined_headless PRIVATE lined_engine lined_script)

# ── platform window (GLFW + an OpenGL 3.3 core context) ────────────────────
if(LINED_USE_SYSTEM_GLFW)
  find_package(glfw3 3.3 REQUIRED)
  set(LINED_GLFW_TARGET glfw)
else()
  include(FetchContent)
  set(GLFW_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
  set(GLFW_BUILD_TESTS OFF CACHE BOOL "" FORCE)
  set(GLFW_BUILD_DOCS OFF CACHE BOOL "" FORCE)
  # GLFW 3.4 enables both Linux backends by default, and hard-errors when one of
  # them is half-installed (e.g. Wayland support without wayland-scanner). Pick
  # only what this machine can actually build, so the plain configure line works
  # on a desktop, in a container and on CI. Headless builds simply get no
  # windowing platform; `lined_headless` does not need one and `lined` reports a
  # clean error instead of crashing.
  if(UNIX AND NOT APPLE)
    if(NOT DEFINED GLFW_BUILD_WAYLAND)
      find_program(LINED_WAYLAND_SCANNER wayland-scanner)
      if(NOT LINED_WAYLAND_SCANNER)
        set(GLFW_BUILD_WAYLAND OFF CACHE BOOL "" FORCE)
        message(STATUS "Lined: wayland-scanner not found — GLFW built without Wayland")
      endif()
    endif()
    if(NOT DEFINED GLFW_BUILD_X11)
      find_package(X11 QUIET)
      if(NOT X11_FOUND)
        set(GLFW_BUILD_X11 OFF CACHE BOOL "" FORCE)
        message(STATUS "Lined: X11 development files not found — GLFW built without X11")
      endif()
    endif()
  endif()
  # GLFW's own platform defaults (X11 on Linux, Cocoa on macOS, Win32 on
  # Windows) are what a desktop needs; override with -DGLFW_BUILD_X11=... etc.
  # when configuring on a machine without the X11 dev headers.
  FetchContent_Declare(glfw
    URL https://github.com/glfw/glfw/archive/refs/tags/3.4.tar.gz
    DOWNLOAD_EXTRACT_TIMESTAMP ON)
  FetchContent_MakeAvailable(glfw)
  set(LINED_GLFW_TARGET glfw)
endif()

add_library(lined_platform STATIC engine/platform/window_glfw.cpp)
target_link_libraries(lined_platform PUBLIC lined_engine)
target_link_libraries(lined_platform PRIVATE ${LINED_GLFW_TARGET})

# ── applications ───────────────────────────────────────────────────────────
add_executable(lined app/main.cpp engine/app/client.cpp)
target_link_libraries(lined PRIVATE lined_platform lined_script)

if(LINED_BUILD_LAUNCHER)
  add_executable(lined_launcher app/launcher.cpp)
  target_link_libraries(lined_launcher PRIVATE lined_platform)
endif()

# Keep the shared arena/tuning export next to the binaries so `lined` runs from
# any working directory. Regenerate it with scripts/export-native-data.ts.
foreach(target lined lined_headless)
  add_custom_command(TARGET ${target} POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_directory
      ${CMAKE_CURRENT_SOURCE_DIR}/data $<TARGET_FILE_DIR:${target}>/data)
endforeach()
if(TARGET lined_launcher)
  add_custom_command(TARGET lined_launcher POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_directory
      ${CMAKE_CURRENT_SOURCE_DIR}/data $<TARGET_FILE_DIR:lined_launcher>/data)
endif()

install(TARGETS lined lined_headless RUNTIME DESTINATION bin)
install(DIRECTORY data DESTINATION share/lined)
