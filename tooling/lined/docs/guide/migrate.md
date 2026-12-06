<script setup lang="ts">
import { migrationPrompt, upgradePrompt } from '../.vitepress/theme/data/migration-prompts.ts';
</script>

# Migrate to Lined

`lined migrate` helps move existing projects onto Lined.

## Overview

This command is the starting point for consolidating separate Vite, Vitest, Oxlint, Oxfmt, ESLint, Prettier, tsdown, tsup, tsx, oxnode, and ts-node setups into Lined.

Use it when you want to take an existing project and move it onto the Lined defaults instead of wiring each tool by hand.

## Usage

```bash
lined migrate
lined migrate <path>
lined migrate --no-interactive
```

## Target Path

The positional `PATH` argument is optional.

- If omitted, `lined migrate` migrates the current directory
- If provided, it migrates that target directory instead
- For a monorepo, the target must be the workspace root. Lined cannot migrate one workspace member, because migration updates the package-manager configuration, the catalogs, and the lockfiles that all members share.

```bash
lined migrate
lined migrate my-app
```

## Options

- `--agent <name>` writes agent instructions into the project
- `--no-agent` skips agent instruction setup
- `--editor <name>` writes editor config files into the project
- `--no-editor` skips editor config setup
- `--hooks` sets up pre-commit hooks
- `--no-hooks` skips hook setup
- `--no-interactive` runs the migration without prompts

## Migration Flow

The `migrate` command is designed to move existing projects onto Lined quickly. Here is what the command does:

- Updates project dependencies
- Rewrites imports where needed
- Merges tool-specific config into `vite.config.ts`
- Updates scripts to the Lined command surface
- Can set up commit hooks
- Can write agent and editor configuration files
- Formats the migrated project

See [Migration Rules](./migrate-rules.md) for the exact dependency, source rewrite, and package-manager behavior.

Most projects will require further manual adjustments after running `lined migrate`.

