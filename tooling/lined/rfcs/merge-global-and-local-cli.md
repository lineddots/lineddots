# RFC: Merge Global and Local CLI into a Single Package

## Background

Previously, the CLI was split across two npm packages:

- **`lined`** (`packages/cli/`) — The local CLI, installed as a project devDependency. Handles build, test, lint, fmt, run, and other task commands via NAPI bindings to Rust.
- **`lined-cli`** (`packages/global/`) — The global CLI, installed to `~/.lined/`. Handles create, migrate, version, and package manager commands. Had its own NAPI binding crate, rolldown build, install scripts, and snap tests.

The Rust binary `lined` (`crates/lined_global_cli/`) acted as the entry point, delegating to `packages/global/dist/index.js` which detected the local `lined` installation and forwarded commands accordingly.

**Problems with the two-package approach:**

1. Two separate NAPI binding crates with overlapping dependencies
2. Two separate build pipelines (tsc for local, rolldown for global)
3. Two npm packages to publish and version
4. A JS shim layer (`dist/index.js`) for detecting/installing local lined
5. Complex CI workflows to build, test, and release both packages
6. Duplicated utilities and types across packages

## Goals

1. Merge `packages/global/` (`lined-cli`) into `packages/cli/` (`lined`)
2. Publish a single npm package: `lined`
3. Unify the NAPI binding crate
4. Replace the JS shim with direct Rust resolution via `oxc_resolver`
5. Simplify CI build and release pipelines
6. Keep all existing functionality working

## Architecture (After Merge)

### Single Package: `packages/cli/` (`lined`)

```
packages/cli/
├── bin/lined                    # Node.js entry script
├── binding/                  # Unified NAPI binding crate (migration, package_manager, utils)
├── src/
│   ├── bin.ts                # Unified entry point for both local and global commands
│   ├── create/               # lined create command (from global)
│   ├── migration/            # lined migrate command (from global)
│   ├── version.ts            # lined --version (from global)
│   ├── utils/                # Shared utilities (from global-utils)
│   ├── types/                # Shared types (from global-types)
│   ├── resolve-*.ts          # Local CLI tool resolvers
│   └── ...                   # Other local CLI source files
├── dist/                     # tsc output (local CLI)
│   ├── bin.js                # Compiled entry point
│   └── global/               # rolldown output (global CLI chunks)
│       ├── create.js
│       ├── migrate.js
│       └── version.js
├── install.sh / install.ps1  # Global install scripts
├── templates/                # Project templates
├── rules/                    # Oxlint rules
├── snap-tests/               # Local CLI snap tests
└── snap-tests-global/        # Global CLI snap tests
```

### Global Install Directory (`~/.lined/`)

The global install directory uses a wrapper package pattern. Each version directory
declares `lined` as an npm dependency instead of extracting its internals directly.
This decouples the `lined` binary from lined's internal file layout.

```
~/.lined/
├── bin/
│   └── lined                            # Symlink to current/bin/lined
├── current -> <version>/             # Symlink to active version
├── <version>/
│   ├── bin/
│   │   ├── lined                        # Rust binary (from CLI platform package)
│   │   └── lined-install-lock.yaml      # Published installation lockfile
│   ├── package.json                  # Wrapper: { "dependencies": { "lined": "<version>" } }
│   ├── pnpm-lock.yaml                # Working copy restored from bin/lined-install-lock.yaml
│   └── node_modules/
│       ├── lined/                # Installed as npm dependency
│       │   ├── dist/bin.js           # JS entry point (found by Rust binary)
│       │   ├── dist/global/          # Bundled global commands
│       │   ├── binding/              # NAPI loader
│       │   ├── templates/            # Project templates
│       │   ├── rules/                # Oxlint rules
│       │   └── package.json          # Real lined package.json
│       ├── @lined/            # Platform package (via optionalDeps)
│       │   └── lined-<platform>/ # Contains .node NAPI binary
│       └── [other transitive deps]
├── env, env.fish, env.ps1            # Shell PATH configuration
└── packages/                         # Globally installed packages (lined install -g)
```

