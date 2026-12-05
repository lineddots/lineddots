cmake_minimum_required(VERSION 3.21)

project(LinedNative VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(MSVC)
  add_compile_options(/W4 /permissive- /utf-8 /MP)
else()
  add_compile_options(-Wall -Wextra)
endif()

# Portable core: math, arena data, ray casting, movement, font and game state.
# Builds and is tested on any platform (CI runs it on Windows).
add_library(lined_core STATIC
  src/core/arena.cpp
  src/core/bot.cpp
  src/core/botnav.cpp
  src/core/font.cpp
  src/core/game.cpp
  src/core/grenade.cpp
  src/core/lightset.cpp
  src/core/player.cpp
  src/core/raycast.cpp
  src/core/sfx.cpp
  src/core/weapons.cpp
  src/gen/arena_data.cpp
)
target_include_directories(lined_core PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/src/core")

add_executable(lined_core_tests tests/core_tests.cpp)
target_link_libraries(lined_core_tests PRIVATE lined_core)

add_executable(lined_weapons_tests tests/weapons_tests.cpp)
target_link_libraries(lined_weapons_tests PRIVATE lined_core)

add_executable(lined_bot_tests tests/bot_tests.cpp)
target_link_libraries(lined_bot_tests PRIVATE lined_core)

enable_testing()
add_test(NAME core COMMAND lined_core_tests)
add_test(NAME weapons COMMAND lined_weapons_tests)
add_test(NAME bots COMMAND lined_bot_tests)

# Windows client: Win32 window + Direct3D 11 renderer. No HTML, CSS or JS.
if(WIN32)
  add_executable(Lined WIN32
    src/platform/audio_win32.cpp
    src/platform/renderer.cpp
    src/platform/win32_main.cpp
    src/platform/world.cpp
  )
  target_link_libraries(Lined PRIVATE lined_core d3d11 dxgi d3dcompiler user32 winmm)
  target_compile_definitions(Lined PRIVATE
    UNICODE
    _UNICODE
    WIN32_LEAN_AND_MEAN
    NOMINMAX
    _CRT_SECURE_NO_WARNINGS
  )
endif()
