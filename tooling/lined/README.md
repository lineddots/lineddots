<p align="center">
  <a href="https://viteplus.dev/#gh-light-mode-only" target="_blank" rel="noopener noreferrer">
    <img alt="Lined" src="./docs/public/logo.svg" width="412">
  </a>
  <a href="https://viteplus.dev/#gh-dark-mode-only" target="_blank" rel="noopener noreferrer">
    <img alt="Lined" src="./docs/public/logo-dark.svg" width="412">
  </a>
</p>

**The Unified Toolchain for the Web**
_runtime and package management, create, dev, check, test, build, pack, and monorepo task caching in a single dependency_

---

Lined is the unified entry point for local web development. It combines [Vite](https://vite.dev/), [Vitest](https://vitest.dev/), [Oxlint](https://oxc.rs/docs/guide/usage/linter.html), [Oxfmt](https://oxc.rs/docs/guide/usage/formatter.html), [tsrs](https://oxc.rs/docs/guide/usage/typechecker.html), [oxc-node](https://oxc.rs/docs/guide/usage/oxc-node.html), [Rolldown](https://rolldown.rs/), [tsdown](https://tsdown.dev/), and [Vite Task](https://github.com/voidzero-dev/vite-task) into one zero-config toolchain that also manages runtime and package manager workflows:

- **`lined env`:** Manage Node.js and package managers globally and per project
- **`lined install`:** Install dependencies with automatic package manager detection
- **`lined dev`:** Run Vite's fast native ESM dev server with instant HMR
- **`lined check`:** Run formatting, linting, and type checks in one command
- **`lined test`:** Run tests through bundled Vitest
- **`lined build`:** Build applications for production with Vite + Rolldown
- **`lined run`:** Run `package.json` scripts and monorepo tasks with caching and dependency-aware scheduling
- **`lined pack`:** Build libraries for npm publishing or standalone app binaries
- **`lined toolchain`:** Show the versions of Lined, Vite, Rolldown, Oxc, and other tools
- **`lined create` / `lined migrate`:** Scaffold new projects and migrate existing ones

All of this is configured from your project root and works across Vite's framework ecosystem.
Lined is fully open-source under the MIT license.

## Getting Started

Install Lined globally as `lined`:

For Linux or macOS:

```bash
curl -fsSL https://vite.plus | bash
```

For Windows:

```bash
irm https://viteplus.dev/install.ps1 | iex
```

`lined` handles the full development lifecycle such as package management, development servers, linting, formatting, testing and building for production.

## Configuring Lined

Lined can be configured using a single `vite.config.ts` at the root of your project:

```ts
import { defineConfig } from 'lined';

export default defineConfig({
  // Standard Vite configuration for dev/build/preview.
  plugins: [],

  // Vitest configuration.
  test: {
    include: ['src/**/*.test.ts'],
  },

  // Oxlint configuration.
  lint: {
    ignorePatterns: ['dist/**'],
  },

  // Oxfmt configuration.
  fmt: {
    semi: true,
    singleQuote: true,
  },

  // Vite Task configuration.
  run: {
    tasks: {
      'generate:icons': {
        command: 'node scripts/generate-icons.js',
        cache: {
          env: ['ICON_THEME'],
        },
      },
    },
  },

  // `lined staged` configuration.
  staged: {
    '*': 'lined check --fix',
  },
});
```

This lets you keep the configuration for your development server, build, test, lint, format, task runner, and staged-file workflow in one place with type-safe config and shared defaults.

Use `lined migrate` to migrate to Lined. It merges tool-specific config files such as `.oxlintrc*`, `.oxfmtrc*`, and lint-staged config into `vite.config.ts`.

### CLI Workflows (`lined help`)

#### Start

- **create** - Create a new project from a template
- **migrate** - Migrate an existing project to Lined
- **config** - Configure hooks and agent integration
- **hooks** - Manage the Git hook dispatcher
- **staged** - Run linters on staged files
- **install** (`i`) - Install dependencies
- **env** - Manage Node.js and package managers

#### Develop

- **dev** - Run the development server
- **check** - Run format, lint, and type checks
- **lint** - Lint code
- **fmt** - Format code
- **test** - Run tests

#### Execute

- **run** - Run monorepo tasks
- **exec** - Execute a command from local `node_modules/.bin`
- **node** - Run a Node.js script with the resolved Lined environment; use `linedx <file>` for TypeScript
- **dlx** - Execute a package binary without installing it as a dependency
- **cache** - Manage the task cache

#### Build

- **build** - Build for production
- **pack** - Build libraries
- **preview** - Preview production build

#### Manage Dependencies

Lined automatically wraps your package manager (pnpm, npm, Yarn, or Bun) based on `packageManager` and lockfiles:

- **add** - Add packages to dependencies
- **remove** (`rm`, `un`, `uninstall`) - Remove packages from dependencies
- **update** (`up`) - Update packages to latest versions
- **dedupe** - Deduplicate dependencies
- **outdated** - Check outdated packages
- **list** (`ls`) - List installed packages
- **why** (`explain`) - Show why a package is installed
- **info** (`view`, `show`) - View package metadata from the registry
- **link** (`ln`) / **unlink** - Manage local package links
- **rebuild** - Rebuild native modules
- **pm** - Forward a command to the package manager

#### Maintain

- **toolchain** - Show Lined tool versions and their relationships
- **upgrade** - Update `lined` itself to the latest version
- **implode** - Remove `lined` and all related data

### Scaffolding your first Lined project

Use `lined create` to create a new project:

```bash
lined create
```

You can run `lined create` inside of a project to add new apps or libraries to your project.

Organizations can expose a curated set of templates under their npm scope by
publishing `@org/create` with a `createConfig.templates` manifest in its `package.json`.
Once published, `lined create @org` opens an interactive picker over those
templates, and setting `create: { defaultTemplate: '@org' }` in
`vite.config.ts` makes it the default for bare `lined create`. See the
[Organization Templates guide](https://viteplus.dev/guide/create#organization-templates)
for the authoring workflow and
[`create.defaultTemplate`](https://viteplus.dev/config/create) for the
config reference.

### Migrating an existing project

You can migrate an existing project to Lined:

```bash
lined migrate
```

### GitHub Actions

Use the official [`setup-vp`](https://github.com/voidzero-dev/setup-vp) action to install Lined in GitHub Actions:

```yaml
- uses: voidzero-dev/setup-vp@<setup-vp-version>
  with:
    node-version: '22'
    cache: true
```

Set `<setup-vp-version>` to an exact version from the [`setup-vp` releases page](https://github.com/voidzero-dev/setup-vp/releases). You can use a commit SHA instead. Do not use the `v1` tag. The `v1` tag no longer receives updates.

See [Automatic Version Updates](https://viteplus.dev/guide/ci#automatic-version-updates) to configure Dependabot or Renovate.

#### Manual Installation & Migration

If you are manually migrating a project to Lined, install these dev dependencies first:

```bash
lined install -D lined
```

Add package-manager overrides so that other packages use the Lined versions. Alias `vite` to `@lined/core`, setting `<core-version>` to the core version that the installed `lined` uses, shown by `lined toolchain lined-core`. The core version encodes the bundled Vite version (for example, `8.3.5000` for Vite `8.3.5`), so package managers check `vite` peer ranges against the bundled Vite. Pin `vitest` to `<vitest-version>`, using the bundled version shown by `lined toolchain vitest`. The project and `lined test` then use the same Vitest copy. Without the pin, a dependency or workspace package can install a different Vitest version. The two versions can use separate mocks, `expect` functions, and runner states:

```json
"overrides": {
  "vite": "npm:@lined/core@<core-version>",
  "vitest": "<vitest-version>"
}
```

If you are using `pnpm`, add this to your `pnpm-workspace.yaml`:

```yaml
overrides:
  vite@*: npm:@lined/core@<core-version> # Match the version from lined toolchain lined-core
  vitest@*: <vitest-version> # Match the version from lined toolchain vitest
```

Or, if you are using Yarn:

```json
"resolutions": {
  "vite": "npm:@lined/core@<core-version>",
  "vitest": "<vitest-version>"
}
```

## Sponsors

Thanks to [namespace.so](https://namespace.so) for powering our CI/CD pipelines with fast, free macOS, Linux, and Windows runners.
