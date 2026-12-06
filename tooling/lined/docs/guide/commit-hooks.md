# Commit Hooks

Use `lined hooks` to manage the Git hook dispatcher, `lined config` for project setup (hooks + agent integration), and `lined staged` to run checks on staged files.

## Overview

Lined supports commit hooks and staged-file checks without additional tooling.

Use:

- `lined hooks enable` / `disable` / `status` to manage the generated hook dispatcher
- `lined config` to install the dispatcher (when not disabled) and update agent integration
- `lined staged` to run checks against the files currently staged in Git

If you use [`lined create`](/guide/create) or [`lined migrate`](/guide/migrate), Lined prompts you to set this up for your project automatically.

### Quick start

```bash
# Install or refresh the dispatcher
lined hooks enable

# Check what is active in this clone
lined hooks status

# Turn hooks off in this clone (survives npm install / prepare)
lined hooks disable

# Turn them back on
lined hooks enable
```

## Commands

### `lined hooks`

Manage the Lined Git hook dispatcher for the current repository:

```bash
lined hooks enable
lined hooks enable --hooks-dir .custom-hooks
lined hooks disable
lined hooks status
```

| Command   | Behavior                                                                                                                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `enable`  | Install or refresh the generated dispatcher under `<hooks-dir>/_` and set `core.hooksPath`. Clears a previous disable preference.                                                                                  |
| `disable` | Tear down the dispatcher (unset `core.hooksPath` when it points at Lined, remove `<hooks-dir>/_`) and **persist** the disable decision in local git config so `lined config` / lifecycle scripts do not reinstall it. |
| `status`  | Show preference, `core.hooksPath`, dispatcher presence, and project-owned hook scripts.                                                                                                                            |

By default, project hooks live in `.vite-hooks`. Pass `--hooks-dir` to use another subdirectory. After the first successful enable, the directory is remembered in local git config for later `enable` / `disable` / `status` / `lined config` calls in this clone.

`status` reports preference as:

- `not set` — no disable preference and no prior enable in this clone
- `enabled` — enable has run (or the dispatcher is currently owned)
- `disabled (local)` — after `lined hooks disable`

Check the `Dispatcher` and `core.hooksPath` lines to see whether hooks are actually active.

`disable` / `enable` do **not** delete project-owned hook scripts (for example `.vite-hooks/pre-commit`), the `staged` block in `vite.config.ts`, or lifecycle scripts that call `lined config`.

### `lined config`

`lined config` configures Lined for the current project. It installs the generated Git hook dispatcher (unless hooks were disabled with `lined hooks disable`) and can also handle related project integration such as agent setup. The hooks directory defaults to `.vite-hooks`, or the last directory used by `lined hooks` / `lined config` in this clone:

```bash
lined config
lined config --hooks-dir .vite-hooks
lined config --no-hooks
lined config --no-agent
```

Use `--no-hooks` when you want `lined config` to leave the Git hook dispatcher unchanged. Use `--no-agent` when you want it to skip updates to existing coding agent instruction files. You can pass both flags when you want `lined config` to skip both setup steps. After `lined hooks disable`, `lined config` skips reinstalling the dispatcher and points you at `lined hooks enable` instead of prompting again.

If `core.hooksPath` points to another hook directory, `lined config` skips dispatcher installation to preserve the existing setup. Run `lined hooks status` to inspect the current configuration.

After migrating from Husky, existing clones can retain a local `core.hooksPath` of `.husky` or `.husky/_`. `lined config` and `lined hooks enable` automatically replace this stale setting only when the old directory is missing or empty, no Husky hook files remain, the Lined hooks directory contains a hook script, and the repository and ancestor package manifests no longer declare Husky dependencies, configuration, or scripts.

If old files remain, both commands preserve the configuration and report that the migrated Lined hooks are not active. This includes unmodified Husky-generated files left in existing clones after pulling a migration commit. First migrate any custom checks you want to retain, remove Husky dependencies and lifecycle commands, then explicitly switch this clone:

```bash
lined hooks enable --replace-husky
# If your migrated hooks use a custom directory:
lined hooks enable --replace-husky --hooks-dir .custom-hooks
```

The explicit option changes `core.hooksPath` and preserves the old files. **Hooks from the old directory no longer run after switching.** The replacement notice explains this change. Do not add `--replace-husky` to `prepare` or other lifecycle scripts; it is a one-time choice for the current clone.

Both automatic and explicit replacement preserve global and worktree-scoped hook settings and refuse unsafe paths. Replacement is skipped when multiple worktrees are registered, because local Git configuration is shared and another checkout may still use Husky. Environment opt-outs such as `LINED_GIT_HOOKS=0` and `HUSKY=0` remain effective even with `--replace-husky`.

