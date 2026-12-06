# Format Config

`lined fmt` uses Oxfmt's [native config discovery](/guide/fmt#configuration) from the working directory. Use `lined fmt -c <path>` or `lined fmt --config <path>` to select another config. See [Oxfmt's configuration](https://oxc.rs/docs/guide/usage/formatter/config.html) for details.

`lined check` uses the workspace-root `fmt` block when it exists, including from a package directory. Package configs do not replace these format settings in `lined check`.

## Example

```ts [vite.config.ts]
import { defineConfig } from 'lined';

export default defineConfig({
  fmt: {
    ignorePatterns: ['dist/**'],
    singleQuote: true,
    semi: true,
    sortPackageJson: true,
  },
});
```

For file- or package-specific formatting settings, use [`fmt.overrides`](/guide/monorepo#format-overrides) from the root `vite.config.ts`.

Oxfmt disables nested configs in Lined mode, so nested format configs do not override settings for individual files. See [Troubleshooting](/guide/troubleshooting#nested-lint-or-format-config-is-not-applied) for details.
