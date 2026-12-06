# Check Config

`lined check` runs format, lint, and type checks together. The `check` block in `vite.config.ts` sets defaults for the composite command, mirroring the `--no-fmt` and `--no-lint` CLI flags.

See [Check usage](/guide/check#usage) for the execution order and how to skip formatting after a failure.

This is useful when a project wants to keep most of the toolchain but skip one step by default. For example, a team that lints but does not format can disable `check.fmt` so a plain `lined check` (the command agents and contributors run most) only lints, without anyone needing to remember `--no-fmt`.

## Example

```ts [vite.config.ts]
import { defineConfig } from 'lined';

export default defineConfig({
  check: {
    // Skip the format step in `lined check`. Defaults to true.
    fmt: false,
    // Skip lint rules in `lined check`. Type-check still runs when both
    // `lint.options.typeAware` and `lint.options.typeCheck` are enabled.
    // Defaults to true.
    lint: true,
  },
});
```

When a step is disabled here, `lined check` prints a short `note:` line so it is clear why the step did not run. With the `check.fmt: false` config above:

```bash
$ lined check
note: Format skipped (check.fmt: false in vite.config.ts)
pass: Found no warnings or lint errors in 1 file (12ms, 8 threads)
```

## Scope and precedence

- These options only affect the composite `lined check`. Standalone [`lined fmt`](/config/fmt) and [`lined lint`](/config/lint) are unaffected, so you can still run a disabled tool directly when you need it once. Note that any `lined check` invocation honors these defaults, including one run from a pre-commit hook: if your [`staged`](/config/staged) tasks call `lined check`, that step is skipped there too.
- A step is skipped if the config disables it **or** the matching CLI flag is passed. There is no flag to re-enable a step disabled in config; run `lined fmt` or `lined lint` directly instead.