You can also set `LINED_GIT_HOOKS=0` to disable hook installation from lifecycle scripts such as `prepare` or `postinstall`.

Project-owned hook scripts such as `.vite-hooks/pre-commit` should be committed to the repository. The generated dispatcher and shims under `.vite-hooks/_` are ignored and recreated by `lined config` or `lined hooks enable`. Neither command creates or modifies project hook scripts or staged-file configuration.

### `lined staged`

`lined staged` runs staged-file checks using the `staged` config from `vite.config.ts`. It bundles `lint-staged` 17 and requires:

- Node.js `22.22.1` or later in the `22.x` line, or `24.11.0` or later
- Git `2.32.0` or later

Node.js `20.x` is no longer supported for staged checks. These requirements also apply when a pre-commit hook runs `lined staged`. Upgrade the project's Node.js runtime and the Git installation on developer machines and CI runners before using the command. See the [lint-staged 17 release notes](https://github.com/lint-staged/lint-staged/releases/tag/v17.0.0) for the upstream changes.

To run it before each commit, add it to the project-owned pre-commit hook:

```bash
lined staged
lined staged --verbose
lined staged --fail-on-changes
```

```sh [.vite-hooks/pre-commit]
lined staged
```

## Configuration

Define staged-file checks in the `staged` block in `vite.config.ts`:

```ts [vite.config.ts]
import { defineConfig } from 'lined';

export default defineConfig({
  staged: {
    '*': 'lined check --fix',
  },
});
```

This is the default Lined approach and should replace separate `lint-staged` configuration in most projects. When you opt into hooks during `lined create`, Lined scaffolds both this configuration and the corresponding pre-commit hook. During `lined migrate`, existing hook policy is preserved, and the default is introduced only when no existing hook policy is found. Because `lined staged` reads from `vite.config.ts`, your staged-file checks stay in the same place as your lint, format, test, build, and task-runner config.

## Disabling Hooks in Specific Environments

The installed hooks check the environment on every run, so you can disable them per machine or per process without uninstalling anything. This is useful when commits happen outside development, for example through a flat file CMS or other processes.

### Environment variable

Set `LINED_GIT_HOOKS=0` in the environment of the process that runs `git commit`, and every Lined hook exits immediately without running:

```bash
LINED_GIT_HOOKS=0 git commit -m "content update"
```

`HUSKY=0` is honored the same way for ecosystem tooling compatibility. Setting `LINED_GIT_HOOKS=0` in an environment also keeps `lined config` / `lined hooks enable` from reinstalling hooks there when a lifecycle script such as `prepare` runs.

### Init script

Before checking the environment variable, each hook sources an init script if one exists:

1. `$XDG_CONFIG_HOME/lined/hooks-init.sh` (defaults to `~/.config/lined/hooks-init.sh`)
2. `$XDG_CONFIG_HOME/husky/init.sh` as a fallback

To disable hooks for a whole machine, create the init script and export the variable there:

```sh [~/.config/lined/hooks-init.sh]
export LINED_GIT_HOOKS=0
```

Because the hook itself reads this file, it works even when the committing process does not inherit your shell environment, for example if a daemon or web server is making commits.

## Removing commit hooks

To stop using the Lined hook dispatcher in this clone (and keep `prepare` / `lined config` from reinstalling it):

```bash
lined hooks disable
# or, if you used a custom directory:
lined hooks disable --hooks-dir .custom-hooks
```

This:

1. Unsets `core.hooksPath` when it points at the Lined dispatcher
2. Removes the generated `<hooks-dir>/_` directory
3. Records a **local** disable preference so lifecycle scripts skip reinstall until you run `lined hooks enable` again

To re-enable:

```bash
lined hooks enable
```

If you no longer want hooks for the project at all (shared with teammates), also remove `lined config` from the `prepare` or `postinstall` script in `package.json`.

### Manual equivalent

If you prefer to do it by hand:

```bash
git config --unset core.hooksPath
rm -rf .vite-hooks/_
# optional: prevent prepare/lined config from reinstalling in this clone
git config --local lined.hooks.disabled true
# optional: remembered hooks directory (set by enable/disable)
# git config --local lined.hooks.dir .vite-hooks
```

Project-owned scripts such as `.vite-hooks/pre-commit` and the `staged` block in `vite.config.ts` can remain for later use, or you can remove them separately if the project no longer needs them. `lined hooks disable` does **not** delete those project-owned files.
