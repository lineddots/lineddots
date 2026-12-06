# Lint Config

`lined lint` uses Oxlint's [native config discovery](/guide/lint#configuration) from the working directory. Use `lined lint -c <path>` or `lined lint --config <path>` to select another config. See [Oxlint's configuration](https://oxc.rs/docs/guide/usage/linter/config.html) for details.

`lined check` uses the workspace-root `lint` block when it exists, including from a package directory. Package configs do not replace these lint settings in `lined check`.

## Example

```ts [vite.config.ts]
import { defineConfig } from 'lined';

export default defineConfig({
  lint: {
    ignorePatterns: ['dist/**'],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      'no-console': ['error', { allow: ['error'] }],
    },
  },
});
```

We recommend enabling both `options.typeAware` and `options.typeCheck` so `lined lint` and `lined check` can use the full type-aware path.

For file- or package-specific lint rules, use [`lint.overrides`](/guide/monorepo#root-config-with-overrides) from the root `vite.config.ts`.

Oxlint disables nested configs in Lined mode, so nested lint configs do not override settings for individual files. See [Troubleshooting](/guide/troubleshooting#nested-lint-or-format-config-is-not-applied) for details.
