# Update Lined

Updating `lined` and its related project dependencies. To upgrade the global `lined` binary, see [Upgrading Lined](/guide/upgrade).

## Update with Migrate

The recommended way to update a project is to use `lined migrate`, which keeps the toolchain dependencies aligned.

Before updating the project's dependencies, [run the target migrator through your package manager](./migrate.md#without-the-global-cli).

If your global CLI is newer than the project's version, running `lined migrate` upgrades the project to that global version instead:

```bash
lined migrate
```

On a project that is already on Lined, migrate does a toolchain version upgrade only: it re-pins `lined`, the `vite` -> `@lined/core` alias, and the `vitest` pin to the versions bundled with the CLI running the migration, across every workspace package. It skips the first-time setup steps (git hooks, editor and agent files, lint migration), so a version bump does not re-touch things you already configured. Pass `--full` to also run that setup.

## Manually Updating

Update `lined` and the `vite` alias to `@lined/core` together. The two packages have different versions: the core version encodes the bundled Vite version (for example, `8.3.5000` for Vite `8.3.5`). Read the alias that a `lined` version uses before you install it:

```bash
npm view lined@<version> dependencies.vite
# npm:@lined/core@<core-version>
```

Set the `vite` alias to that value. Update these entries wherever they are declared in your workspace, including overrides or catalogs, then install dependencies to refresh the lockfile. Also [update the Vitest pin](#updating-the-vitest-pin) to match the bundled version. After the install, `lined toolchain lined-core` shows the same core version.

### Dependency Bots

Dependabot and Renovate see `lined` and the `vite` alias as two separate dependencies with different versions. A bot can update one without the other. Lined then stops before it runs a Vite command and asks you to run `lined migrate`.

Renovate can group eligible Lined and Vitest updates in one PR. On the first migration, `lined migrate` checks your existing JSON, JSONC, or JSON5 Renovate config. For a project that already uses Lined, run `lined migrate --full` to check it again. If `group:lined` is missing, an interactive run asks before adding it to `extends` and defaults to **Yes**. A non-interactive run adds it automatically. In `.json5` files, the edit preserves existing comments, quotes, and formatting.

If your config names a single preset as a string, the migration keeps it first in the new `extends` list. To enable grouping manually, append the [`group:lined` preset](https://docs.renovatebot.com/presets-group/#groupviteplus) after your existing presets.

```json [renovate.json]
{
  "extends": ["config:recommended", "group:lined"]
}
```

Renovate can still propose a Vitest release before Lined bundles it. Before you merge a bot update, check that the `vite` alias matches the output of `npm view lined@<version> dependencies.vite` and that the [Vitest pin](#updating-the-vitest-pin) matches the bundled version. If either version differs, run `lined migrate` on the bot's branch. Migrate pins the matching alias, the overrides, and the Vitest version.

Without the global CLI, run the `lined` commands on this page through your package manager, for example `pnpm exec lined toolchain vitest`.

### Updating the Vitest Pin

If you migrated with `lined migrate`, your project pins `vitest` to an exact version so the whole project shares a single Vitest copy with the bundled `lined test` runner. The pin lives in your package manager's override block:

- **npm / Bun:** a `vitest` entry under `overrides` in `package.json`
- **Yarn:** a `vitest` entry under `resolutions` in `package.json`
- **pnpm:** a `vitest@*` entry under `overrides` in `pnpm-workspace.yaml`. If your `package.json` already has a `pnpm` field, the entry lives under `pnpm.overrides` in `package.json` instead. pnpm ignores `pnpm-workspace.yaml` overrides when `package.json` defines `pnpm.overrides`.

A Lined release can bump the bundled Vitest. Because that pin also applies to `lined`'s own `vitest` dependency, an out-of-date pin keeps installing the previous runner even after you upgrade `lined` — splitting Vitest's internals (mocks, `expect`, runner state) between the pinned copy and the one `lined test` loads.

After upgrading `lined`, re-pin `vitest` to the version Lined now bundles. Check that version with:

```bash
lined toolchain vitest
```

Then set the `vitest` override to that exact version and reinstall dependencies.

::: details Why pnpm overrides use `@*`
Under pnpm the managed keys use an explicit `@*` range (`vite@*`, `vitest@*`). pnpm applies an override by replacing the declared spec on every manifest, importer manifests included. A bare key matches any spec, including `catalog:`. The `@*` range keeps the override on the semver ranges that transitive and peer declarations use, and leaves `catalog:` references intact. `lined up` therefore no longer rewrites them to a concrete version.
:::

## Preview Builds

After [installing a preview build of the global CLI](/guide/upgrade#global-lined-preview), run migrate in the project to move its local `lined` onto the same build:

```bash
lined migrate
```

Migrate writes the bridge registry to `.npmrc`. For Yarn Berry, it writes the registry to `.yarnrc.yml`. It pins `lined` and the `vite` alias to the matching `0.0.0-commit.<sha>` version. The `vite` alias points to `@lined/core`. Commit the registry line if the project CI must test the preview.

After the install, run `lined toolchain` to show the selected versions. After testing, set `lined` to `latest` and the `vite` alias to `npm:@lined/core@latest` wherever they are declared. Remove the preview bridge setting from `.npmrc` or `.yarnrc.yml`, restoring any previous registry. Then run `lined install`.
