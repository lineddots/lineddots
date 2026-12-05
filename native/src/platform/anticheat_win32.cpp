// Lined Anticheat: wires the vendored UltimateAntiCheat engine into the client.
//
// The engine is a static library, so it is part of Lined.exe itself:
// there is no DLL to proxy and no separate process to kill. Its protections
// begin in a TLS callback at process attach (single-instance enforcement,
// thread hiding, exception logging), and the guard below adds the detection and
// prevention threads.
#include "anticheat_win32.h"

#include <cstdio>

namespace lined {

#if defined(LINED_ANTICHEAT) && LINED_ANTICHEAT

}  // namespace lined

#include <windows.h>
#include <winhttp.h>

#include <cstdint>
#include <list>
#include <memory>
#include <mutex>
#include <string>
#include <thread>

#include "Common/Settings.hpp"
#include "Core/AntiCheatInitFail.hpp"
#include "Core/AntiCheatLib.hpp"
#include "Obscure/XorStr.hpp" //constexpr string encryption, upstream's own

namespace lined {
namespace {

// Where the guard reports. The engine's own transport is a raw TCP socket with
// its own binary protocol (it writes CS_HELLO on connect), which cannot cross
// the deployed origin's TLS edge, so the guard talks to the site the same way
// everything else does: a JSON POST to the API over HTTPS.
//
// The host is XOR-encrypted at compile time, so the endpoint is not sitting in
// the binary as a plain string for a scanner to pick up.
constexpr auto kBackendHost = make_encrypted("lineddots.up.railway.app");
constexpr uint16_t kBackendPort = 443;
constexpr wchar_t kReportPath[] = L"/api/anticheat/report";

std::unique_ptr<Settings> g_settings;
std::unique_ptr<AntiCheat> g_engine;
bool g_running = false;

// The guard now logs from its report thread as well as the frame thread.
std::mutex g_logMutex;

void note(const char* what) {
  std::lock_guard<std::mutex> lock(g_logMutex);
  if (FILE* log = std::fopen(kAntiCheatLogFile, "a")) {
    std::fprintf(log, "[Lined Anticheat] %s\n", what);
    std::fclose(log);
  }
}

std::wstring widen(const std::string& text) {
  return std::wstring(text.begin(), text.end());
}

std::string jsonEscape(const std::string& text) {
  std::string out;
  out.reserve(text.size());
  for (const char c : text) {
    if (c == '"' || c == '\\') out.push_back('\\');
    if (static_cast<unsigned char>(c) >= 0x20) out.push_back(c);
  }
  return out;
}

// Fire-and-forget: a slow or dead endpoint must never stall a frame, so the
// request runs on a detached thread and every failure is only logged. The
// payload is the event name plus a short string — no hardware id, no MAC, no
// hostname, nothing that identifies the player.
void postReport(const char* event, const std::string& detail) {
  const std::wstring host = widen(kBackendHost.decrypt());
  const std::string body = std::string("{\"event\":\"") + jsonEscape(event) +
                           "\",\"detail\":\"" + jsonEscape(detail) + "\"}";

  try {
    std::thread([host, body] {
      HINTERNET session = WinHttpOpen(L"LinedAnticheat", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                                      WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
      if (!session) {
        note("report failed: no WinHTTP session");
        return;
      }
      WinHttpSetTimeouts(session, 4000, 4000, 4000, 4000);

      HINTERNET connection = WinHttpConnect(session, host.c_str(), kBackendPort, 0);
      HINTERNET request =
          connection ? WinHttpOpenRequest(connection, L"POST", kReportPath, nullptr,
                                          WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
                                          WINHTTP_FLAG_SECURE)
                     : nullptr;

      DWORD status = 0;
      bool sent = false;
      if (request) {
        // No Origin header on purpose: the API lets a non-browser client omit
        // it, and asserting one would tie the report to whichever hostname the
        // client was built against (the site also answers on lined.win).
        const std::wstring headers = L"Content-Type: application/json\r\n";

        sent = WinHttpSendRequest(request, headers.c_str(), static_cast<DWORD>(-1),
                                  const_cast<char*>(body.data()),
                                  static_cast<DWORD>(body.size()),
                                  static_cast<DWORD>(body.size()), 0) != FALSE &&
               WinHttpReceiveResponse(request, nullptr) != FALSE;

        DWORD size = sizeof(status);
        if (sent) {
          sent = WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                                     WINHTTP_HEADER_NAME_BY_INDEX, &status, &size,
                                     WINHTTP_NO_HEADER_INDEX) != FALSE;
        }

        WinHttpCloseHandle(request);
      }
      if (connection) WinHttpCloseHandle(connection);
      WinHttpCloseHandle(session);

      if (!sent) {
        note("report failed: transport");
      } else if (status < 200 || status >= 300) {
        char why[64] = {0};
        std::snprintf(why, sizeof(why), "report rejected: HTTP %lu", status);
        note(why);
      }
    }).detach();
  } catch (const std::exception& e) {
    note(("report skipped: " + std::string(e.what())).c_str());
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
      L"Lined.exe",             // relaunched, or started by a launcher
  };
}

}  // namespace

bool startAntiCheat() {
  if (g_running) return true;

  try {
    // The engine's own networking stays off: its client dials raw TCP and
    // writes a binary CS_HELLO that the site's HTTPS edge cannot read, so
    // enabling it would only fail the handshake and abort the guard. Reporting
    // happens over HTTPS above instead.
    //
    // Secure boot is required. Test signing, hypervisor and driver enforcement
    // stay off (they refuse to start on ordinary development and VM machines),
    // and the guard does not require administrator rights.
    g_settings = std::make_unique<Settings>(
        "127.0.0.1", 5445, /*networking*/ false,
        /*secure boot*/ true, /*DSE*/ false, /*no KDbg*/ true,
        /*anti-debug*/ true, /*integrity*/ true, /*threads*/ true,
        /*hypervisor*/ false, /*admin*/ false, /*driver*/ false,
        std::wstring(), launchParents(), /*logging*/ true,
        kAntiCheatLogFile);

    g_engine = std::make_unique<AntiCheat>(g_settings.get());
    g_running = true;
    note("guard started");
    postReport("guard_start", "secure boot enforced");
    return true;
  } catch (const AntiCheatInitFail& fail) {
    // its what() is deliberately blanked in release builds, so log the reason
    // code: 6 is the pre-initialise gate (secure boot), 7 a failed startup.
    char why[80] = {0};
    std::snprintf(why, sizeof(why), "guard refused to start (reason %d)",
                  static_cast<int>(fail.reasonEnum));
    note(why);
    postReport("guard_refused", why);
  } catch (const std::exception& e) {
    const std::string why = "guard refused to start: " + std::string(e.what());
    note(why.c_str());
    postReport("guard_refused", why);
  } catch (...) {
    note("guard refused to start (non-standard exception)");
    postReport("guard_refused", "non-standard exception");
  }

  g_engine.reset();
  g_settings.reset();
  return false;
}

// Stops the guard. No report is sent from here: the process is seconds from
// exiting, so a detached request would usually be killed mid-flight.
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