**Install flows:**

- **Production** (`curl -fsSL https://lineddots.up.railway.app | bash`):
  Downloads the CLI platform archive from `@lined/cli-{platform}`
  and extracts the binary and its bundled `lined-install-lock.yaml`. The script
  delegates to the binary's self-setup, which generates the wrapper `package.json`,
  restores `pnpm-lock.yaml`, and installs dependencies with managed pnpm and
  `--frozen-lockfile`. `install.ps1` uses the same flow on Windows.

- **Upgrade** (`lined upgrade`):
  Downloads the CLI platform archive with the binary and lockfile, generates the
  wrapper `package.json`, and restores the bundled lockfile before the frozen
  dependency install. pnpm downloads `lined` and its dependencies using the
  versions and integrity values recorded in that lockfile. The target's platform
  metadata supplies its Node.js pin through `vpNodeVersion`; older packages
  without this field use the running binary's installation default. See the
  [upgrade flow](./upgrade-command.md#step-4-extract-and-install) for validation
  and activation behavior.

- **Local dev** (`pnpm bootstrap-cli`):
  Copies `lined` binary, generates wrapper `package.json`, symlinks
  `node_modules/lined` to `packages/cli/` source with transitive deps
  symlinked from `packages/cli/node_modules/`.

- **CI** (`pnpm bootstrap-cli:ci --tgz <path>`):
  Copies `lined` binary, generates wrapper `package.json` with `file:` protocol
  refs to tgz files, runs `npm install`.

### Global Installation Lockfile

Each `@lined/cli-{platform}` package contains
`lined-install-lock.yaml` beside `lined` or `lined.exe`. Release and commit preview builds
both use this layout. Standalone release archives also include the companion.
The lockfile describes the global wrapper's `lined` dependency and its
transitive dependencies, including optional packages for all supported platforms.
CLI binary packages remain outside this dependency graph, so adding the lockfile
to them cannot change an integrity value recorded inside it.

Release builds publish the local CLI under `staging`, then use the installer's
pinned pnpm version to generate a standard lockfile from that published version.
The workflow promotes the local CLI to `latest` after the global packages are
available. Preview builds also publish the local CLI first, generate the lockfile
from the registry, then publish the global packages and update the PR tag.
Publishing retries reuse the prepared artifacts.
See [Global installation lockfile](../packages/cli/BUNDLING.md#global-installation-lockfile)
for the publication order and generator entry points.

The platform manifest advertises the companion with `vpInstallLockfile: true`.
Extraction fails if an advertised companion is missing. A standalone executable
or an older upgrade client can lose the companion; self-setup recovers it from
the exact platform package and verifies that archive's integrity. Companion
writes use a temporary file and atomic rename, so interrupted writes can be retried.
A successful frozen install records the companion's SHA-256 digest in
`node_modules/.lined-install-complete`. Self-setup reuses that install after an
upgrade or a later setup failure. Missing receipts or changed lockfiles require
another frozen install, even when `node_modules` already exists. Each install
attempt clears the receipt before it starts. Older packages without a companion
retain their existing installation behavior. Local development and already
bundled external installations keep their existing setup paths.

The installation's `.npmrc` keeps `minimum-release-age=0` so a newly published
version can be installed immediately. This does not change the versions recorded
in the installation lockfile. Generation and frozen installation pin all five
settings that pnpm checks in `lockfile.settings`:
`auto-install-peers=true`, `peers-suffix-max-length=1000`,
`exclude-links-from-lockfile=false`, `dedupe-peers=false`, and
`inject-workspace-packages=false`. Boolean values use command-line flags. The
numeric peer suffix limit uses subprocess environment overrides because pnpm
parses `--config` numbers as strings. Both override user files and inherited
environment values. Registry, authentication, and proxy settings remain inherited.
Frozen installation also sets `--lockfile=true` so user configuration cannot
disable the published lockfile.

`LINED_SETUP_SKIP_INSTALL_LOCKFILE=1` is an explicit emergency override for setup and
upgrades. It skips companion extraction, recovery, and restoration, then runs
pnpm with `--no-frozen-lockfile --lockfile=false`. The installer warns that it is
resolving dependencies again. The wrapper still pins the requested CLI version.
There is no automatic fallback after a frozen install fails.

A successful bypass writes `unlocked` to `node_modules/.lined-install-complete`,
instead of a lockfile digest. This lets upgrade handoff finish without repeating
dependency installation while the override is set. A later setup without the
override cannot reuse this receipt as a frozen install. Failed attempts clear
the receipt before running pnpm, as they do for frozen installs.

### Command Routing

The Rust `lined` binary (`crates/lined_global_cli/`) parses every command with clap (`crates/lined_global_cli/src/cli.rs`) and routes it down one of the paths below:

```mermaid
flowchart TD
    lined["lined &lt;command&gt;"]

    lined --> A["Category A<br/>Package Manager (Rust)"]
    lined --> B["Category B<br/>JS Script Commands"]
    lined --> C["Category C<br/>Local CLI Delegation"]
    lined --> G["Rust-native global commands"]

    A -->|"--global"| managed["commands::global<br/>managed install store"]
    A --> pm["lined_pm_cli::dispatch<br/>install, add, remove, update, ..."]

    B --> resolve
    B -->|"migrate: local older than global"| globalBin
    C --> resolve["oxc_resolver finds local lined"]
    resolve -->|found| localBin["local dist/bin.js"]
    resolve -->|not found| globalBin["global dist/bin.js"]
    localBin --> binTs
    globalBin --> binTs["bin.ts"]
    binTs --> js["B: create, migrate, config, hooks, staged<br/>→ dist/*.js"]
    binTs --> napi["C: dev, build, test, lint, fmt, check, pack, run, exec, preview, cache<br/>→ NAPI"]

    G --> toolchain["toolchain<br/>commands::toolchain"]
    toolchain -->|"local lined found"| C
    toolchain -->|"--global or no local"| manifest["render global toolchain.json in Rust"]
    G --> version["--version<br/>commands::version"]
    G --> env["env<br/>commands::env"]
    G --> selfmgmt["upgrade, implode<br/>commands::{upgrade, implode}"]
```

- **Category A (Package Manager)**: `install`, `add`, `remove`, `update`, `dedupe`, `outdated`, `why`, `info`, `link`, `unlink`, `dlx`, `pm <subcmd>` — clap definitions and dispatch live in the shared `crates/lined_pm_cli/` crate. Both the global CLI and the local CLI binding flatten `lined_pm_cli::PackageManagerCommand` into their top-level argument parser and call `lined_pm_cli::dispatch` to run the underlying package manager (pnpm/npm/yarn/bun). From the global `lined` binary these commands are handled entirely in Rust by `run_package_manager_command` and never reach `bin.ts`; the NAPI path is only taken when the local JavaScript entry point is invoked directly (for example `npx lined install`). The global CLI additionally intercepts the `--global` projections (`PackageManagerCommand::managed_global_command`) and serves them from the lined-managed install store in `commands::global` before delegating.
- **Category B (JS Script Commands)**: `create`, `migrate`, `config`, `hooks`, `staged` — implemented in JavaScript. Rust uses `oxc_resolver` to find the project's local `lined/dist/bin.js` and runs it with the managed Node.js runtime, falling back to the global installation's `dist/bin.js` when no local installation exists. The unified `bin.ts` entry point then loads the tsdown-bundled module for the command (entries are declared in `packages/cli/tsdown.config.ts`). `migrate` is the one exception to local-first resolution: `JsExecutor::delegate_migrate` compares versions and runs the global CLI instead when the project's local `lined` is older than the global `lined`.
- **Category C (Local CLI Delegation)**: `dev`, `build`, `test`, `lint`, `fmt`, `check`, `pack`, `run`, `exec`, `preview`, `cache` — forwarded to the local lined CLI through `commands::delegate`, which resolves `bin.js` the same way as Category B; `bin.ts` then routes them to the NAPI binding. `lint --init` and `fmt --init`/`--migrate` are forced to the global installation (`commands::delegate::execute_global`).
- **Rust-native global commands**: the remaining top-level variants are handled in Rust by the global binary. `env`, `upgrade`, and `implode` have no local counterpart; `--version` and `toolchain` also exist in the local CLI and are reached there when the JavaScript entry point is invoked directly (for example `npx lined --version`).
  - `toolchain` (`commands::toolchain`) is a hybrid: when `--global` is absent and a project-local `lined` resolves, it delegates to the local CLI like Category C; otherwise (`--global`, or no local installation) it loads and renders the global installation's `toolchain.json` directly in Rust rather than falling back through the global `bin.js`.
  - `--version` (`commands::version`) prints the `lined` binary version and the bundled tool versions directly from Rust; it never reaches `bin.ts`.
  - `env` (`commands::env`) manages Node.js versions, shims, and pins.
  - `upgrade` and `implode` (`commands::upgrade`, `commands::implode`) are the self-management commands for the `lined` binary and its install directory.

### Global scripts_dir Resolution (Rust)

The `lined` binary auto-detects the JS scripts directory from its own location:

```rust
// Auto-detect from binary location
// ~/.lined/<version>/bin/lined -> ~/.lined/<version>/node_modules/lined/dist/
let exe_path = std::env::current_exe()?;
let bin_dir = exe_path.parent()?;           // ~/.lined/<version>/bin/
let version_dir = bin_dir.parent()?;        // ~/.lined/<version>/
let scripts_dir = version_dir.join("node_modules").join("lined").join("dist");
```

### Local lined Resolution (Rust)

```rust
// Uses oxc_resolver to resolve lined/package.json from the project directory
// If found and dist/bin.js exists, runs the local installation
// Otherwise falls back to the global installation's dist/bin.js
fn resolve_local_lined(project_path: &AbsolutePath) -> Option<AbsolutePathBuf> {
    let resolver = Resolver::new(ResolveOptions {
        condition_names: vec!["import".into(), "node".into()],
        ..ResolveOptions::default()
    });
    let resolved = resolver.resolve(project_path, "lined/package.json").ok()?;
    let pkg_dir = resolved.path().parent()?;
    let bin_js = pkg_dir.join("dist").join("bin.js");
    if bin_js.exists() { AbsolutePathBuf::new(bin_js) } else { None }
}
```

### Unified Entry Point (`bin.ts`)

```typescript
// Global commands — handled by rolldown-bundled modules in dist/global/
if (command === 'create') {
  await import('./global/create.js');
} else if (command === 'migrate') {
  await import('./global/migrate.js');
} else if (command === '--version' || command === '-V') {
  await import('./global/version.js');
} else {
  // All other commands — delegate to Rust core via NAPI binding
  run({ lint, pack, fmt, vite, test, doc, resolveUniversalViteConfig, args });
}
```

## Changes Summary

### Completed

1. **Merged all source code** from `packages/global/` into `packages/cli/`:
   - `src/create/`, `src/migration/`, `src/version.ts` — Global commands
   - `src/utils/`, `src/types/` — Shared utilities and types (renamed from `global-utils`, `global-types`)
   - `binding/` — Unified NAPI crate with migration, package_manager, utils modules
   - `install.sh`, `install.ps1` — Install scripts
   - `templates/`, `rules/` — Assets
   - `snap-tests-global/` — Global snap tests

2. **Deleted `packages/global/`** entirely

3. **Updated Rust `lined` binary** (`crates/lined_global_cli/`):
   - Added `oxc_resolver` dependency for direct local lined resolution
   - Removed JS shim layer — no more `dist/index.js` intermediary
   - Updated all command entry points from `index.js` to `bin.js`
   - Changed `MAIN_PACKAGE_NAME` from `lined-cli` to `lined`
   - Scripts dir resolution: `version_dir/node_modules/lined/dist/`

4. **Restructured global install directory** (`~/.lined/<version>/`):
   - Wrapper `package.json` declares `lined` as a dependency
   - `lined` installed into `node_modules/` by npm (not extracted from tarball)
   - `.node` NAPI binaries installed via npm optionalDependencies (not manually copied)
   - Removed `extract_main_package()`, `strip_dev_dependencies()`, `MAIN_PACKAGE_ENTRIES`
   - Added `generate_wrapper_package_json()` for upgrade command
   - Install scripts extract `lined` and its companion lockfile, then delegate permanent installation to self-setup
   - Simplified `install-global-cli.ts`: symlink-based local dev, wrapper-based CI

5. **Updated build system**:
   - Added `rolldown.config.ts` to bundle global CLI modules into `dist/global/`
   - `treeshake: false` required for dynamic imports
   - Plugin to fix binding import paths in rolldown output
   - Simplified root `package.json` build scripts (removed global package steps)

6. **Updated CI/CD**:
   - Simplified `build-upstream` action (removed global package build steps)
   - Simplified `release.yml` (removed global package publish, now 3 packages instead of 4)
   - `get_cli_version()` reads from `node_modules/lined/package.json`

7. **Removed `vite` bin alias** — Only `lined` binary entry remains

8. **Updated package.json**:
   - Added runtime deps: `cross-spawn`, `picocolors`
   - Added devDeps from global: `semver`, `yaml`, `glob`, `minimatch`, `mri`, etc.
   - Added `snap-test-global` script
   - Added `files` entries: `AGENTS.md`, `rules`, `templates`

9. **Updated documentation**: `CLAUDE.md`, `CONTRIBUTING.md`

10. **Separated `lined` binary into dedicated CLI platform packages**:
    - `@lined/{platform}` packages now contain only the `.node` NAPI binding (~20MB)
    - `@lined/cli-{platform}` packages contain the `lined` Rust binary and its installation lockfile; Windows packages also include `lined-shim.exe`
    - `publish-native-addons.ts` creates and publishes both NAPI and CLI packages separately
    - Install scripts (`install.sh`, `install.ps1`) construct CLI package suffix directly instead of querying optionalDependencies
    - Upgrade registry (`registry.rs`) queries CLI packages directly instead of looking up optionalDependencies
    - Reduces download size for `npm install lined` (no longer includes unused `lined` binary)

11. **Brought all PM commands to the local CLI** via a shared `lined_pm_cli` crate:
    - Extracted clap definitions and dispatcher for every PM command (`install`, `add`, `remove`, `update`, `dedupe`, `outdated`, `why`, `info`, `link`, `unlink`, `dlx`, `pm <subcmd>`) into `crates/lined_pm_cli/`. Both `lined_global_cli` and the `packages/cli/binding/` NAPI crate flatten `PackageManagerCommand` into their top-level argument parser and call `lined_pm_cli::dispatch`.
    - Previously the local CLI binding only knew the `install` shortcut; every other PM command produced clap's "unknown subcommand" error. Now `npx lined add <pkg>`, `lined remove`, `lined pm publish`, etc. all work identically on global and local.
    - The global CLI keeps a thin wrapper for `--global` paths (`commands::env::global_install`) that intercepts before delegating to `lined_pm_cli::dispatch`. The local CLI delegates directly and bypasses the vite-task scheduler since PM operations don't need caching.
    - Deleted per-command modules `crates/lined_global_cli/src/commands/{add,remove,install,update,dedupe,outdated,why,link,unlink,dlx,pm}.rs`.
    - Mirrored one representative pnpm10 fixture per command into `packages/cli/snap-tests/` to lock in parity.

## Verification

- `cargo test -p lined_global_cli` — Rust unit tests pass
- `pnpm -F lined snap-test-local` — Local CLI snap tests pass
- `pnpm -F lined snap-test-global` — Global CLI snap tests pass
- `pnpm bootstrap-cli` — Full build and global install succeeds
- `LINED_VERSION=test bash packages/cli/install.sh` — Production install from npm works
- Manual testing: `lined create`, `lined migrate`, `lined --version`, `lined build`, `lined test` all work
