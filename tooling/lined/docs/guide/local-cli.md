# Project-local CLI

Different from [global `lined` cli](/guide/global-cli), the `lined` is a npm package which contains the project-local `lined` CLI and the integrated frontend toolchain. Install it as a development dependency when you want the toolchain version recorded in the project's manifest and lockfile, or when you do not want to install the standalone global CLI.

The local package includes Vite, Rolldown, Vitest, Oxlint, Oxfmt, tsdown, the Lined task runner, and package-manager commands. It requires an existing Node.js runtime and package manager.

## Install

For most of use cases, we recommend to use Lined cli to install in a project or create a new project. Learn more in [Creating a Project](/guide/create) and [Migrate to Lined](/guide/migrate).

::: code-group

```bash [pnpm]
pnpm create lined
```

```bash [npm]
npm create lined@latest
```

```bash [Yarn]
yarn create lined
```

```bash [Bun]
bun create lined
```

:::

Run its binary through your package manager. For example:

```bash
./node_modules/.bin/lined migrate --help
./node_modules/.bin/lined check
```

The documentation uses bare `lined` commands for readability. Without the global CLI, prefix interactive commands with your package manager's local-binary executor, such as `pnpm exec`.

See [how to install and run the local CLI without public internet access](/guide/ci#offline-ci-with-a-private-registry).

### Manual Installation

If you are manually migrating a project to Lined, install `lined` as a development dependency:

::: code-group

```bash [npm]
npm install -D lined
```

```bash [Yarn]
yarn add -D lined
```

```bash [pnpm]
pnpm add -D lined
```

```bash [Bun]
bun add -D lined
```

:::

Add overrides to your package manager so that other packages resolve the Lined versions. Alias `vite` to `@lined/core`, setting `<core-version>` to the core version that the installed `lined` uses, shown by `lined toolchain lined-core`. Pin `vitest` to `<vitest-version>`, using the bundled version shown by `lined toolchain vitest` so the whole project shares a single Vitest copy with `lined test`. Without the `vitest` pin, a dependency or workspace package can pull a different Vitest than the bundled runner, splitting Vitest's internals (mocks, `expect`, runner state):

::: code-group

```yaml [pnpm-workspace.yaml]
overrides:
  vite@*: npm:@lined/core@<core-version> # Match the version from lined toolchain lined-core
  vitest@*: <vitest-version> # Match the version from lined toolchain vitest
```

```json [npm / Bun package.json]
"overrides": {
  "vite": "npm:@lined/core@<core-version>",
  "vitest": "<vitest-version>"
}
```

```json [Yarn package.json]
"resolutions": {
  "vite": "npm:@lined/core@<core-version>",
  "vitest": "<vitest-version>"
}
```

:::

::: warning Existing direct dependencies with npm
If your npm project already lists `vite` in `dependencies` or `devDependencies`, change that entry to the same alias as `overrides.vite`. npm requires a direct dependency and its override to use the [same dependency specification](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#overrides). Otherwise, `npm install` fails with `EOVERRIDE`.

For example, update an existing `vite` development dependency as follows. Keep the other dependencies in your manifest:

```json [package.json]
{
  "devDependencies": {
    "vite": "npm:@lined/core@<core-version>",
    "lined": "<lined-version>"
  },
  "overrides": {
    "vite": "npm:@lined/core@<core-version>",
    "vitest": "<vitest-version>"
  }
}
```

If you also declare `vitest` directly, set its dependency entry to the exact version in `overrides.vitest`. Run `npm install` after these changes to update the lockfile and installed dependencies.
:::

::: details Why are these settings needed?

Dependencies and plugins can import `vite` or `vitest` directly, even when your own code imports from `lined`. These overrides align their dependencies with the toolchain Lined uses:

- The `vite` alias directs those imports to Lined's core package. Separate Vite instances can break runtime identity checks: [issue #1391](https://github.com/voidzero-dev/vite-plus/issues/1391) reported TanStack Start returning 404s because an `instanceof` check crossed two copies. [PR #2617](https://github.com/voidzero-dev/vite-plus/pull/2617) addresses the CLI side by sharing Vite through the same alias.
- The core version encodes the bundled Vite version. Its major and minor are the Vite major and minor, and its patch is the Vite patch times 1000 plus a release counter. For example, core `8.3.5000` bundles Vite `8.3.5`. Package managers compare this version with the `vite` peer ranges of plugins, so a plugin that supports the bundled Vite passes the check. With pnpm and Yarn, a plugin that does not support it still gets a peer warning. npm applies `overrides.vite` to peer dependencies too, so npm does not report an incompatible `vite` peer, and Bun does not report peer problems. [Issue #2806](https://github.com/voidzero-dev/vite-plus/issues/2806) describes the earlier `1.x` versions, which failed every check.
- The exact `vitest` pin keeps dependencies and `lined test` on the same Vitest version, avoiding separate mocks, `expect` instances, and runner state. [PR #2365](https://github.com/voidzero-dev/vite-plus/pull/2365) documents this requirement for manual installation.

Keep the core alias aligned with the core version of your installed `lined` and update the Vitest pin to match its bundled version when upgrading. [Issue #2356](https://github.com/voidzero-dev/vite-plus/issues/2356) describes how dependency bots can update these packages independently and leave incompatible versions installed together.

:::

## Best Practices

We recommend using the [global CLI](/guide/global-cli) together with the project-local CLI. The global CLI makes `lined` available directly in your terminal and delegates development commands such as `lined dev`, `lined build`, and `lined test` to the project's installed `lined` package. This gives you convenient access to the toolchain while keeping its version controlled by the project. You can also use only the project-local CLI if you prefer.

For open-source projects or any project with collaborators, we recommend adding `package.json` scripts that call `lined`, whether you use both CLIs or only the project-local CLI. Inside scripts, `lined` resolves automatically from `node_modules/.bin`:

```json [package.json]
{
  "scripts": {
    "dev": "lined dev",
    "check": "lined check",
    "test": "lined test",
    "build": "lined build"
  }
}
```

After installing the project's dependencies, contributors can run these scripts through their package manager, such as `pnpm run dev` or `npm run dev`, without being required to install the global CLI.

## What It Includes

The project-local CLI can be used independently for:

- [`lined dev`](/guide/dev), [`lined build`](/guide/build), and [`lined preview`](/guide/build) with Vite and Rolldown
- [`lined check`](/guide/check), [`lined lint`](/guide/lint), and [`lined fmt`](/guide/fmt) with Oxc
- [`lined test`](/guide/test) with Vitest
- [`lined pack`](/guide/pack) with tsdown
- [`lined toolchain`](/guide/upgrade#show-the-toolchain) for inspecting the versions bundled with the project-local package
- [`lined run`](/guide/run) and task caching across workspaces
- [package-manager commands](/guide/package-management/) using the Node.js runtime already active in your shell
- [`lined create`](/guide/create), [`lined migrate`](/guide/migrate), and project configuration commands

The local package cannot manage the machine-level Lined installation. The `lined env`, `lined upgrade`, and `lined implode` commands require the [global CLI](/guide/global-cli). Upgrade or remove a local-only installation through your package manager.

## Add the Global CLI Later

You can install the global CLI at any time without changing the project's dependency. Commands such as `lined dev`, `lined build`, and `lined test` will continue to use the project's installed `lined` version.

See [Use Both CLIs Together](/guide/global-cli#use-both-clis-together) for the selection rules.
