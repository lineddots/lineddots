// Lined Anticheat: wires the vendored UltimateAntiCheat engine into the client.
//
// The engine is a static library, so it is part of LinedAnticheat.exe itself:
// there is no DLL to proxy and no separate process to kill. Its protections
// begin in a TLS callback at process attach (single-instance enforcement,
// thread hiding, exception logging), and the guard below adds the detection and
// prevention threads.
#include "anticheat_win32.h"

#include <cstdio>

namespace lined {

#if defined(LINED_ANTICHEAT) && LINED_ANTICHEAT

}  // namespace lined

#include <list>
#include <memory>
#include <string>

#include "Common/Settings.hpp"
#include "Core/AntiCheatLib.hpp"

namespace lined {
namespace {

std::unique_ptr<Settings> g_settings;
std::unique_ptr<AntiCheat> g_engine;
bool g_running = false;

void note(const char* what) {
  if (FILE* log = std::fopen(kAntiCheatLogFile, "a")) {
    std::fprintf(log, "[Lined Anticheat] %s\n", what);
    std::fclose(log);
  }
}

// Who is allowed to have launched the game. Detections/Initialize treats any
// other parent as tampering, so a launcher has to be listed here or the guard
// reports itself and shuts the game down.
std::list<std::wstring> launchParents() {
  return {
      L"explorer.exe",          // double-clicked
      L"cmd.exe",               // launched from a shell
      L"powershell.exe",
      L"pwsh.exe",
      L"WindowsTerminal.exe",
      L"devenv.exe",            // debugged from Visual Studio
      L"VsDebugConsole.exe",
      L"LinedAnticheat.exe",    // relaunched from an older copy
  };
}

}  // namespace

bool startAntiCheat() {
  if (g_running) return true;

  try {
    // No anti-cheat backend is deployed for the offline client, so networking
    // is off. Secure boot / test signing / hypervisor enforcement are left off
    // as well: they refuse to start on ordinary development and VM machines,
    // which would make the client unlaunchable there. The detections that
    // matter in-process (debugger, integrity, threads, handles) are on.
    g_settings = std::make_unique<Settings>(
        "127.0.0.1", 5445, /*networking*/ false,
        /*secure boot*/ false, /*DSE*/ false, /*no KDbg*/ true,
        /*anti-debug*/ true, /*integrity*/ true, /*threads*/ true,
        /*hypervisor*/ false, /*admin*/ false, /*driver*/ false,
        std::wstring(), launchParents(), /*logging*/ true,
        kAntiCheatLogFile);

    g_engine = std::make_unique<AntiCheat>(g_settings.get());
    g_running = true;
    note("guard started");
    return true;
  } catch (const std::exception& e) {
    note(("guard refused to start: " + std::string(e.what())).c_str());
  } catch (...) {
    note("guard refused to start (non-standard exception)");
  }

  g_engine.reset();
  g_settings.reset();
  return false;
}

void stopAntiCheat() {
  if (g_engine) g_engine->Destroy();
  g_engine.reset();
  g_settings.reset();
  if (g_running) note("guard stopped");
  g_running = false;
}

bool antiCheatRunning() { return g_running; }

#else

bool startAntiCheat() { return false; }
void stopAntiCheat() {}
bool antiCheatRunning() { return false; }

#endif

}  // namespace lined
