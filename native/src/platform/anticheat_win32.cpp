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

// winsock2 must come before windows.h (which Settings.hpp pulls in) so that
// windows.h skips its old winsock.h.
#include <winsock2.h>
#include <ws2tcpip.h>

#include <cstdint>
#include <list>
#include <memory>
#include <string>

#include "Common/Settings.hpp"
#include "Core/AntiCheatInitFail.hpp"
#include "Core/AntiCheatLib.hpp"
#include "Obscure/XorStr.hpp" //constexpr string encryption, upstream's own

namespace lined {
namespace {

// The anti-cheat backend. Its client dials a raw TCP socket and immediately
// sends its own binary CS_HELLO packet, so this address has to be a service
// that speaks the engine's protocol (upstream's Server/ folder), not the Lined
// web origin: that one answers HTTPS/HTTP-2 in front of Express + ws.
//
// The host is XOR-encrypted at compile time, so the deployed endpoint is not
// sitting in the binary as a plain string for a scanner to pick up. It is
// decrypted on the stack when the guard starts.
constexpr auto kBackendHost = make_encrypted("lineddots.up.railway.app");
constexpr uint16_t kBackendPort = 443;

std::unique_ptr<Settings> g_settings;
std::unique_ptr<AntiCheat> g_engine;
bool g_running = false;

void note(const char* what) {
  if (FILE* log = std::fopen(kAntiCheatLogFile, "a")) {
    std::fprintf(log, "[Lined Anticheat] %s\n", what);
    std::fclose(log);
  }
}

// The engine hands the configured string straight to inet_addr(), which only
// understands a dotted IPv4 literal: a hostname there becomes INADDR_NONE
// (255.255.255.255). So the backend hostname is resolved once, here, and the
// engine is given the address. Returns empty when it cannot be resolved.
std::string resolveIpv4(const char* host) {
  WSADATA wsa = {};
  if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return {};

  addrinfo hints = {};
  hints.ai_family = AF_INET;
  hints.ai_socktype = SOCK_STREAM;
  hints.ai_protocol = IPPROTO_TCP;

  addrinfo* found = nullptr;
  std::string address;
  if (getaddrinfo(host, nullptr, &hints, &found) == 0) {
    for (addrinfo* it = found; it != nullptr && address.empty(); it = it->ai_next) {
      char text[INET_ADDRSTRLEN] = {0};
      const auto* ipv4 = reinterpret_cast<const sockaddr_in*>(it->ai_addr);
      if (inet_ntop(AF_INET, &ipv4->sin_addr, text, sizeof(text)) != nullptr) {
        address = text;
      }
    }
    freeaddrinfo(found);
  }

  WSACleanup();
  return address;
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

  // Dial the backend. With no address the engine is started with networking
  // off rather than pointed at 0.0.0.0, which would only fail the handshake.
  const std::string host = kBackendHost.decrypt();
  const std::string backend = resolveIpv4(host.c_str());
  if (backend.empty()) {
    note("could not resolve the anti-cheat backend; starting with networking off");
  } else {
    note(("backend " + backend + ":" + std::to_string(kBackendPort)).c_str());
  }

  try {
    // Secure boot is required. Test signing, hypervisor and driver enforcement
    // stay off (they refuse to start on ordinary development and VM machines),
    // and the guard does not require administrator rights.
    g_settings = std::make_unique<Settings>(
        backend.empty() ? "0.0.0.0" : backend, kBackendPort,
        /*networking*/ !backend.empty(),
        /*secure boot*/ true, /*DSE*/ false, /*no KDbg*/ true,
        /*anti-debug*/ true, /*integrity*/ true, /*threads*/ true,
        /*hypervisor*/ false, /*admin*/ false, /*driver*/ false,
        std::wstring(), launchParents(), /*logging*/ true,
        kAntiCheatLogFile);

    g_engine = std::make_unique<AntiCheat>(g_settings.get());
    g_running = true;
    note("guard started");
    return true;
  } catch (const AntiCheatInitFail& fail) {
    // its what() is deliberately blanked in release builds, so log the reason
    // code: 6 is the pre-initialise gate (secure boot), 7 a failed startup
    // (which is what a backend that cannot complete CS_HELLO reports).
    char why[80] = {0};
    std::snprintf(why, sizeof(why), "guard refused to start (reason %d)",
                  static_cast<int>(fail.reasonEnum));
    note(why);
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