For the Vitest v5 upgrade, read the [compatibility settings and review checklist](./vitest-v5.md) and the [upstream Vitest migration guide](https://vitest.dev/guide/migration/). The preflight checks your original runner version and Node runtime before dependency updates. Keep the original lockfile available and resolve blocking findings before retrying.

### Keeping upstream imports in templates and examples

If your root `vite.config.ts` enables `lined/prefer-lined-imports`, add
this entry to `lint.overrides` to keep `vite` and `vitest` imports in templates
and examples.

```json
{
  "files": ["templates/**", "examples/**"],
  "rules": { "lined/prefer-lined-imports": "off" }
}
```

`lined migrate`, `lined lint --fix`, and `lined check --fix` all use this override for
Vite and Vitest import rewrites. Oxlint matches the file patterns relative to
the root config directory. A later matching override can re-enable the rule.

Migration keeps the dependencies that supply preserved `vitest`,
`@vitest/browser`, and `@vitest/browser-preview` imports. If a template outside
the workspace imports `vitest` from the root project, the root keeps its dependency.
When migration removes a `tsdown` development dependency, it still rewrites
imports from `tsdown` to `lined/pack`.

## Recommended Workflow

Before running the migration:

- For projects that do not use Lined yet, upgrade to Vite 7+ and Vitest 4+ first
- Make sure you understand any existing lint, format, or test setup that should be preserved

After running the migration:

- Run `lined install`
- Run `lined check`
- Run `lined test`
- Run `lined build` (or `lined pack` if you are building a library)

## Migration Prompt

View and copy this prompt into your coding agent to migrate an existing project to Lined:

<CopyPrompt :prompt="migrationPrompt" label="View Migration Prompt" />

## Upgrade from Lined 0.3 to 1.0

Lined 1.0 includes the breaking changes in Vitest 5. Read the [Lined compatibility guide](./vitest-v5.md) alongside the [upstream migration guide](https://vitest.dev/guide/migration/).

Library builds also use tsdown 0.23. Review the [pack configuration migration rules](./migrate-rules.md#pack-configuration) and [upstream release notes](https://github.com/rolldown/tsdown/releases/tag/v0.23.0) for option changes and new defaults.

Keep your project's original dependencies and lockfile until migration identifies the old runner. Updating the project dependencies first can prevent the migration from preserving v4 behavior. Use one of the following paths from the workspace root.

### With the Global CLI

Upgrade the [global CLI](./upgrade.md#global-lined) to your target 1.0 release, then run `lined migrate --no-interactive`. For a preview, follow the [preview installation instructions](./upgrade.md#global-lined-preview).

### Without the Global CLI

Use an existing Node.js runtime that satisfies `^22.18.0 || ^24.11.0 || >=26.0.0`. Run the target migrator through your package manager without adding it to the project first. For the `1.9.0` release:

::: code-group

```bash [pnpm]
pnpm dlx --package=lined@1.9.0 lined migrate --no-interactive
```

```bash [npm]
npx --package=lined@1.9.0 lined migrate --no-interactive
```

:::

Replace `1.9.0` with your target release. For a preview, use the version from the PR and pass `--registry=https://registry-bridge.viteplus.dev` to `pnpm` or `npx` before the `lined` command. Keep the version in `--package` explicit so you run the target migrator rather than the old local CLI.

After migration, finish dependency installation and validate with the updated local CLI:

::: code-group

```bash [pnpm]
pnpm install
pnpm exec lined check
pnpm exec lined test
pnpm exec lined build
```

```bash [npm]
npm install
npm exec -- lined check
npm exec -- lined test
npm exec -- lined build
```

:::

Use `lined pack` in place of `lined build` for a library that uses the pack command. Run configured browser, coverage, and benchmark suites as well.

### Review the Upgrade

On an existing Lined project, use the default upgrade flow. Add `--full` if you also want to repeat project setup. Resolve blockers and review the file-specific report before committing. See [Upgrade vs. Full Setup](./migrate-rules.md#upgrade-vs-full-setup) for the scope of each mode.

After the migrated project passes validation, [check whether you can remove the generated v4 compatibility settings](./vitest-v5.md#remove-unneeded-compatibility-settings) with no code changes or small, localized fixes. Keep compatibility for now if removal requires extensive test changes or you cannot validate the result.

For libraries, review the generated [tsdown compatibility settings](#tsdown) after a successful `lined pack` run. Follow their documentation links before adopting the new defaults, and check the emitted imports and declarations with your package's consumers.

### Copy Prompt

View and copy this prompt into your coding agent to upgrade an existing Lined 0.3 project:

<CopyPrompt :prompt="upgradePrompt" label="View Upgrade Prompt" />

## Tool-Specific Migrations

### Vitest

Vitest is automatically migrated through `lined migrate`. `lined` re-exports upstream `vitest@5.1.2` under `lined/test*`, so for node-mode tests a single `lined` install is enough — you no longer need to install `vitest` directly.

For browser mode, you can use the base browser runtime (`@vitest/browser`) and Preview provider (`@vitest/browser-preview`) included in `lined`. To use Playwright or WebDriverIO, you also need the opt-in provider (`@vitest/browser-playwright` or `@vitest/browser-webdriverio`) and its framework peer (`playwright` or `webdriverio`).

`lined migrate` adds the Playwright provider at the bundled Vitest version and ensures its framework peer. You can import it from `lined/test/browser-playwright`.

For WebDriverIO, import from the community-maintained `@vitest/browser-webdriverio`. Migration restores legacy Lined provider imports, ensures a provider version of at least `5.0.0`, and adds an `@vitest/browser` override that matches the bundled runner. Manage later provider upgrades and framework peers yourself. See [Community WebDriverIO provider](./vitest-v5.md#community-webdriverio-provider).

If you are migrating manually, update all the imports to `lined/test*` instead:

```ts
// before
import { playwright } from '@vitest/browser-playwright';
import { describe, expect, it, vi } from 'vitest';
import { defineConfig } from 'vitest/config';

const { page } = await import('@vitest/browser/context');

// after
import { defineConfig } from 'lined';
import { describe, expect, it, vi } from 'lined/test';
import { playwright } from 'lined/test/browser-playwright';

const { page } = await import('lined/test/browser/context');
```

`declare module 'vitest'` / `declare module '@vitest/browser*'` augmentations are intentionally **not** rewritten — `lined/test*` is a thin re-export of upstream `vitest*`, so type augmentations have to target the upstream module identity to merge correctly. Leave those `declare module` statements pointing at `'vitest'` / `'@vitest/browser*'`.

### tsdown

`lined migrate` updates supported static options in `pack` blocks and `tsdown.config.*` for tsdown 0.23. This also runs for existing Lined projects and workspace packages without `--full`. See [Pack Configuration](./migrate-rules.md#pack-configuration) for the option mappings and cases that require manual review.

When the project's installed tsdown version is older than 0.23 or cannot be determined, the transform preserves earlier defaults by inserting `deps.resolveDepSubpath: true` and, when ATTW checks are enabled, `attw.profile: 'strict'` if these settings are absent. For Lined pack configs, it reads the installed `lined/dist/toolchain.json`. This includes `tsdown.config.*` files that already import `lined/pack` before migration rewrites imports. Standalone tsdown configs use their installed tsdown version. Older Lined installations without this manifest retain the legacy defaults. Projects already using tsdown 0.23 or later do not receive these defaults. Each inserted setting includes a `tsdown <0.23 compatibility` comment with a documentation link and removal guidance. Explicit settings remain unchanged.

Keep these settings for the first `lined pack` run. After validation, review whether your package can adopt the new defaults:

- Removing `deps.resolveDepSubpath: true` [preserves external subpath imports as written](https://tsdown.dev/options/dependencies#deps-resolvedepsubpath). Check that consumers can resolve the emitted imports.
- Removing the inserted `attw.profile: 'strict'` selects the `esm-only` [resolution profile](https://tsdown.dev/options/lint#profiles). This skips `node10` and CommonJS resolution checks. Keep `strict` if your package requires those checks.

Remove each accepted setting's generated comment too. Run `lined pack` and your package's consumer checks after each change. Keep the setting when you cannot validate the result.

If your project uses a `tsdown.config.ts`, move its options into the `pack` block in `vite.config.ts`:

```ts [tsdown.config.ts] {4-6}
import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts'],
  dts: true,
  format: ['esm', 'cjs'],
});
```

```ts [vite.config.ts] {4-8}
import { defineConfig } from 'lined';

export default defineConfig({
  pack: {
    entry: ['src/index.ts'],
    dts: true,
    format: ['esm', 'cjs'],
  },
});
```

After merging, delete `tsdown.config.ts`. See the [Pack guide](/guide/pack) for the full configuration reference.

### lint-staged

Lined replaces lint-staged with its own `staged` block in `vite.config.ts`. `lined staged` reads its configuration from the `staged` block in `vite.config.ts`, not from standalone lint-staged configuration files. Standalone `.lintstagedrc` in non-JSON format and `lint-staged.config.*` are not migrated automatically.

Move your lint-staged rules into the `staged` block:

```ts [vite.config.ts]
import { defineConfig } from 'lined';

export default defineConfig({
  staged: {
    '*': 'lined check --fix',
  },
});
```

When no existing hook policy owns the workflow, `lined migrate` can move supported lint-staged rules and remove the old configuration and dependency. If an existing hook tool is preserved, keep lint-staged in place until you convert that hook policy manually. See the [Commit Hooks](/guide/commit-hooks) and [Staged Config](/config/staged) for details.

### Git hook tools

The `lined migrate` command does not automatically convert Husky setups. When Husky is detected, Lined leaves its hooks, lifecycle scripts, configuration, and dependencies unchanged and shows a warning. You can migrate the project manually using the [Commit Hooks](/guide/commit-hooks).

Existing project-owned Lined hooks are also preserved. The default staged workflow is introduced only when no existing hook policy is found.

If your project currently uses `lefthook`, `simple-git-hooks`, or `yorkie`, `lined migrate` will leave your existing configuration alone and show a warning. This happens even if you choose to set up hooks during the prompt or include the `--hooks` flag.

If you want to move one of those tools over to Lined manually, you can follow these steps. First, move your staged-file commands into the `staged` block within `vite.config.ts`. Then, update your lifecycle script so it runs `lined config`. You will also need to create a Lined hook at `.vite-hooks/pre-commit` that runs `lined staged`. Run `lined hooks enable` (or `lined config`) to install the dispatcher and set `core.hooksPath`. Finally, once you have confirmed that the Lined hook is working as expected, you can remove the old tool's configuration and dependency.

Use `lined hooks status` to verify the dispatcher is active, and `lined hooks disable` if you need to turn it off again in this clone. You can find more details about the full Lined hook setup in the [Commit Hooks](/guide/commit-hooks).

## Examples

```bash
# Migrate the current project
lined migrate

# Migrate a specific directory
lined migrate my-app

# Run without prompts
lined migrate --no-interactive

# Write agent and editor setup during migration
lined migrate --agent claude --editor zed
```
