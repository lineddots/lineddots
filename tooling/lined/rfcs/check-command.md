# RFC: `lined check` Command

## Summary

Add `lined check` as a built-in command that runs format verification, linting, and type checking in a single invocation. This provides a single "fast check" command for CI and local development, distinct from "slow checks" like test suites.

## Motivation

Currently, running a full code quality check requires chaining multiple commands:

```bash
# From the monorepo template's "ready" script:
lined fmt && lined lint --type-aware && lined run -r test && lined run -r build
```

Pain points:

- **No single command** for the most common pre-commit/CI check: "is my code correct?"
- Users must remember to pass `--type-aware` and `--type-check` to lint
- The `&&` chaining pattern is fragile and verbose
- No standardized "check" workflow across projects

### Fast vs Slow Checks

- **Fast checks** (seconds): type checking + linting + formatting — static analysis, no code execution
- **Slow checks** (minutes): test suites (Vitest) — code execution

`lined check` targets the **fast checks** category. Tests are explicitly excluded — use `lined test` for that.

## Command Syntax

```bash
# Run all fast checks (fmt --check + lint --type-aware --type-check)
lined check

# Auto-fix format and lint issues
lined check --fix
lined check --fix --no-lint    # Skip lint rules; configured type checks still run

# Disable specific checks
lined check --no-fmt
lined check --no-lint
```

### Options

| Flag                              | Default | Description                                               |
| --------------------------------- | ------- | --------------------------------------------------------- |
| `--fix`                           | OFF     | Auto-fix formatting and lint issues                       |
| `--no-fmt`                        | OFF     | Skip formatting                                           |
| `--no-lint`                       | OFF     | Skip lint rules; retain configured TypeScript diagnostics |
| `--quiet`                         | OFF     | Report errors without warnings                            |
| `--deny-warnings`                 | OFF     | Treat lint warnings as errors                             |
| `--no-error-on-unmatched-pattern` | OFF     | Do not fail when no files match                           |

Type-aware rules and TypeScript diagnostics follow `lint.options` in
`vite.config.ts`. `lined create` and `lined migrate` enable both settings by default:

```ts
export default {
  lint: {
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
};
```

`typeAware` enables rules that need type information, such as
`typescript/no-floating-promises`. `typeCheck` also enables TypeScript compiler
diagnostics. Set either option to `false` in the config to disable it.
`lined check` does not expose `--no-type-aware` or `--no-type-check` flags.

### File Path Arguments

`lined check` accepts optional trailing file paths, which are passed through to `fmt` and `lint`:

```bash
# Check only specific files
lined check --fix src/index.ts src/utils.ts
```

When file paths are provided:

- Paths are appended to both `fmt` and `lint` sub-commands
- In `--fix` mode, `--no-error-on-unmatched-pattern` is implicitly enabled for both `fmt` and `lint`, preventing errors when all provided paths are excluded by ignorePatterns. This is the common lint-staged use case where staged files may not match tool-specific patterns.
- Without `--fix`, unmatched patterns are reported as errors unless `--no-error-on-unmatched-pattern` is explicitly passed. Both oxfmt and oxlint support this flag natively.

This enables lint-staged integration:

```json
"lint-staged": {
  "*.@(js|ts|tsx)": "lined check --fix"
}
```

lint-staged appends staged file paths automatically, so `lined check --fix` becomes e.g. `lined check --fix src/a.ts src/b.ts`.

## Behavior

Commands run **sequentially** with fail-fast semantics:

```
1. lined fmt --check                          (verify formatting, don't auto-fix)
2. lined lint                               (lint + configured type checking)
```

If any step fails, `lined check` exits immediately with a non-zero exit code.

## CLI Output

`lined check` should print **completion summaries only** for successful phases:

```text
pass: All 989 files are correctly formatted (423ms, 16 threads)
pass: Found no warnings, lint errors, or type errors in 150 files (452ms, 16 threads)
```

Output rules:

