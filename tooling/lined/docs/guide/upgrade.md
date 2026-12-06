# Upgrading Lined

Use `lined upgrade` to update the global `lined` binary, or [Homebrew](#homebrew) if it owns your installation. To update the local `lined` package in a project, see [Update Lined](/guide/upgrade-project).

## Overview

There are two parts to upgrading Lined:

- The global `lined` command installed on your machine
- The [local `lined` package](/guide/upgrade-project) used by an individual project

You can upgrade both of them independently.

## Show the Toolchain

Run `lined toolchain` to show the components for the current directory:

```bash
lined toolchain
lined toolchain vite
lined toolchain vite rolldown oxc
lined toolchain --json
```

The command uses the local `lined` package when the project has one. Use `--global` or `-g` to show the release for the global `lined` command:

```bash
lined toolchain --global
```

`lined why <package>` shows the dependency graph from the package manager. It cannot show code bundled into `@lined/core`. It also cannot show engines compiled into Lined. Use `lined toolchain` to show those versions and relationships.

## Global `lined`

Update the global CLI with:

```bash
lined upgrade                        # upgrade to the latest version
lined upgrade --check                # check for updates without installing
lined upgrade <version>              # install a specific version
lined upgrade --registry <registry>  # use a custom npm registry
```

### Automatic Update Checks

The global CLI checks for updates in the background during normal terminal use, caching results for 24 hours. When a newer version is available, it prints a notice to stderr without installing it.

Set `LINED_NO_UPDATE_CHECK=1` to disable these checks and notices. They are also disabled in CI and for Homebrew installations.

### Move an Existing Install to the Split Directory Layout

Lined 0.3.0 is the first release that supports the split directory layout. Lined 0.2.x and earlier use the single-root layout for fresh installs and upgrades.

`lined upgrade` keeps an existing default install in `~/.lined` on Unix or `%USERPROFILE%\.lined` on Windows. The command upgrades the CLI in that directory. It does not move the install to the split platform directories. You can continue to use the existing layout.

To use the split layout now, remove the existing install. Then install Lined again. Run `lined implode` in a shell that uses the current install. The command removes the generated environment file and shell profile entries. It does not unset directory variables in the current shell. Unset all Lined directory variables before you run the installer. This can include values from an earlier preview environment file. Alternatively, start a new shell after `lined implode`. Then run the installer in the new shell.

::: warning
`lined implode` removes all Lined-managed Node.js runtimes, global packages, configuration, and caches. Keep the existing layout if you do not want to recreate that data.
:::

```bash
lined implode
unset LINED_HOME LINED_DATA_DIR LINED_BIN_DIR LINED_CACHE_DIR
curl -fsSL https://vite.plus | bash
```

On Windows:

```powershell
lined implode
Remove-Item Env:\LINED_HOME, Env:\LINED_DATA_DIR, Env:\LINED_BIN_DIR, Env:\LINED_CACHE_DIR -ErrorAction SilentlyContinue
irm https://vite.plus/ps1 | iex
```

Also remove persistent definitions of `LINED_HOME`, `LINED_DATA_DIR`, `LINED_BIN_DIR`, and `LINED_CACHE_DIR` from your shell profile or system environment. A fresh install uses `LINED_HOME` or a complete `LINED_*_DIR` group that remains set. `LINED_HOME` selects the single-root layout. If you install Lined 0.2.x or earlier, the installer also uses this layout. The installer prints a notice.

### Rollback

Lined keeps the **3 most recent** versions installed so you can revert quickly:

```bash
lined upgrade --rollback
```

Older versions are pruned automatically after each upgrade. The active version and the previous version are always kept, so a rollback target is never removed.

### Homebrew

The [official Homebrew tap](/guide/homebrew) owns its installed binary. Update it with:

```bash
brew upgrade voidzero-dev/vite-plus/lined
```

`lined upgrade` detects the installed formula and shows its Homebrew upgrade command without downloading or installing another version. This also applies to `--force`, a specific version, and `--rollback`. The script installer's rollback and automatic pruning do not apply to Homebrew installations.

For the tap, run `lined` after upgrading to install the new version's dependencies in your user data directory. Setup preserves your management preferences.

For the tap, `lined upgrade --check` directs you to `brew outdated voidzero-dev/vite-plus/lined`. Automatic npm update checks and notices are disabled for Homebrew installations.

To switch to the tap, follow the [migration steps](/guide/homebrew#switch-an-existing-installation).

## Preview Builds

Some Lined pull requests publish temporary packages for testing before an npm release. Treat these as nightly or bleeding-edge builds: they are useful when you want to verify a specific fix, test a fresh upstream dependency bump, or confirm a change before the next release. For day-to-day work, prefer the published `latest` release.

Each commit on an eligible pull request is published to the [registry bridge](https://registry-bridge.viteplus.dev/). The bridge serves these builds as ordinary npm versions of the form `0.0.0-commit.<sha>` and proxies every other package to the npm registry. That means you install a preview with normal version specs instead of mutable URLs, and the same versions resolve in CI.

Both `lined` and `@lined/core` publish under the same `0.0.0-commit.<sha>` version. Each pull request carries a comment listing the exact version for its latest commit, along with ready-to-copy install steps.

You can find preview builds in pull requests that automatically update upstream dependencies. For examples, search the merged pull requests for [upstream dependency updates](https://github.com/voidzero-dev/vite-plus/pulls?q=is%3Apr+is%3Amerged+upgrade+upstream+dependencies).

Preview builds are addressed by pull request number or commit SHA. They are not a stable version range, and you should avoid leaving them in long-lived branches unless a maintainer asks you to.

### Global `lined` Preview

For a Homebrew installation, follow the [tap preview instructions](/guide/homebrew#test-a-preview-build).

Install a preview build of the global CLI by passing `LINED_PR_VERSION` to the installer. Pass a pull request number or a commit SHA:

```bash
curl -fsSL https://vite.plus | LINED_PR_VERSION=<pr-or-sha> bash
```

On Windows:

```powershell
$env:LINED_PR_VERSION = "<pr-or-sha>"
irm https://vite.plus/ps1 | iex
Remove-Item Env:\LINED_PR_VERSION
```

The installer uses the registry bridge to resolve the ref to a `0.0.0-commit.<sha>` build. It installs this build like other versions. Run `lined toolchain --global` to show the active build and tool versions. After testing, run `lined upgrade --force` to restore the published release. You can also run the installer without `LINED_PR_VERSION`.

### Local `lined` Preview

To use the same preview in a project, follow [Update Lined](/guide/upgrade-project#preview-builds).
