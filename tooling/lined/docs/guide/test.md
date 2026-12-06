# Test

`lined test` runs tests with [Vitest](https://vitest.dev).

Lined depends on Vitest `5.1.2`, which requires Node `^22.18.0 || ^24.11.0 || >=26.0.0`. For existing projects, follow [Upgrade to Vitest 5](./vitest-v5.md) before updating dependencies.

`lined test` resolves Vitest from `lined`'s dependencies first, then from your project.

## Overview

`lined test` is built on [Vitest](https://vitest.dev/), so you get a Vite-native test runner that reuses your Vite config and plugins, supports Jest-style expectations, snapshots, and coverage, and handles modern ESM, TypeScript, and JSX projects cleanly.

Vitest APIs are available from `lined/test`, so a single `lined` install is enough — you do not need to install `vitest` directly:

```ts [src/example.test.ts]
import { describe, expect, it, vi } from 'lined/test';
```

For the browser mode subpaths (`lined/test/browser*`), see [Migrating Vitest](/guide/migrate#vitest).

::: info
`lined test` always runs the built-in Vitest command. If your project also has a `test` script in `package.json`, run `lined run test` when you want to run that script instead. See [Built-in Commands vs Scripts](/guide/run#built-in-commands-vs-scripts).
:::

## Usage

```bash
lined test
lined test watch
lined test run --coverage
```

::: info
Unlike Vitest on its own, `lined test` does not stay in watch mode by default. Use `lined test` when you want a normal test run, and use `lined test watch` when you want to jump into watch mode.
:::

## Configuration

Put test configuration directly in the `test` block in `vite.config.ts` so all your configuration stays in one place. We do not recommend using `vitest.config.ts` with Lined.

```ts [vite.config.ts]
import { defineConfig } from 'lined';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
});
```

For the full Vitest configuration reference, see the [Vitest config docs](https://vitest.dev/config/).
