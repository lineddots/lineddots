# UltimateAntiCheat (vendored)

"Lined Anticheat" is Lined's process-integrity layer. The detection and
prevention engine is UltimateAntiCheat by AlSch092.

- Upstream: <https://github.com/AlSch092/UltimateAntiCheat>
- Commit: `9f27a8a2cdf7f66e534f8070a491c093be1ddf68` (`main`, cloned 2026-12-05)
- License: GNU AGPL-3.0 — see `LICENSE` here. Lined is itself AGPL-3.0, so the
  combined work stays under that single license. Keep `LICENSE`, the per-file
  headers and this note in any redistribution.

## What is used

The engine is built as the `lined_anticheat` static library and linked into
`LinedAnticheat.exe`. That is upstream's recommended deployment: a separate
DLL could be proxied or swapped out, a static library cannot.

The translation units are upstream's `LibRelease` set. The rest of the checkout
is vendored as-is for re-syncing, but nothing below is compiled into Lined:

| Not built | Why |
| --- | --- |
| `main.cpp` | upstream's own entry point |
| `SplashScreen.cpp`, `UltimateAnticheat.rc` | the splash screen needs the resource script and is never called by the library |
| `Server/`, `DLLs/`, `LibTest/`, `MiscFiles/`, `UltimateAnticheat.*` | upstream's backend and Visual Studio test harness |

`Obscure/ASMStubs.asm` **is** built (MASM, x64). The engine's virtual machine
dispatches through `VM_Call`/`VM_Jmp`, which are those stubs, so the library does
not link without them.

The `Libs/*.lib` binaries are the static release builds upstream ships
(`libcurl.lib`, `zlib.lib`, `brotlienc/brotlidec/brotlicommon.lib`); no `.dll`
is needed at run time because of that. The engine is built with its networking support
compiled in; whether it dials a backend is decided by the `Settings` in
`anticheat_win32.cpp`.

## Changes from upstream

Only re-branding and packaging, so the diff stays small and easy to re-apply on
a re-sync:

| File | Change |
| --- | --- |
| `Core/AntiCheatLib.cpp` | the three start-up refusal dialogs (administrator, Secure Boot, test signing) now read "Lined Anticheat" and speak to a player instead of telling them to edit a `Settings` flag; the matching log lines were shortened |
| `Core/AntiCheat.cpp` | the same three dialogs (the file is not compiled, but keeping it uniform avoids a stale brand in the tree) |
| `Common/Settings.hpp` | the optional kernel driver is `LinedAnticheat.sys` rather than `UltimateKernelAnticheat.sys` |
| `.gitignore` | removed: it ignores `*.lib` and would have dropped the static libraries the link needs |

Deliberately left alone: the per-file `//Part of UltimateAntiCheat - AlSch092`
headers and `LICENSE` (AGPL attribution — they are the licence, not branding),
and the two blacklist feed URLs that point at upstream's maintained
`BlacklistedDriverList.txt` / `BlacklistedBytePatternList.txt` — Lined has no
copies of those, so rewriting the URLs would only break detection updates.

The `gameCode` passed to `Initialize` (`GAMECODE-COOLGAME1`) is the wire
identifier a backend keys on, not branding, so it is unchanged; set it in
`Core/AntiCheatLib.cpp` if a Lined backend expects a different one.
 Everything Lined-specific lives in
`native/src/platform/anticheat_win32.{h,cpp}`: the branding, the `Settings` the
client runs with, the launch-parent allowlist, and start/stop. Branding of the
engine's own dialogs and log is handled by that file, not by patching the
vendored tree, so re-syncing with upstream stays a straight copy.

## Re-syncing

Replace this directory with a fresh checkout of the commit above, keep this
file, and re-check the source list in `native/CMakeLists.txt` against upstream's
`LibRelease` configuration (it is the `ClCompile` list in
`UltimateAnticheat.vcxproj`, minus `main.cpp` and `SplashScreen.cpp`).
