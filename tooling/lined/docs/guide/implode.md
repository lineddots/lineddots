# Removing Lined

Use `lined implode` to remove the Lined-managed [global `lined` installation](/guide/global-cli) and related user data from your machine. It does not remove `lined` dependencies from projects or packages owned by Homebrew.

## Overview

`lined implode` is the cleanup command for removing a Lined installation and its managed data. Use it if you no longer want Lined to manage your runtime, package manager, and related local tooling state.

::: info
If you decide Lined is not for you, please [share your feedback with us](https://discord.gg/cAnsqHh5PX).
:::

## Usage

```bash
lined implode
```

Review the directories and shell profiles listed by the command, then type `boom` to confirm removal. Any other input cancels the operation.

Skip the confirmation prompt with:

```bash
lined implode --yes
```

## Homebrew

For the [official Homebrew tap](/guide/homebrew), run `lined implode` first to remove Lined-managed runtimes, global packages, configuration, shims, and shell entries. Then remove the Homebrew package:

```bash
lined implode
brew uninstall voidzero-dev/vite-plus/lined
```

The confirmation prompt explains that the Homebrew package will remain installed. After cleanup, `lined implode` shows the uninstall command for the owning formula.

To keep your data when switching installations, follow the [migration steps](/guide/homebrew#switch-an-existing-installation) instead of running `lined implode`.

Restart your terminal before you run `lined` again. In Bash, you can run `hash -r` instead to clear cached command paths. If the Homebrew package is still installed, the next `lined` command starts first-run setup again.
