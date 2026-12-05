// Lined Anticheat: the process-integrity layer that guards the native client.
//
// The detection/prevention engine is UltimateAntiCheat, rebuilt into the client
// as a static library (see third_party/UltimateAntiCheat/VENDOR.md), so there
// is no companion DLL to proxy, replace or unload.
#pragma once

namespace lined {

// Product branding for the anti-cheat layer. The in-game status line, the log
// and the vendor notes all read the name from here.
inline constexpr wchar_t kAntiCheatName[] = L"Lined Anticheat";
inline constexpr char kAntiCheatLogFile[] = "LinedAnticheat.log";

// Starts the guard. Returns false when the binary was built without it (a
// non-MSVC build, or -DLINED_ANTICHEAT=OFF) or when the engine refused to
// start; the game keeps running either way, because a client that will not
// boot is worse than one that boots unprotected.
bool startAntiCheat();

// Stops the guard's threads. Safe to call when it never started.
void stopAntiCheat();

bool antiCheatRunning();

}  // namespace lined
