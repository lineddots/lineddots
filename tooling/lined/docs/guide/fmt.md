# Format

`lined fmt` formats code with Oxfmt.

## Overview

`lined fmt` is built on [Oxfmt](https://oxc.rs/docs/guide/usage/formatter.html), the Oxc formatter. Oxfmt has full Prettier compatibility and is designed as a fast drop-in replacement for Prettier.

Use `lined fmt` to format your project, and `lined check` to format, lint and type-check all at once.

## Usage

```bash
lined fmt
lined fmt --check
lined fmt . --write
```

## Configuration

Put formatting configuration directly in the `fmt` block in the root `vite.config.ts` so all your configuration stays in one place. We do not recommend using `.oxfmtrc.json` with Lined.

`lined fmt` finds its config from the working directory, so package directories without their own `fmt` block use the root config. Relative file arguments retain their meaning. Use [`fmt.overrides`](/guide/monorepo#format-overrides) for file- or package-specific options instead of adding `fmt` blocks to package configs.

`lined check` uses the workspace-root `fmt` block when it exists, including from a package directory. Package configs cannot replace those format settings in `lined check`.

An explicit `lined fmt -c <path>` or `lined fmt --config <path>` selects another config. Otherwise, Oxfmt discovers the nearest `vite.config.*` file with a `fmt` block. Supported extensions are `.js`, `.mjs`, `.ts`, `.cjs`, `.mts`, and `.cts`. Nested configs do not override settings for individual files.

For editors, disable nested formatter configs to prevent per-file overrides:

```json [.vscode/settings.json]
{
  "oxc.fmt.disableNestedConfig": true
}
```

For the upstream formatter behavior and configuration reference, see the [Oxfmt docs](https://oxc.rs/docs/guide/usage/formatter.html).

```ts [vite.config.ts]
import { defineConfig } from 'lined';

export default defineConfig({
  fmt: {
    singleQuote: true,
  },
});
```
