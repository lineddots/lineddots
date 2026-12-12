# Lined Guard (Windows)

An antivirus for Windows: our console, our engine source, our name.

- `guard.mjs` — a small local service (Node, no dependencies). It finds the
  engine, sends it files, and keeps findings, quarantine and history.
- `ui/` — the console: scan a folder, read findings, quarantine a file,
  restore it, delete it, update signatures, read past scans.
- `windows/` — the launcher that opens the console in its own window.
- `engine-src/` — the engine source, already ours. It started as ClamAV 1.5.5:
  the docs, tests, fuzzing and examples are gone, the programs are renamed, and
  the name on them is ours.

## Build

GitHub Actions builds it. There is no build step on your PC.

- [`.github/workflows/antivirus.yml`](../.github/workflows/antivirus.yml)
  builds `engine-src` on `windows-latest` with Visual Studio and vcpkg, checks
  the console code, and packs both parts into one zip. It is one job.
- Open the **Actions** tab, pick **Lined Guard (Windows)**, then
  **Run workflow**.
- Download `lined-guard-windows-x64` from **Artifacts** at the bottom of the
  run. That one file holds the engine and the console.
- Push a tag like `av-1.0.0` and the zip is also attached to a release.

## Start it

1. Unzip `lined-guard-windows-x64.zip` somewhere permanent. You get one folder
   named `Lined Guard` with the console at the top and the engine in
   `engine\`.
2. Double-click `windows\Lined Guard.cmd`.
3. To close it, double-click `windows\Stop Lined Guard.cmd`.

You install nothing else. The folder carries its own `node.exe`, the runtime the
console runs on, and the launcher uses that copy first.

The launcher starts the service without a console window, then opens the
console as an app window in Edge or Chrome. That window has no tabs and no
address bar, but the taskbar shows the browser icon, not a Lined Guard icon.
A true `.exe` needs a native shell with a browser inside (for example Electron),
which is a second copy of a browser; this route uses the Edge or Chrome that
Windows already has.

The service listens on `127.0.0.1:7712` and nothing else, because the console
can move and delete files.

## Give it an engine

The console speaks the engine socket protocol over TCP, which is how the
daemon works on Windows. With no engine, a scan stops and says so.

**Option 1: our build (already in the folder)**

1. The `engine\` folder holds `guardd.exe`, `guard-scan.exe` and
   `guard-update.exe`. The console looks in that folder by itself.
2. Fetch virus definitions:
   `engine\guard-update.exe --datadir="<folder>\db"`.
3. In the engine config set `TCPSocket 3310` and `TCPAddr 127.0.0.1`.
4. Start `engine\guardd.exe`, then start the console.

The console looks at `127.0.0.1:3310` by default.

**Option 2: an installed ClamAV**

1. Install ClamAV from <https://www.clamav.net/downloads>.
2. In `clamd.conf` set `TCPSocket 3310` and `TCPAddr 127.0.0.1`.
3. Run `clamd.exe`, then start the console.

With no daemon, the console falls back to `clamscan.exe` or `freshclam.exe` on
`PATH`. With neither, scans stop and say so.

## What the engine source changed

- deleted: docs, tests, fuzzing, examples, CI files, the Jenkinsfile, the
  upstream logo, the formatting helper, the mail filter, the Linux on-access
  daemon and the sample upload tool;
- renamed the programs and their folders: `guardd`, `guard-scan`, `guard-cli`,
  `guard-update`, `guard-sigtool`, `guard-bc`, `guard-top`, `guard-onacc`;
- replaced the product name and site in the sources and in the sample configs.

The shared library keeps the name `libclamav`, and the C symbols keep their
`cl_` names. Those are the interface that signatures and tools expect, and
other code in the tree includes `clamav.h`.

## Settings

Set these before you start the service. The launcher uses the defaults.

| Variable | Default | Meaning |
| --- | --- | --- |
| `GUARD_PORT` | `7712` | port the console serves on |
| `GUARD_HOST` | `127.0.0.1` | address to bind |
| `GUARD_DATA` | `%LOCALAPPDATA%\LinedGuard` | findings, quarantine and history |
| `GUARD_ENGINE_HOST` | `127.0.0.1` | engine host |
| `GUARD_ENGINE_PORT` | `3310` | engine port |
| `GUARD_BIN_DIR` | `engine\` next to `guard.mjs` | folder with `guard-scan.exe` and `guard-update.exe` |
| `GUARD_DB_DIR` | — | virus database folder |
| `GUARD_UPDATE_ARGS` | `--foreground` | extra arguments for the updater |

## Licence

The engine is ClamAV, which is GPL-2.0, and its licence files are kept in
`engine-src/` (`COPYING`, `COPYING.txt`). The console is our own code and talks
to the engine over a socket. If you give the built engine to anyone else, you
must keep its licence and source available.

## What was checked

The console, the engine protocol, scanning, quarantine, history and the screen
layout were run and checked on a Linux machine against a stand-in engine
socket, not against this engine source.

The engine now builds and packs on Windows in GitHub Actions; the last run of
the workflow passed and made `lined-guard-windows-x64.zip`. The built programs
and the launcher have not been started on a Windows machine yet, so a first
start there is still to do.
