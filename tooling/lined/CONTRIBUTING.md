# Contributing Guide

## Initial Setup

You'll need the following tools installed on your system:

- Node.js (version specified in [`.node-version`](.node-version))
- pnpm (version specified in the `packageManager` field of [`package.json`](package.json))
- Just
- CMake
- Rust and Cargo
- cargo-binstall

The root `.node-version` also supplies the Node.js version used to install the global CLI's JavaScript dependencies.
The dependency-upgrade workflow keeps this shared development, CI, and installer pin on Node.js 24.

If you haven't installed Node.js and pnpm, we recommend using Lined to manage them. See [environment management](https://viteplus.dev/guide/env) for details.

### macOS / Linux

If you haven't installed Node.js and pnpm, we recommend installing them with Lined:

```bash
curl -fsSL https://vite.plus | LINED_NODE_MANAGER=yes LINED_PM_MANAGER=yes bash
```

After installing Lined, restart your terminal to activate the `node` and `pnpm` shims.

You'll also need Just and CMake:

```bash
brew install just cmake
```

Install Rust & Cargo using rustup:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
cargo install cargo-binstall
```

Initial setup to install dependencies for Lined:

```bash
just init
```

### Nix (optional)

If you use [Nix](https://nixos.org/) with flakes enabled, you can use the dev shell defined in [`flake.nix`](flake.nix) instead of installing the tools above manually:

```bash
nix develop
just init
```

Known limitation: on NixOS, the browser-mode cases of `just snapshot-test` do not run because the Chromium binary downloaded by `playwright install` cannot start without its system libraries. These cases are covered by CI; every other check works in the dev shell.

### Windows

If you haven't installed Node.js and pnpm, we recommend installing them with Lined:

```powershell
$env:LINED_NODE_MANAGER = "yes"
$env:LINED_PM_MANAGER = "yes"
irm https://viteplus.dev/install.ps1 | iex
```

After installing Lined, restart your terminal to activate the `node` and `pnpm` shims.

You'll also need Just and CMake. You can install them using [winget](https://learn.microsoft.com/en-us/windows/package-manager/):

```powershell
winget install Casey.Just Kitware.CMake
```

Install Rust & Cargo from [rustup.rs](https://rustup.rs/), then install `cargo-binstall`:

```powershell
cargo install cargo-binstall
```

Initial setup to install dependencies for Lined:

```powershell
just init
```

**Note:** Run commands in PowerShell or Windows Terminal. Some commands may require elevated permissions.

## Build Lined and upstream dependencies

To create a release build of Lined and all upstream dependencies, run:

```bash
just build
```

## Git Hooks (optional)

Pre-commit checks are opt-in. Run `lined config` after a build to install the hook dispatcher; each commit then runs `lined staged` on staged files. `lined staged` loads its config from `vite.config.ts` and needs the built JS packages, so build first. Opt out with `lined hooks disable`, or skip one run with `LINED_GIT_HOOKS=0`. If husky was active in your clone before, run `git config --unset core.hooksPath` once first.

## Install the Lined Global CLI from source code

```bash
pnpm bootstrap-cli
lined --version
```

This builds all packages, compiles the Rust `lined` binary, and installs the CLI to `~/.lined`.

To switch back to a release version, use `lined upgrade --force` (`current` points to `local-dev-*` but the binary version may still match the release, so `--force` is needed)

```bash
lined upgrade --force
```

### Isolated CLI installation

For temporary local validation, use a separate installation and disable persistent shell/PATH changes. This applies to `pnpm bootstrap-cli`, `pnpm bootstrap-cli:ci`, and `pnpm install-global-cli`. `LINED_HOME` alone and `CI=true` do not prevent shell profile changes.

Apply the required build environment first. Run the installation and its checks in one subshell:

```sh
(
  set -e
  test_vp_home="$(mktemp -d)"
  trap 'rm -rf -- "$test_vp_home"' EXIT
  export LINED_HOME="$test_vp_home"
  export LINED_SELF_SETUP_NO_MODIFY_PATH=1
  pnpm bootstrap-cli
  export PATH="$LINED_HOME/bin:$PATH"
  lined --version
  # Run further checks that use this installation here.
)
```

## Validate the local build against a real project

Automated tests don't cover everything. Complex flows such as prompts, pickers, and scaffolding are also worth validating by running your work-in-progress CLI inside a real Lined project.

First, understand how `lined` picks which `lined` to run: for JS-backed commands (such as `lined create`), the global `lined` binary resolves `lined` from the project's `node_modules` first and only falls back to the global installation in `~/.lined`. If your test project has `lined` installed from npm, `pnpm bootstrap-cli` alone will not make it run your local code.

Build the local CLI package after each change:

```bash
pnpm -F lined build      # TypeScript + native NAPI binding
pnpm -F lined build-ts   # faster, when only TypeScript changed
```

### `pnpm link` the local package

Link your checkout into the test project. The global `lined` then delegates to the project-local CLI, and re-entrant `lined` sub-commands (for example `lined create` running `lined install` and `lined fmt` after scaffolding) resolve back to the same linked checkout:

```bash
cd /path/to/test-project
pnpm link /path/to/lined/packages/cli