- Do not print delegated commands such as `lined fmt --check` or `lined lint --type-aware --type-check`
- Print one `pass:` line only after a phase completes successfully
- Mention type checks in the lint success line only when `lint.options.typeCheck` is enabled
- On failure, print a human-readable `error:` line, then raw diagnostics, then a blank line and a final summary sentence
- With `--no-fmt --no-lint`, run only configured TypeScript diagnostics. Report an error if no checks remain enabled.

Representative failure output:

```text
error: Formatting issues found
src/index.js
steps.json

Found formatting issues in 2 files (105ms, 16 threads). Run `lined check --fix` to fix them.
```

```text
error: Lint or type issues found
...diagnostics...

Found 3 errors and 1 warning in 2 files (452ms, 16 threads)
```

## Decisions

### Dual mode: verify and fix

By default, `lined check` is a **read-only verification** command. It never modifies files:

- `lined fmt --check` reports unformatted files (doesn't auto-format)
- `lined lint --type-aware --type-check` reports issues (doesn't auto-fix)

This keeps `lined check` safe for CI and predictable for local dev.

With `--fix`, `lined check` switches to **auto-fix** mode:

- `lined fmt` auto-formats files
- `lined lint --fix --type-aware --type-check` auto-fixes lint issues

This replaces the manual `lined fmt && lined lint --fix` workflow with a single command.

### No tests

`lined check` does **not** run Vitest. The distinction is intentional:

- `lined check` = fast static analysis (seconds)
- `lined test` = test execution (minutes)

## Implementation Architecture

### Rust Global CLI

Add `Check` variant to `Commands` enum in `crates/lined_global_cli/src/cli.rs`:

```rust
#[command(disable_help_flag = true)]
Check {
    #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
    args: Vec<String>,
},
```

Route via delegation:

```rust
Commands::Check { args } => commands::delegate::execute(cwd, "check", &args).await,
```

### NAPI Binding

The `Check` variant is defined in `SynthesizableSubcommand` in `packages/cli/binding/src/cli/types.rs`. The check command's orchestration logic lives in its own module at `packages/cli/binding/src/check/`, following the same directory-per-command pattern as `exec/`:

- `check/mod.rs` — `execute_check()` orchestration (runs fmt + lint sequentially, handles `--fix` re-formatting)
- `check/analysis.rs` — Output analysis types (`CheckSummary`, `LintMessageKind`, etc.), parsers, and formatting helpers

The check module reuses `SubcommandResolver` and `resolve_and_capture_output` from `cli/resolver.rs` and `cli/execution.rs` to resolve and run the underlying fmt/lint commands.

### TypeScript Side

`lined check` reuses `resolve-lint.ts` and `resolve-fmt.ts`.

### Type-aware backend

See the [backend replacement RFC](./tsrs-lint-backend.md) for the rationale,
dependency changes and compatibility considerations.

Lined bundles `tsrs`,
a Rust port of the TypeScript 7 compiler. `resolve-lint.ts` selects the bundled
`tsrs` package and passes its `bin/tsrs-lint` launcher to Oxlint through
`OXLINT_TSGOLINT_PATH`. The same resolver serves `lined lint` and `lined check`.
Users do not need to set an environment variable for the default backend.

With TypeScript diagnostics enabled, this release reports file-level errors only
for files selected by Oxlint, after applying paths and ignore patterns.
Other program files still provide type information.
Selected files outside the discovered tsconfigs use an inferred program with
fallback compiler options.

An explicit `OXLINT_TSGOLINT_PATH` takes precedence over the resolver default.
The environment variable keeps its existing name because Oxlint uses it to
select the type-aware backend.

The pinned tsrs release provides native packages for all supported Lined
platforms, including Windows ARM64. No platform uses a Go fallback.

The backend switch preserves the existing formatting phase, lint configuration,
and failure handling.

### Key Files

1. `crates/lined_global_cli/src/cli.rs` — `Check` command variant and routing
2. `packages/cli/binding/src/cli/types.rs` — `SynthesizableSubcommand::Check` definition, delegates to `check` module
3. `packages/cli/binding/src/check/mod.rs` — Check command orchestration (`execute_check`)
4. `packages/cli/binding/src/check/analysis.rs` — Output parsing and analysis types

## CLI Help Output

```
Run format, lint, and type checks

Usage: lined check [OPTIONS] [PATHS]...

Options:
      --fix              Auto-fix format and lint issues
      --quiet            Report errors without warnings
      --deny-warnings    Treat lint warnings as errors
      --no-fmt           Skip format check
      --no-lint          Skip lint rules; retain configured type checks
      --no-error-on-unmatched-pattern  Do not exit with error when no files match
  -h, --help             Print help
```

## Relationship to Existing Commands

| Command                             | Purpose                                          | Speed    |
| ----------------------------------- | ------------------------------------------------ | -------- |
| `lined fmt`                            | Format code (auto-fix)                           | Fast     |
| `lined fmt --check`                    | Verify formatting                                | Fast     |
| `lined lint`                           | Lint code                                        | Fast     |
| `lined lint --type-aware --type-check` | Lint + full type checking                        | Fast     |
| `lined test`                           | Run test suite                                   | Slow     |
| `lined build`                          | Build project                                    | Slow     |
| **`lined check`**                      | **fmt --check + lint --type-aware --type-check** | **Fast** |
| **`lined check --fix`**                | **fmt + lint --fix --type-aware --type-check**   | **Fast** |

With `lined check`, the monorepo template's "ready" script simplifies to:

```json
"ready": "lined check && lined run -r test && lined run -r build"
```

## Caching

When `lined check` is used as a package.json script (e.g., `"check": "lined check"`) and executed via `lined run check`, it supports task runner caching like other synthesized commands (`lined build`, `lined lint`, `lined fmt`).

### Configuration

Enable caching in `vite.config.ts`:

```ts
export default {
  run: {
    cache: true,
  },
};
```

With caching enabled, the second `lined run check` replays cached output when inputs haven't changed:

```
$ lined check ◉ cache hit, replaying
pass: All 4 files are correctly formatted (105ms, 16 threads)
pass: Found no warnings or lint errors in 2 files (452ms, 16 threads)
```

### Cache key

The check command's cache fingerprint includes:

- **Environment variable:** `OXLINT_TSGOLINT_PATH` (an explicit backend override affects lint behavior)
- **Input files:** Auto-tracked via fspy, excluding:
  - `node_modules/.vite/task-cache/**` — task runner state files that change after each run

These exclusions are defined by `check_cache_inputs()` in `packages/cli/binding/src/cli/resolver.rs`.

### How it differs from `lined fmt` / `lined lint`

When `lined fmt` or `lined lint` appear in task scripts, the command handler resolves them to their underlying binaries (e.g., `node path/to/oxfmt.mjs`). The `lined check` command is different — it runs as a full `lined check` subprocess because it's a composite command that orchestrates both fmt and lint internally. This means the `lined` CLI process itself is tracked by fspy, which is why the `.vite/task-cache` exclusions are necessary.

## Comparison with Other Tools

| Tool              | Scope                              |
| ----------------- | ---------------------------------- |
| `cargo check`     | Type checking only                 |
| `cargo clippy`    | Lint only                          |
| **`biome check`** | **Format + lint (closest analog)** |
| `deno check`      | Type checking only                 |

## Snapshot Tests

CLI cases live in `crates/lined_cli_snapshots/tests/cli_snapshots/fixtures/`.
Each case uses `snapshots.toml` and a recorded Markdown snapshot.

| Fixture                   | Coverage                                               |
| ------------------------- | ------------------------------------------------------ |
| `check_pass_typecheck`    | Formatting, linting, and configured type checks        |
| `check_fmt_fail`          | Formatting failure stops the command                   |
| `check_no_fmt`            | Linting without formatting                             |
| `check_no_lint_typecheck` | Type checks without lint rules                         |
| `check_oxlint_env`        | An explicit backend path overrides the bundled default |
| `check_cache_enabled`     | A second `lined run check` replays cached output          |
| `oxlint_typeaware`        | Type-aware task caching tracks imported type files     |

Use the [snapshot runner instructions](../crates/lined_cli_snapshots/tests/cli_snapshots/README.md)
to run or update these cases.
