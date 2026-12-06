# Getting Started

Lined is the unified toolchain and entry point for web development.

It brings together [Vite](https://vite.dev/), [Vitest](https://vitest.dev/), [Oxlint](https://oxc.rs/docs/guide/usage/linter.html), [Oxfmt](https://oxc.rs/docs/guide/usage/formatter.html), [Rolldown](https://rolldown.rs/), [tsdown](https://tsdown.dev/), and [Vite Task](https://github.com/voidzero-dev/vite-task) in a single [`lined` package](/guide/local-cli) for a blazing fast frontend toolchain.

Lined also ships a [global `lined` CLI](/guide/global-cli) that manages Node.js and package managers and makes Lined easier to use across projects. You can use either CLI independently, but we recommend [using them together](/guide/global-cli#use-both-clis-together).

If you already have a Vite project, run [`lined migrate`](/guide/migrate) to migrate it to Lined, or give your coding agent our [migration prompt](/guide/migrate#migration-prompt).

Building with an AI assistant? View and copy a prompt to create a new project, migrate an existing project, or upgrade Lined:

<CopyPrompt />

## Install `lined` Globally

The commands below install the global `lined` CLI, which manages Node.js and package managers and makes `lined` available across projects. If you only need the frontend toolchain in a single project, you can install the [project-local CLI](/guide/local-cli#install) instead.

### macOS / Linux

```bash
curl -fsSL https://vite.plus | bash
```

### Windows

```powershell
irm https://vite.plus/ps1 | iex
```

Alternatively, download and run [`lined-setup.exe`](https://setup.viteplus.dev).

::: tip SmartScreen warning
The `lined-setup.exe` is not yet code-signed. Your browser may show a warning when downloading. Click **"..."** → **"Keep"** → **"Keep anyway"** to proceed. If Windows Defender SmartScreen blocks the file when you run it, click **"More info"** → **"Run anyway"**.
:::

The installer scripts and `lined-setup.exe` read [environment variables](/guide/global-cli#installation-variables) such as `LINED_VERSION` and `LINED_HOME`.

If you use Nushell with custom XDG directories, read the [Nushell startup requirements](/guide/global-cli#nushell-and-xdg-directories) before installing.

After installation, open a new shell and run:

```bash
lined help
```

::: info
Lined will manage your global Node.js runtime and package manager. If you'd like to opt out of this behavior, run `lined env off`. If you realize Lined is not for you, type `lined implode`, but please [share your feedback with us](https://discord.gg/cAnsqHh5PX).
:::

::: details Using a minor platform (CPU architecture, OS) ?

Prebuilt binaries are distributed for the following platforms (grouped by [Node.js v24 platform support tier](https://github.com/nodejs/node/blob/v24.x/BUILDING.md#platform-list)):

- Tier 1
  - Linux x64 glibc (`x86_64-unknown-linux-gnu`)
  - Linux arm64 glibc (`aarch64-unknown-linux-gnu`)
  - Windows x64 (`x86_64-pc-windows-msvc`)
  - macOS x64 (`x86_64-apple-darwin`)
  - macOS arm64 (`aarch64-apple-darwin`)
- Tier 2
  - Windows arm64 (`aarch64-pc-windows-msvc`)
- Experimental
  - Linux x64 musl (`x86_64-unknown-linux-musl`)
- Other
  - Linux arm64 musl (`aarch64-unknown-linux-musl`)

If a prebuilt binary is not available for your platform, installation will fail with an error.

On Alpine Linux (musl), you need to install `libstdc++` before using Lined:

```sh
apk add libstdc++
```

This is required because the managed [unofficial-builds](https://unofficial-builds.nodejs.org/) Node.js runtime depends on the GNU C++ standard library.

:::

## Quick Start

With the global CLI installed, create a project, install dependencies, and use the default commands:

```bash
lined create  # Create a new project
lined install # Install dependencies
lined dev     # Start the dev server
lined check   # Format, lint, type-check
lined test    # Run JavaScript tests
lined build   # Build for production
```

You can also run `lined` on its own to open the interactive command line. In a local-only setup, run the same commands through your package manager, such as `pnpm exec lined check`.

## Core Commands

Lined covers the full frontend development cycle, from starting a project through development, checks, tests, and production builds. Most commands are available from both distributions; machine-level environment and self-management commands require the global CLI.

### Set Up a Project

- [`lined create`](/guide/create) creates new apps, packages, and monorepos.
- [`lined migrate`](/guide/migrate) moves existing projects onto Lined.
- [`lined install`](/guide/package-management/install) installs dependencies with the right package manager.
- [`lined add`](/guide/package-management/add), [`lined remove`](/guide/package-management/remove), [`lined update`](/guide/package-management/update), [`lined dedupe`](/guide/package-management/dedupe), [`lined outdated`](/guide/package-management/outdated), [`lined list`](/guide/package-management/list), [`lined why`](/guide/package-management/why), and [`lined info`](/guide/package-management/info) cover the rest of the package-management workflow.
- [`lined link`](/guide/package-management/link), [`lined unlink`](/guide/package-management/unlink), [`lined rebuild`](/guide/package-management/rebuild), and [`lined pm <command>`](/guide/package-management/) provide lower-level package-manager operations.

### Project Toolchain

- [`lined check`](/guide/check) runs format, lint, and type checks together.
- [`lined lint`](/guide/lint) and [`lined fmt`](/guide/fmt) run the individual checks directly.
- [`lined test`](/guide/test) runs tests with Vitest.
- [`lined dev`](/guide/dev) starts the development server powered by Vite.
- [`lined build`](/guide/build) builds apps, and [`lined preview`](/guide/build) previews the production build locally.
- [`lined pack`](/guide/pack) builds libraries or standalone artifacts.
- [`lined toolchain`](/guide/upgrade#show-the-toolchain) shows the active project toolchain; use `--global` to inspect the global installation instead.
- [`lined run`](/guide/run) runs tasks across workspaces with caching.
- [`lined cache clean`](/guide/cache) clears task cache entries.
- [`lined exec`](/guide/linedx) runs local project binaries, while [`lined dlx`](/guide/package-management/dlx) and [`linedx`](/guide/linedx) download and run package binaries.
- [`lined config`](/guide/commit-hooks) installs the Git hook dispatcher and configures agent integration.
- [`lined hooks`](/guide/commit-hooks) manages the Git hook dispatcher, and [`lined staged`](/guide/commit-hooks) runs checks on staged files.
- [Monorepo Guide](/guide/monorepo) covers multi-package project structure and commands.

### Global CLI

- [`lined env`](/guide/env) manages Node.js and package-manager environments, and [`lined node`](/guide/env) runs scripts with the resolved environment.
- [`lined upgrade`](/guide/upgrade) updates the global `lined` installation itself.
- [`lined implode`](/guide/implode) removes the global `lined` installation and related Lined data from your machine.

### Workflow

- [IDE Integration](/guide/ide-integration), [CI](/guide/ci), and [Docker](/guide/docker) cover common development and deployment environments.

### Reference

- [Troubleshooting](/guide/troubleshooting) covers common command, configuration, and integration problems.

::: info
Lined ships with many predefined commands such as `lined build`, `lined test`, and `lined dev`. These commands are built-in and cannot be changed. If you want to run a command from your `package.json` scripts, use `lined run <command>` or `linedr <command>`.

[Learn more about `lined run`.](/guide/run)
:::