lined create   # now runs your local checkout
```

Verify the link with `ls -l node_modules/lined` (it should be a symlink into your checkout). Notes:

- pnpm records the link as a `lined: link:...` override (in `pnpm-workspace.yaml` for workspace projects, otherwise under `pnpm.overrides` in `package.json`), so it survives later installs. Don't commit that override in the test project.
- `pnpm link` may also add a `packageManager` field to the test project's `package.json`; revert it if unwanted.
- Undo with `pnpm unlink lined`, or remove the override and run `pnpm install`.

### Test `lined migrate` / `lined create` through a local npm registry

`pnpm link` swaps the code inside an existing project, but `lined migrate` and `lined create` pin the exact CLI version and then _install_ it. Use the local npm registry to make your built checkout available to these commands.

```bash
pnpm build   # the served packages are built artifacts; rebuild after JS changes

# One-shot: wrap any command (from the project you want to migrate)
cd /path/to/test-project
node /path/to/lined/packages/tools/src/local-npm-registry.ts --pack -- lined migrate --no-interactive
node /path/to/lined/packages/tools/src/local-npm-registry.ts --pack -- lined create vite:application --no-interactive

# Or keep a server running for repeated commands (from the lined checkout)
pnpm local-registry --pack --serve
# copy the printed `export ...` lines into the shell where you run lined
```

`pnpm local-registry:ps` lists any registry processes still running; `pnpm local-registry:kill` stops them all and removes their leftover temp caches. See the [tool documentation](packages/tools/README.md#local-npm-registry) for implementation details and test integration.

The core package has its own version, which encodes the bundled Vite version (see [Core Version](packages/core/BUNDLING.md#core-version)). Between releases, `packages/core/package.json` can hold a version that npm does not have yet, for example after a bundled Vite upgrade. A locally built `lined create` or `lined migrate` without the local registry then writes a `vite` alias that npm cannot install. Use the local registry, which serves the packed core at that version.

### Global CLI (Rust) changes

`pnpm link` only swaps the JS side; the `lined` binary on `PATH` (and the Rust-backed commands it handles directly, such as package-manager commands) is still the installed binary. For changes to the Rust global CLI (`crates/`), follow [the source installation steps](#install-the-vite-global-cli-from-source-code), and combine with `pnpm link` when the change spans both layers.

## Workflow for build and test

You can run this command to build, test and check if there are any snapshot changes:

```bash
pnpm bootstrap-cli && pnpm test && git status
```

## CLI Snapshot Tests (PTY runner)

CLI output and interactive flows (prompts, pickers, keystrokes, ctrl-c) are tested with the PTY snapshot suite in `crates/lined_cli_snapshots/`. Every step runs in a real pseudo-terminal; snapshots are Markdown files compared with real pass/fail semantics. **Write new CLI tests here**, one fixture directory per scenario with a `snapshots.toml` declaring the cases.

```bash
# Build lined and run the whole suite
just snapshot-test

# Filter by trial name substring
just snapshot-test create

# Record or accept snapshot changes, then review the .md diffs like code
UPDATE_SNAPSHOTS=1 just snapshot-test create
```

The full case/step/interaction reference (including the `vpt` helper tool and milestone conventions for interactive tests) lives in `crates/lined_cli_snapshots/tests/cli_snapshots/README.md`; the design rationale is in `rfcs/interactive-snapshot-tests.md`.

## Submitting Pull Requests

Keep pull requests small and focused. Split changes that can be reviewed and merged independently into separate PRs. If one change depends on another, submit the dependent PR after its prerequisite has merged.

## Pull upstream dependencies

> [!NOTE]
>
> Upstream dependencies only need to be updated when an ["upgrade upstream dependencies"](https://github.com/voidzero-dev/vite-plus/pulls?q=is%3Apr+feat%28deps%29%3A+upgrade+upstream+dependencies+merged) pull request is merged.

To sync the latest upstream dependencies such as Rolldown and Vite, run:

```bash
pnpm tool sync-remote
just build
```

## macOS Performance Tip

If you are using macOS, add your terminal app (Ghostty, iTerm2, Terminal, …) to the approved "Developer Tools" apps in the Privacy panel of System Settings and restart your terminal app. Your Rust builds will be about ~30% faster.
