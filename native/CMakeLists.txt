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

# The anti-cheat's virtual machine dispatches calls through VM_Call/VM_Jmp, which
# are x64 MASM stubs (Obscure/ASMStubs.asm). They are extern "C" symbols the
# engine actually calls, so the library does not link without them.
if(MSVC)
  enable_language(ASM_MASM)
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

# Lined Anticheat: the process-integrity guard, built from the vendored
# UltimateAntiCheat engine in third_party/UltimateAntiCheat (AGPL-3.0, see
# VENDOR.md there). It is a static library, so it links into the executable
# itself: no companion DLL to proxy or replace. MSVC only, because the engine
# uses MSVC's wide-path stream overloads and its prebuilt import libraries.
option(LINED_ANTICHEAT "Build the Lined Anticheat guard into the client" ON)

# Windows client: Win32 window + Direct3D 11 renderer. No HTML, CSS or JS.
if(WIN32)
  if(LINED_ANTICHEAT AND NOT MSVC)
    message(STATUS "Lined Anticheat needs MSVC; the client builds without it")
    set(LINED_ANTICHEAT OFF)
  endif()

  if(LINED_ANTICHEAT)
    set(LINED_UAC_DIR "${CMAKE_CURRENT_SOURCE_DIR}/third_party/UltimateAntiCheat")

    add_library(lined_anticheat STATIC
      third_party/UltimateAntiCheat/AntiDebug/AntiDebugger.cpp
      third_party/UltimateAntiCheat/AntiDebug/DebuggerDetections.cpp
      third_party/UltimateAntiCheat/AntiTamper/Integrity.cpp
      third_party/UltimateAntiCheat/AntiTamper/NAuthenticode.cpp
      third_party/UltimateAntiCheat/AntiTamper/remap.cpp
      third_party/UltimateAntiCheat/Common/EvidenceLocker.cpp
      third_party/UltimateAntiCheat/Common/Logger.cpp
      third_party/UltimateAntiCheat/Common/SHA256.cpp
      third_party/UltimateAntiCheat/Common/Utility.cpp
      # Core/AntiCheat.cpp is the standalone build of the class, wrapped in
      # `#ifndef _LIB_`; upstream's LibRelease excludes it for the same reason:
      # AntiCheatLib.cpp already defines AntiCheat::AntiCheat and Destroy.
      third_party/UltimateAntiCheat/Core/AntiCheatLib.cpp
      third_party/UltimateAntiCheat/Core/Detections.cpp
      third_party/UltimateAntiCheat/Core/Preventions.cpp
      third_party/UltimateAntiCheat/Environment/Services.cpp
      third_party/UltimateAntiCheat/GameEvents/EventLogger.cpp
      third_party/UltimateAntiCheat/Network/HttpClient.cpp
      third_party/UltimateAntiCheat/Network/NetClient.cpp
      third_party/UltimateAntiCheat/Network/Packets/Packets.cpp
      third_party/UltimateAntiCheat/Process/Handles.cpp
      third_party/UltimateAntiCheat/Process/PEB.cpp
      third_party/UltimateAntiCheat/Process/Process.cpp
      third_party/UltimateAntiCheat/Process/Thread.cpp
      third_party/UltimateAntiCheat/Obscure/ASMStubs.asm
    )
    set_source_files_properties(
      third_party/UltimateAntiCheat/Obscure/ASMStubs.asm
      PROPERTIES LANGUAGE ASM_MASM
    )

    # The engine is C++14 and was never written against /permissive- or /W4,
    # so it keeps the configuration upstream builds with.
    set_target_properties(lined_anticheat PROPERTIES
      CXX_STANDARD 14
      CXX_STANDARD_REQUIRED OFF
    )
    target_include_directories(lined_anticheat PUBLIC "${LINED_UAC_DIR}")
    target_compile_options(lined_anticheat PRIVATE
      /W3
      /permissive
      # Whole-program optimisation strips per-function boundaries and inlines
      # across the whole guard; /Gy keeps the functions separable so the linker
      # can then fold identical ones.
      $<$<CONFIG:Release>:/GL>
      $<$<CONFIG:Release>:/Gy>
      $<$<CONFIG:Release>:/guard:cf>
    )
    target_compile_definitions(lined_anticheat PUBLIC
      _WIN32_WINNT=0x0A00
      UNICODE
      _UNICODE
      _CRT_SECURE_NO_WARNINGS
      _WINSOCK_DEPRECATED_NO_WARNINGS
      # The engine renames its own loaded module by this name, so it has to
      # match the executable it is linked into.
      _MAIN_MODULE_NAME="Lined.exe"
      _MAIN_MODULE_NAME_W=L"Lined.exe"
    )
    target_link_libraries(lined_anticheat PUBLIC
      ntdll
      wintrust
      crypt32
      ws2_32
      iphlpapi
      wbemuuid
      ole32
      oleaut32
      advapi32
      psapi
      "${LINED_UAC_DIR}/Libs/brotlicommon.lib"
      "${LINED_UAC_DIR}/Libs/brotlidec.lib"
      "${LINED_UAC_DIR}/Libs/brotlienc.lib"
      "${LINED_UAC_DIR}/Libs/libcurl.lib"
      "${LINED_UAC_DIR}/Libs/zlib.lib"
    )
  endif()

  add_executable(Lined WIN32
    src/platform/anticheat_win32.cpp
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

  if(LINED_ANTICHEAT)
    # winhttp carries the guard's HTTPS lifecycle reports to the API.
    target_link_libraries(Lined PRIVATE lined_anticheat winhttp)
    target_compile_definitions(Lined PRIVATE LINED_ANTICHEAT=1)
  endif()

  # Obluscation and hardening for the shipped binary. This raises the cost of
  # static reversing; it is not a protector (no virtualisation, no control-flow
  # flattening, no import hiding) — see native/README.md for what it does not
  # buy you.
  if(MSVC)
    target_compile_options(Lined PRIVATE
      $<$<CONFIG:Release>:/GL>
      $<$<CONFIG:Release>:/Gy>
      $<$<CONFIG:Release>:/guard:cf>
    )
    target_link_options(Lined PRIVATE
      # Link-time code generation keeps every function's real body out of the
      # object files, and identical-code folding collapses duplicated blocks.
      $<$<CONFIG:Release>:/LTCG>
      $<$<CONFIG:Release>:/OPT:REF>
      $<$<CONFIG:Release>:/OPT:ICF>
      # Control Flow Guard: a hand-patched indirect branch or injected thunk
      # fails the check instead of executing.
      $<$<CONFIG:Release>:/GUARD:CF>
      $<$<CONFIG:Release>:/INCREMENTAL:NO>
      # High-entropy ASLR and NX, made explicit rather than left to defaults.
      /DYNAMICBASE
      /NXCOMPAT
      /HIGHENTROPYVA
    )
  endif()

  # The product is the game, Lined. Lined Anticheat is the guard built into it,
  # not a separate program, so the binary keeps the game's name.
  set_target_properties(Lined PROPERTIES OUTPUT_NAME "Lined")
endif()
