# CLI Package Build Architecture

This document explains how `lined` is built and how it re-exports from `@lined/core` (bundled vite/rolldown/tsdown) and from upstream `vitest` to serve as a drop-in replacement for `vite`.

## Overview

The CLI package uses a **4-step build process**:

1. **tsdown Build** - Bundle all CLI entry points via tsdown
2. **NAPI Binding Build** - Compile Rust code to native Node.js bindings
3. **Core Package Export Sync** - Re-export `@lined/core` under `./client`, `./types/*`, etc.
4. **Test Package Export Sync** - Re-export upstream `vitest` under `./test/*`

This architecture allows users to import everything from a single package (`lined`) as a drop-in replacement for `vite`, without needing to know about the separate `@lined/core` bundle or `vitest`.

## Core Dependency Identity

The CLI declares its core dependency as `vite`, using
`workspace:@lined/core@*` in the workspace and an exact npm
alias in packed releases. Runtime imports and generated shims use `vite` and
its subpaths. This gives the CLI and plugins the same dependency name and
avoids separate core instances under the alias and canonical package name.

`resolve-core.ts` resolves the alias from the selected CLI package and checks
that the core version matches the exact alias in the CLI manifest. The core
version encodes the bundled Vite version, so it differs from the CLI version
(see [Core Version](../core/BUNDLING.md#core-version)). It also checks any Vite
dependency declared by the command's target project. An incidental hoisted peer
does not trigger project validation. These checks run before Vite or packaging
commands start. Keep the canonical name in release metadata and alias targets
to identify the published package.

For npm projects without overrides, pin a declared `vite` alias to the exact
core version that the installed `lined` uses. With a `1.x` core, npm
replaced a tagged alias such as `npm:@lined/core@latest` with
upstream Vite to satisfy Vitest's peer range. The encoded core version
satisfies that range, so npm now keeps the alias on the core. The CLI still
rejects upstream Vite and a core version that differs from its alias, and
directs users to `lined migrate`, which writes an exact alias and the
package-manager overrides. The npm fixtures check shared core identity with an
exact alias, a tagged alias, and no project alias.

## Build Steps

### Step 1: tsdown Build (`buildWithTsdown`)

Bundles all CLI entry points using tsdown (configured in `tsdown.config.ts`). The config defines two builds:

**ESM build** — bundles all entry points to `dist/`:

- Public API entries: `bin`, `index`, `define-config`, `fmt`, `lint`, `pack`, `pack-bin`
- Global command entries: `create`, `migrate`, `version`, `config`, `hooks`, `mcp`, `staged`
- All third-party dependencies are inlined at build time
- Only packages that must be resolved at runtime stay external (NAPI binding, `vite`, `vitest`, `oxfmt`, `oxlint`)
- Code splitting creates shared chunks for code used by multiple entries
- DTS (`.d.ts`) files are generated for all entries

**CJS build** — produces dual-format output for:

- `define-config.ts` → `dist/define-config.cjs`
- `index.cts` → `dist/index.cjs`

**Input**: `src/**/*.ts`, `src/**/*.cts`
**Output**: `dist/*.js`, `dist/*.cjs`, `dist/*.d.ts`, `dist/*-<hash>.js` (shared chunks)

### Step 2: NAPI Binding Build (`buildNapiBinding`)

Builds native Rust bindings using `@napi-rs/cli`:

```typescript
const cli = new NapiCli();
await cli.build({
  packageJsonPath: '../package.json',
  cwd: 'binding',
  platform: true,
  release: process.env.LINED_CLI_DEBUG !== '1',
  esm: true,
});
```

**Input**: `binding/*.rs` (Rust source)
**Output**: `binding/*.node` (platform-specific binaries)

The build generates platform-specific native binaries and formats the generated JavaScript wrapper with `oxfmt`.

### Step 3: Core Package Export Sync (`syncCorePackageExports`)

Creates shim files that re-export from `@lined/core`, enabling this package to be a drop-in replacement for upstream `vite`. This is critical for compatibility with existing Vite plugins and configurations.

**Prerequisites**: The core package must be built first (its `dist/vite/` directory must exist). See [Core Package Bundling](../core/BUNDLING.md) for details on how the core package bundles vite, rolldown, and tsdown.

**Export paths created**:

| Export Path          | Type       | Description                                                                             |
| -------------------- | ---------- | --------------------------------------------------------------------------------------- |
| `./client`           | Types only | Triple-slash reference for ambient type declarations (CSS modules, asset imports, etc.) |
| `./module-runner`    | JS + Types | Re-exports the Vite module runner for SSR/environments                                  |
| `./internal`         | JS + Types | Re-exports internal Vite APIs                                                           |
| `./dist/client/*`    | JS         | Client runtime files (`.mjs`, `.cjs`)                                                   |
| `./types/*`          | Types only | Type-only re-exports using `export type *`                                              |
| `./types/internal/*` | Blocked    | Set to `null` to prevent access to internal types                                       |

**Shim file examples**:

```typescript
// dist/client.d.ts (triple-slash reference for ambient types)
/// <reference types="vite/client" />

// dist/module-runner.js
export * from 'vite/module-runner';

// dist/types/importMeta.d.ts (type-only export)
export type * from 'vite/types/importMeta.d.ts';
```

**Note on export ordering**: In `package.json`, the `./types/internal/*` export (set to `null`) must appear before `./types/*` for correct precedence. More specific patterns must precede wildcards.

### Step 4: Test Package Export Sync (`syncTestPackageExports`)

Reads Vitest's exports plus the Playwright and Preview provider packages and creates re-export shims under `./test/*`.

Ship `vite` as a dependency alias for the same `@lined/core` version. Vitest v5 requires a `vite` peer. Yarn users must be able to install `lined` without adding `vite` or `vitest` to their project. Keep the alias in `dependencies`, not `devDependencies`.

The main surface mirrors Vitest `5.0.1`, except for package metadata and wildcard
exports. Export tests snapshot the final keys. Lined 1.0 removes the legacy
`coverage`, `reporters`, `environments`, and `snapshot` aliases under
`lined/test/`. Run `lined migrate` to replace imports from either `vitest/*`
or `lined/test/*` with the `node` or `runtime` entry:

| Removed path suffix        | Replacement              |
| -------------------------- | ------------------------ |
| `coverage`, `reporters`    | `lined/test/node`    |
| `environments`, `snapshot` | `lined/test/runtime` |

The `lined/test/mocker` shim re-exports `@vitest/mocker`; migration still
uses this path because Vitest v5 has no corresponding entry.

Playwright and Preview provider paths and `browser/providers/*` aliases remain
available. WebDriverIO has no Lined shims. Migration restores its legacy aliases
to the community-maintained `@vitest/browser-webdriverio` package. Keep the
optional peer declaration synchronized with Vitest's dependency metadata.
The `plugins/*` compatibility paths mirror public exports of their named
standalone packages and retain upstream type declarations.

Removed runner, suite, expect-plugin, and internal module-runner paths have no
partial shim. Use `TestRunner` and `expect` from `lined/test` where the root
API supports the old symbol. The migration reports uses without a replacement.
The resolver uses an explicit package allowlist, so standalone `@vitest/expect`,
deprecated `@vitest/ws-client`, and `@vitest/istanbul-lib-*` dependencies keep
their own project resolution.

Inline projects inherit the declaring config's Lined plugins. Independent
projects (`extends: false` or an external base) receive their own plugins.
Referenced configs that use `defineConfig` or `defineProject` receive the same
integration, including nested projects. Raw referenced configs retain upstream
resolution and its soft coverage-version warning when no Lined hook runs.

```typescript
// For each vitest export like "./node"
// Creates a shim file: dist/test/node.js
export * from 'vitest/node';

// For each @vitest/browser-* provider, two shim surfaces are projected:
//   dist/test/browser-playwright.js          (matches old wrapper path)
//   dist/test/browser/providers/playwright.js (alias path)
export * from '@vitest/browser-playwright';
```

Provider `.d.ts` shims are NOT bare re-exports — see the [Provider Type Identity](#why-provider-dts-shims-are-inlined) note below.

**Input**: resolved `vitest/package.json` exports plus each `@vitest/browser-*` package's exports (all resolved via `createRequire`)
**Output**: `dist/test/*.js`, `dist/test/*.d.ts`, updated `package.json` exports

---

## Output Structure

```
packages/cli/
├── dist/
│   ├── bin.js                # CLI entry point (bundled)
│   ├── index.js              # Main entry (ESM, bundled)
│   ├── index.cjs             # Main entry (CJS)
│   ├── index.d.ts            # Type declarations
│   ├── define-config.js      # Config helper (ESM)
│   ├── define-config.cjs     # Config helper (CJS)
│   ├── define-config.d.ts
│   ├── fmt.js                # Re-exports oxfmt
│   ├── lint.js               # Re-exports oxlint types
│   ├── pack.js               # Re-exports lined-core/pack
│   ├── pack-bin.js           # tsdown CLI for `lined pack`
│   ├── create.js             # Global command: lined create
│   ├── migrate.js            # Global command: lined migrate
│   ├── version.js            # Global command: lined --version
│   ├── config/bin.js         # Global command: lined config
│   ├── hooks/bin.js          # Global command: lined hooks
│   ├── mcp.js                # Global command: lined mcp
│   ├── staged/bin.js         # Global command: lined staged
│   ├── *-<hash>.js           # Shared chunks (code splitting)
│   ├── versions.js           # Generated tool versions
│   ├── client.d.ts           # ./client types (triple-slash ref)
│   ├── module-runner.js      # ./module-runner shim
│   ├── internal.js           # ./internal shim
│   ├── client/               # Synced client runtime files
│   ├── types/                # Synced type definitions
│   └── test/                 # Synced test exports
├── binding/
│   ├── index.js              # NAPI binding JS wrapper
│   ├── index.d.ts            # NAPI type declarations
│   └── *.node                # Platform-specific binaries
└── bin/
    └── lined                    # Shell entry point
```

---

## NAPI Targets

The CLI builds native bindings for the following platform targets:

| Target                       | Platform | Architecture | Output File                       |
| ---------------------------- | -------- | ------------ | --------------------------------- |
| `aarch64-apple-darwin`       | macOS    | ARM64        | `lined.darwin-arm64.node`     |
| `x86_64-apple-darwin`        | macOS    | x64          | `lined.darwin-x64.node`       |
| `aarch64-unknown-linux-gnu`  | Linux    | ARM64 glibc  | `lined.linux-arm64-gnu.node`  |
| `aarch64-unknown-linux-musl` | Linux    | ARM64 musl   | `lined.linux-arm64-musl.node` |
| `x86_64-unknown-linux-gnu`   | Linux    | x64 glibc    | `lined.linux-x64-gnu.node`    |
| `x86_64-unknown-linux-musl`  | Linux    | x64 musl     | `lined.linux-x64-musl.node`   |
| `aarch64-pc-windows-msvc`    | Windows  | ARM64        | `lined.win32-arm64-msvc.node` |
| `x86_64-pc-windows-msvc`     | Windows  | x64          | `lined.win32-x64-msvc.node`   |

These targets are defined in `package.json` under the `napi.targets` field.

---

## Rolldown Native Binding Integration

The CLI package integrates with Rolldown at the native binding level, allowing lined to ship as a self-contained package without requiring users to install separate `@rolldown/binding-*` packages.

### Conditional Compilation

Rolldown bindings are **optionally** compiled into the lined native module via Cargo feature flags.

**In `binding/Cargo.toml`**:

```toml
[dependencies]
rolldown_binding = { workspace = true, optional = true }

[features]
rolldown = ["dep:rolldown_binding"]
```

**In `binding/src/lib.rs`**:

```rust
#[cfg(feature = "rolldown")]
pub extern crate rolldown_binding;
```

### Build-Time Feature Activation

`build.ts` enables the `rolldown` and `oxc-node` features for every binding build:

```typescript
// In build.ts
const bindingFeatures = ['rolldown', 'oxc-node'];
await cli.build({
  // napi-rs passes each entry as a separate cargo argument after one `--features`.
  features: [bindingFeatures.join(',')],
  release: process.env.LINED_CLI_DEBUG !== '1',
});
```

With the features enabled, the build:

1. Compiles `rolldown_binding` and the vendored `oxc-node` crate into the `.node` file
2. Extracts `napi.dtsHeader` from rolldown's package.json for type definitions
3. Prepends custom type definitions to the generated `.d.ts` file

### Why Conditional Compilation?

| Build Type                                    | Features            | Use Case                                     |
| --------------------------------------------- | ------------------- | -------------------------------------------- |
| `cargo check` / `cargo test -p lined-cli` | None                | Faster Rust iteration without Rolldown       |
| `pnpm build` (debug or release)               | `rolldown,oxc-node` | Full binding with bundled Rolldown and hooks |

### Module Specifier Rewriting

During release builds, the core package rewrites each supported `@rolldown/binding-*` import to the matching Lined platform package (see `packages/core/build-support/rewrite-rolldown-binding.ts`):

**Transformation examples**:

| Original Import                    | After Rewrite                            |
| ---------------------------------- | ---------------------------------------- |
| `@rolldown/binding-darwin-arm64`   | `@lined/darwin-arm64`   |
| `@rolldown/binding-linux-x64-gnu`  | `@lined/linux-x64-gnu`  |
| `@rolldown/binding-win32-x64-msvc` | `@lined/win32-x64-msvc` |

This means:

1. The bundled rolldown code in `@lined/core/rolldown` resolves native bindings through core's own declared optional dependencies (injected at publish time by `publish-native-addons.ts`)
2. Users don't need to install separate `@rolldown/binding-*` platform packages
3. The platform `.node` file contains both lined task runner and rolldown bindings

### Native Binding Contents

A binding built by `pnpm build` contains:

| Component          | Source                             | Purpose                                     |
| ------------------ | ---------------------------------- | ------------------------------------------- |
| `vt`               | `packages/cli/binding/src/lib.rs`  | Task runner session management              |
| `rolldown_binding` | `rolldown/crates/rolldown_binding` | Rolldown bundler NAPI bindings              |
| `oxc_node`         | `oxc-node/src/lib.rs`              | `linedx <script>` loader hooks, as `oxcNode.*` |

### oxc-node Script Loader

`linedx <script>` runs TypeScript through [oxc-node](https://github.com/oxc-project/oxc-node), vendored like Rolldown (see [the RFC](../../rfcs/linedx-script-execution.md)):

- `sync-remote` clones it into `oxc-node/` at the hash in `packages/tools/.upstream-versions.json`; CI checks it out in `.github/actions/clone`.
- The root `Cargo.toml` links it with `default-features = false`, so it registers no NAPI exports and declares no global allocator, and excludes `oxc-node/` from the workspace, so upstream code is not held to workspace lints. `binding/src/oxc_node.rs` forwards the functions the loader uses under an `oxcNode` namespace, so nothing collides with Rolldown's `transform`. Upstream exposes the frozen tsconfig APIs to embedders without registering NAPI exports. `packages/tools/src/patch-oxc-node.ts` aligns the `oxc` dependency and AST predicate with the workspace's Oxc version.
- `src/script-preload.ts` (the `--require` entry), `src/script-register.ts` (the `--import` entry), and `src/script-esm-hooks.ts` are adapted from oxc-node's `register.mjs` and `esm.mjs`. They load the hooks from this binding, pass `linedx --tsconfig` through `initializeLoader()`, and resolve oxc-node's runtime helpers from `@oxc-project/runtime`, a `lined` dependency. Off-thread ESM hooks receive the preload's frozen tsconfig and dependency policy because each thread has a separate loader context.
- `src/register.ts` exposes `lined/register` for `node --import`. It loads the emitted `script-preload.cjs` and then `script-register.js` by runtime path, so Node.js caches the same registrations used by `linedx`. Keep those paths external to the bundle and list `dist/register.js` in the package's `sideEffects`. The entry skips Node.js internal loader threads to avoid recursively registering a loader through `NODE_OPTIONS`. See the [preload RFC](../../rfcs/script-import-loader.md).
- oxc-node's `packages/core/watch-report.mjs` and `signal-ack.mjs` (`@oxc-node/core/watch-report` and `/signal-ack`) are imported from the vendored source and bundled into the loader, so watch mode gets the reports in the format the binding records them.
- `src/script-watch.ts` (`dist/script-watch.js`, `linedx --watch`) bundles oxc-node's watcher, `packages/cli/src/watch` (`@oxc-node/cli/watch`), from the vendored source the same way, and runs it with the loader entries next to it. It imports upstream's `watch.d.ts` for types, and a `tsdown.config.ts` plugin swaps in the sources, so type checking never reaches code written against upstream's `@types/node`.
- `pirates`, the CommonJS hook, is bundled into `dist`.

### Export Chain

Rolldown subpaths are exported by `@lined/core`, not `lined`. In projects that alias `vite` to core, they are available as `vite/rolldown` and `vite/rolldown/*`. See [Core Package Bundling](../core/BUNDLING.md#release-build-native-binding-rewriting) for the native binding resolution chain.

### Platform-Specific Publishing

Native bindings are published as separate platform packages for optimal install size:

| Platform          | Published Package                          |
| ----------------- | ------------------------------------------ |
| macOS ARM64       | `@lined/darwin-arm64`     |
| macOS x64         | `@lined/darwin-x64`       |
| Linux ARM64 glibc | `@lined/linux-arm64-gnu`  |
| Linux ARM64 musl  | `@lined/linux-arm64-musl` |
| Linux x64 glibc   | `@lined/linux-x64-gnu`    |
| Linux x64 musl    | `@lined/linux-x64-musl`   |
| Windows ARM64     | `@lined/win32-arm64-msvc` |
| Windows x64       | `@lined/win32-x64-msvc`   |

These are automatically installed via `optionalDependencies` based on the user's platform. `publish-native-addons.ts` injects the exact-pinned entries into both `lined` (via napi-rs prePublish) and `@lined/core` during publish; the committed package.json files carry none of them.

See `publish-native-addons.ts` for the publishing pipeline.

### Global installation lockfile

The release workflow publishes native bindings, prompts, and core first. It then
publishes `lined` with the `staging` tag and waits until that exact version is
installable. `generate-install-lockfile.ts` runs pnpm `10.34.7`, the same version
used by the installer, in an isolated `lined-global` wrapper directory. The wrapper
pins `lined` to the release version. `pnpm install --lockfile-only` generates
a standard `pnpm-lock.yaml` from the published registry metadata. The script
copies its contents unchanged to `lined-install-lock.yaml` for packaging. The
lockfile includes package integrity and optional dependencies for all supported
platforms.

The workflow saves the lockfile in the `installation-lockfile` artifact before
publishing any global CLI package. Release retries restore that lockfile. If the
artifact is unavailable, the generator can recover the same lockfile from an
already published global platform package. The local CLI is already published,
so retries do not need to preserve or repack a local CLI archive.

Build artifact uploads replace earlier build artifacts when a failed job runs
again, but retries preserve the saved installation lockfile.
Package publication skips versions that npm already accepted, including during
its scanning window. A retry resumes uploads to a draft GitHub release and
leaves an already published GitHub release and its assets unchanged.

Each global CLI platform package and standalone release archive carries the
lockfile beside `lined`. After the global packages propagate, the workflow runs
`npm dist-tag add "lined@${VERSION}" latest`. The installer continues to
select the previous release until this step. The `staging` tag remains available
for inspecting the most recently staged version.

Tag promotion uses npm `11.21.0` with OIDC. The `lined` trusted publisher for
`release.yml` must enable **Allow npm dist-tag**, in addition to its existing
publish permission. See [npm's trusted publishing documentation](https://docs.npmjs.com/trusted-publishers/#managing-dist-tags-with-trusted-publishing).
This is a distribution tag named `staging`, not the separate `npm stage publish`
approval flow.

Bootstrap scripts hand the binary and its companion to self-setup, which uses
`--frozen-lockfile`. Upgrades use the same lockfile. A standalone binary or an
older upgrade client can recover it from the verified platform package. Older
packages without a companion retain their existing installation behavior. The
release-age override remains `0` so a new release can be installed immediately.

Preview builds pack the local packages and global CLI platform packages into
separate artifacts. The trusted publishing workflow first publishes the local
CLI and its dependencies under their exact commit version. It omits the PR URL
from this phase, so the bridge exposes the commit version without moving the
`pr-<number>` tag. A job without publishing credentials then runs the same pnpm
lockfile generator against the registry bridge and bundles the result into the
global CLI packages. The bridge supplies the published archive integrity and
content-addressed URLs directly; the generator does not predict them.

The workflow saves the prepared global packages before publishing them and
reuses that artifact on retries. If a new run has no saved artifact, it recovers
the lockfile from an already published global platform package before attempting
a new pnpm resolution. A final publishing job validates and rebuilds
those global packages, then updates the PR tag. Both publishing jobs re-check PR
authorization and do not run dependency installation or preview code. The fork
approval gate precedes both jobs. Global CLI packages stay outside the locked
local CLI dependency graph, so adding the companion cannot change a hash in the
lockfile.

Use **Re-run failed jobs** to resume a failed release or preview publication.
The release reuses the successful version check against `lined@latest`.
Preview retries still require the same PR head, an open PR, and the
`preview-build` label. If the build artifacts expire, start a new preview build.

---

## Core Package Export Sync Details

### Why Shim Files?

The CLI package creates thin shim files that re-export from `@lined/core` rather than bundling the actual code. This approach:

1. **Enables drop-in replacement** - Users can replace `vite` with `lined` without changing imports
2. **Keeps packages in sync** - No need to rebuild CLI when core package changes
3. **Reduces duplication** - No file copying, just re-exports
4. **Preserves module resolution** - Node.js resolves to the actual core package

**Note**: The `@lined/core` package itself bundles multiple upstream projects (vite, rolldown, tsdown). See [Core Package Bundling](../core/BUNDLING.md) for details.

### Export Mapping (Core)

| Upstream Vite Export | CLI Package Export        | Description                                |
| -------------------- | ------------------------- | ------------------------------------------ |
| `vite/client`        | `lined/client`        | Ambient types for HMR, CSS modules, assets |
| `vite/module-runner` | `lined/module-runner` | SSR/Environment module runner              |
| `vite/internal`      | `lined/internal`      | Internal APIs                              |
| `vite/dist/client/*` | `lined/dist/client/*` | Client runtime files                       |
| `vite/types/*`       | `lined/types/*`       | Type definitions                           |

### Type-Only Exports

For `./types/*` exports, shim files use `export type *` syntax (TypeScript 5.0+) to ensure only type information is re-exported:

```typescript
// dist/types/importMeta.d.ts
export type * from 'vite/types/importMeta.d.ts';
```

This is important because `./types/*` only exposes `.d.ts` files and should never include runtime code.

### Internal Types Blocking

The `./types/internal/*` export is set to `null` in package.json to block access to internal type definitions:

```json
"./types/internal/*": null,
"./types/*": { "types": "./dist/types/*" }
```

The `syncTypesDir()` helper skips the top-level `internal` directory when creating shims, since access is blocked at the exports level.

### Client Types (Triple-Slash Reference)

The `./client` export uses a triple-slash reference instead of a regular export because Vite's `client.d.ts` contains ambient type declarations (for CSS modules, assets, etc.) that should be globally available:

```typescript
// dist/client.d.ts
/// <reference types="vite/client" />
```

This allows TypeScript to pick up types like `import.meta.hot`, CSS module types, and asset imports without explicit imports.

---

## Test Package Export Sync Details

### Why Shim Files?

Instead of copying vitest's dist files, we create thin shim files that re-export from `vitest`. This approach:

1. **Keeps packages in sync** - No need to rebuild CLI when vitest is upgraded
2. **Reduces duplication** - No file copying, just re-exports
3. **Preserves module resolution** - Node.js resolves to the actual installed vitest

### Export Mapping (Test)

Every entry under vitest's own `exports` is shimmed under `./test/*` (wildcard exports and `./package.json` are skipped). The shim is purely a re-export — `lined/test` and friends are aliases for the matching subpath of upstream `vitest`. Examples:

| Vitest Export    | CLI Package Export       |
| ---------------- | ------------------------ |
| `vitest`         | `lined/test`         |
| `vitest/browser` | `lined/test/browser` |
| `vitest/node`    | `lined/test/node`    |
| `vitest/config`  | `lined/test/config`  |
| `vitest/runtime` | `lined/test/runtime` |

The full set is regenerated on every build from the upstream vitest `package.json`, so the exact list tracks vitest itself.

In addition to vitest's own exports, the official browser providers have these aliases:

| Provider Package             | CLI Package Exports                                                                |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| `@vitest/browser-playwright` | `lined/test/browser-playwright`, `lined/test/browser/providers/playwright` |
| `@vitest/browser-preview`    | `lined/test/browser-preview`, `lined/test/browser/providers/preview`       |

Each provider's own subpaths (e.g. `./context`) are mirrored under both alias prefixes.

Browser-context runtime aliases re-export `vitest/browser`, the virtual entry used by Vitest v5. This applies to provider `/context` paths, `./test/browser/context`, `./test/context`, and `./test/plugins/browser-context`. Their declarations retain the upstream browser-context types and module augmentations. The upstream `@vitest/browser/context` JavaScript file is now an error stub, not the browser runtime.

`@vitest/browser` and `@vitest/browser-preview` are bundled runtime dependencies. Playwright stays an optional peer and a development dependency for shim generation. Migration keeps the Playwright provider in the user's dependencies, aligns it with bundled Vitest, and ensures its framework peer.

Lined 1.0 has no WebDriverIO exports or shims. Users import from the community-maintained `@vitest/browser-webdriverio` and manage its versions and peers. The optional peer declaration remains synchronized with Vitest's dependency metadata; the development dependency supports compatibility tests only. Migration restores legacy provider aliases to the community package and moves legacy runtime `/context` aliases to the shared `lined/test/browser/context` entry.

#### Why provider d.ts shims are inlined

Provider `.d.ts` shims are NOT plain `export * from '@vitest/browser-playwright'` re-exports — they inline the upstream `.d.ts` content with `vitest/node` / `vitest/browser` / `@vitest/browser*` bare specifiers rewritten to relative paths inside `dist/test/`. The two private shims `dist/test/_at-vitest-browser.d.ts` and `dist/test/_at-vitest-browser/context.d.ts` re-export `@vitest/browser`/`@vitest/browser/context` and are referenced from those rewrites.

This avoids a pnpm-edge type-identity split: when the upstream `.d.ts` is loaded by reference (`export * from '@vitest/browser-playwright'`), TypeScript resolves its internal `import { BrowserProvider } from 'vitest/node'` through the provider package's own pnpm-edge, which can be a different vitest copy than the one a user's `vite.config.ts` sees through `lined`. The mismatch produces two structurally identical but nominally distinct `BrowserProvider` types, so `provider: playwright()` fails the user's typecheck. Rewriting the specifiers routes every type import through lined's own subpath shims, guaranteeing a single vitest identity across the user's whole config.

The copied Playwright declarations still import `playwright` directly. Declare it as an optional peer of `lined`, matching the provider's upstream peer range, so isolated dependency layouts can resolve these types from the copied files.

### Conditional Export Handling

The sync handles complex conditional exports with `import`/`require`/`node`/`types` conditions.

**Vitest's main export** (`"."`):

```json
".": {
  "import": { "types": "...", "node": "...", "default": "..." },
  "require": { "types": "...", "default": "..." }
}
```

**Becomes CLI package export** (`"./test"`):

```json
"./test": {
  "import": {
    "types": "./dist/test/index.d.ts",
    "node": "./dist/test/index.js",
    "default": "./dist/test/index.js"
  },
  "require": {
    "types": "./dist/test/index.d.cts",
    "default": "./dist/test/index.cjs"
  }
}
```

For each condition, appropriate shim files are created:

- `.js` for ESM imports
- `.cjs` for CommonJS requires
- `.d.ts` / `.d.cts` for type declarations

### Shim File Contents

**ESM shim** (`dist/test/browser.js`):

```javascript
export * from 'vitest/browser';
```

**CJS shim** (`dist/test/index.cjs`):

```javascript
module.exports = require('vitest');
```

**Type shim** (`dist/test/browser.d.ts`):

```typescript
import 'vitest/browser';
export * from 'vitest/browser';
```

Note: Type shims include a side-effect import to preserve module augmentations (e.g., `toMatchSnapshot` on the `Assertion` interface).

---

## Build Dependencies

| Package        | Purpose                          |
| -------------- | -------------------------------- |
| `@napi-rs/cli` | NAPI build toolchain for Rust    |
| `oxfmt`        | Code formatting for generated JS |
| `tsdown`       | TypeScript bundling              |

---

## Debug Mode

To build with debug (unoptimized) Rust bindings:

```bash
LINED_CLI_DEBUG=1 pnpm build
```

This sets `release: false` in the NAPI build options, producing larger but faster-to-compile debug binaries.

---

## Build Commands

```bash
# Build the CLI package (requires core package to be built first)
pnpm -C packages/cli build

# Build from monorepo root (builds all dependencies first)
pnpm build --filter lined

# Debug build
LINED_CLI_DEBUG=1 pnpm -C packages/cli build
```

---

## Package Exports

After building, the CLI package exports:

| Export Path                 | Description                         |
| --------------------------- | ----------------------------------- |
| `.`                         | Main entry (CLI utilities)          |
| `./client`                  | Client types (ambient declarations) |
| `./module-runner`           | Vite module runner for SSR          |
| `./internal`                | Internal Vite APIs                  |
| `./dist/client/*`           | Client runtime files                |
| `./types/*`                 | Type definitions                    |
| `./bin`                     | CLI binary entry point              |
| `./binding`                 | NAPI native binding                 |
| `./test`                    | Test package main entry             |
| `./test/browser`            | Browser testing utilities           |
| `./test/browser-playwright` | Playwright integration              |
| `./test/plugins/*`          | Plugin shims for pnpm overrides     |
| `./package.json`            | Package metadata                    |

See `package.json` for the complete list of exports.

---

## Technical Reference

### Build Flow

```
1. buildWithTsdown()         tsdown bundle -> dist/*.js, dist/*.d.ts
2. buildNapiBinding()        Rust -> binding/*.node (per platform)
3. syncCorePackageExports()  Read core pkg dist -> dist/client/, dist/types/
   ├── createClientShim()        Triple-slash reference for ./client
   ├── createModuleRunnerShim()  JS + types for ./module-runner
   ├── createInternalShim()      JS + types for ./internal
   ├── syncClientDir()           Shims for ./dist/client/*
   └── syncTypesDir()            Type-only shims for ./types/*
4. syncTestPackageExports()  Read test pkg exports -> dist/test/*
   ├── createShimForExport()     Generate shim files
   ├── createConditionalShim()   Handle import/require conditions
   └── updateCliPackageJson()    Update exports in package.json
```

### Key Constants

```typescript
// Core package name for Vite compatibility exports
const CORE_PACKAGE_NAME = '@lined/core';
const CORE_IMPORT_SPECIFIER = 'vite';

// Test package name for re-exports (vitest itself, not a bundled wrapper)
const TEST_PACKAGE_NAME = 'vitest';
```

### Package.json Exports Management

The `exports` field in `package.json` has two categories: **manual** and **automated**.

#### Manual exports

All non-`./test*` exports are manually maintained in `package.json`. These fall into two groups:

**CLI-native exports** — point to CLI's own bundled TypeScript (built by `buildWithTsdown()` via tsdown):

| Export           | Description                |
| ---------------- | -------------------------- |
| `.`              | Main entry (CLI utilities) |
| `./bin`          | CLI binary entry point     |
| `./binding`      | NAPI native binding        |
| `./lint`         | Lint utilities             |
| `./pack`         | Pack utilities             |
| `./package.json` | Package metadata           |

**Core shim exports** — point to shim files auto-generated by `syncCorePackageExports()` that re-export from `@lined/core`. The shim files are regenerated on each build, but the `package.json` entries themselves are manual:

| Export               | Description                                                             |
| -------------------- | ----------------------------------------------------------------------- |
| `./client`           | Triple-slash reference for ambient type declarations (CSS modules, etc) |
| `./module-runner`    | Vite module runner for SSR/environments                                 |
| `./internal`         | Internal Vite APIs                                                      |
| `./dist/client/*`    | Client runtime files                                                    |
| `./types/internal/*` | Blocked (`null`) to prevent access to internal types                    |
| `./types/*`          | Type-only re-exports                                                    |

**Note**: The core package's own exports (which the shims point to) are generated upstream by `packages/tools/src/sync-remote-deps.ts`. See [Core Package Bundling](../core/BUNDLING.md) for details.

#### Automated exports (`./test/*`)

All `./test*` exports are fully managed by `syncTestPackageExports()`. The build script:

1. Reads vitest's `package.json` exports (resolved via `createRequire`)
2. Creates shim files in `dist/test/`
3. Removes old `./test*` exports from `package.json`
4. Merges in newly generated test exports
5. Relies on the existing `dist` entry to include the generated `dist/test` shims
