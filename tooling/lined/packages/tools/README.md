# tools for internal development use

## Bins

- json-edit: A CLI tool to edit JSON files such as package.json, used by the release workflow to stamp build versions

## `tool` subcommands

Run with `tool <name>`:

- sync-remote: Sync upstream dependency sources and catalog versions from `.upstream-versions.json`
- install-global-cli: Install the local build of the global `lined` CLI. The tool
  reuses an existing `~/.lined` install. Otherwise, it uses the split
  platform data directory.
- brand-vite: Apply Lined branding patches to the synced vite source (also runs at the end of sync-remote)
- local-npm-registry: Serve locally packed checkout packages behind a real registry HTTP interface for snapshot tests, ecosystem e2e, and local `lined migrate`/`lined create` iteration

## Local npm registry

See the [contributing guide](../../CONTRIBUTING.md#test-lined-migrate--lined-create-through-a-local-npm-registry) for local build and usage commands.

[`src/local-npm-registry.ts`](src/local-npm-registry.ts) packs the checkout, serves its tarballs through a registry HTTP interface, and proxies other packages upstream.

- Served versions use an old publish time so package-manager minimum-release-age checks allow local builds immediately.
- Wrapped commands use temporary Yarn Berry and bun caches to avoid reusing stale local builds with the same package version.
- The server also backs [PTY snapshot cases](../../crates/lined_cli_snapshots/tests/cli_snapshots/README.md) and [ecosystem e2e tests](../../ecosystem-ci/patch-project.ts). Snapshots use recorded test packages and a run-scoped response cache. `local-registry = true` additionally serves the packed checkout; ecosystem and standalone runs retain upstream version merging.
- Refresh the small snapshot registry fixtures explicitly with `node packages/tools/src/record-snapshot-registry.ts`. See the [fixture documentation](../../crates/lined_cli_snapshots/tests/cli_snapshots/registry/README.md).
