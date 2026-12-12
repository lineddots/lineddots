cmake_minimum_required(VERSION 3.20)

# The Lined Guard app: one native Windows program, no runtime to install.
project(LinedGuardApp LANGUAGES CXX)

# Link the C runtime inside the .exe, so the package needs no Visual C++
# redistributable.
if(MSVC)
  set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

add_executable(LinedGuard WIN32 ui.cpp core.cpp)

target_compile_features(LinedGuard PRIVATE cxx_std_17)
target_compile_definitions(LinedGuard PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN)
target_link_libraries(LinedGuard PRIVATE comctl32 comdlg32 shell32 ole32 ws2_32 user32 gdi32)

if(MSVC)
  # The manifest asks for the modern controls and per-monitor DPI, so buttons and
  # the list look like the rest of Windows.
  target_sources(LinedGuard PRIVATE app.manifest)
  target_compile_options(LinedGuard PRIVATE /W3 /utf-8)
endif()
