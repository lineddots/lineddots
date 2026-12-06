# Lined

Our fork of [Vite+](https://github.com/voidzero-dev/vite-plus) — the unified toolchain behind
Vite, Vitest, Oxlint, Oxfmt, Rolldown, tsdown and oxc-node — rebranded as `lined`.

**Generated tree, do not hand-edit.** Edit `scripts/build-lined.mjs` and regenerate:

```sh
git clone --depth 1 https://github.com/voidzero-dev/vite-plus.git .lined-src/vite-plus
npm run lined:build
```

| | |
| --- | --- |
| Upstream | voidzero-dev/vite-plus |
| Commit | `5e52047dec15182f6127634e4227325385504ecd` |
| Licence | MIT, `LICENSE` verbatim |
| Files | 1332 |
| Rewritten | 786 files, 11.7 MB |

## What the rebrand changes

| Upstream | Lined |
| --- | --- |
| `vp`, `vpx`, `vpr` binaries | `lined`, `linedx`, `linedr` |
| `vp_*` crates | `lined_*` |
| `VP_*` environment variables | `LINED_*` |
| `vite-plus` npm package | `lined` |
| `@voidzero-dev/vite-plus-core` / `-prompts` / `-tools` | `@lined/core` / `@lined/prompts` / `@lined/tools` |
| `create-vite-plus` | `create-lined` |
| `vitePlus` config key, `VITE_PLUS` | `lined`, `LINED` |
| `Vite+` product name | `Lined` |

## What the rebrand leaves alone

- `LICENSE` and the VoidZero copyright.
- Upstream URLs (`voidzero-dev/*`, `viteplus.dev`, `vite.plus`) — they still have to resolve.
- The names of the bundled sub-tools (Vite, Vitest, Oxlint, Oxfmt, Rolldown, tsdown, oxc-node)
  and `vite.config.ts`, which is the config file those tools read.

## Building the `lined` binary

`rust-toolchain.toml` pins `nightly-2026-08-02` with `rust-src` and two `*-none` targets;
`.cargo/config.toml` enables `-Z bindeps`. Cargo takes Rolldown as a **path** dependency
(`./rolldown/crates/rolldown_binding`), so the tree builds only once the pinned upstream
checkouts exist. They are gitignored and created by the repo's own `sync-remote`:

```sh
cd tooling/lined
rustup toolchain install                            # honours rust-toolchain.toml
pnpm install
node packages/tools/src/index.ts sync-remote        # rolldown/vite/oxc-node at .upstream-versions.json
cargo build --release -p lined_cli                  # → target/release/lined
```

This compiles Rolldown and Oxc from source: a long first build and a multi-GB `target/`
directory, both gitignored. `npm run lined:build` keeps `target/` and the sibling
checkouts when it regenerates this tree.

## Status

Source fork only. The `lined` command this project runs today is still `tooling/vite`
(our fork of the Vite 8.4.1 bundle) until this tree is built and the scripts are pointed at
its binary.
