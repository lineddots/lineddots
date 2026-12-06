# Environment

`lined env` manages the complete JavaScript environment: one Node.js runtime and one selected package manager. npm, pnpm, Yarn, and Bun are peer package-manager families. It belongs to the [global CLI](/guide/global-cli) and is not included in the project-local `lined` package.

## Overview

Think of the project environment as two independently selected components:

- **Node.js** is the runtime used to execute JavaScript tools and scripts. Each project can declare the Node.js version it needs.
- **The package manager** installs and manages project dependencies. Each project can select npm, pnpm, Yarn, or Bun and declare its version.

For example, a project can use Node.js 24 with pnpm 10. Changing its Node.js version does not change its package-manager selection, and switching from pnpm to Yarn does not change its Node.js version. Lined resolves both components when you run a command so that you can move between projects without manually switching tools.

Lined connects these selections to your shell through **shims**: small launchers named `node`, `npm`, `pnpm`, `yarn`, and `bun`, along with their aliases. In managed mode, a shim resolves and launches the appropriate tool for the current project. Commands such as `lined install` use the project's selected package manager; invoking `pnpm` directly always runs pnpm, even in a project that selects another manager.

Managed mode is on by default, so Node.js and configured package-manager shims resolve through Lined and pick the right versions for the current project. Fresh installers record managed mode for npm, pnpm, Yarn, and Bun after the user enables environment management.

Use `lined env off` to disable managed mode for Node.js and package managers. See [Environment Modes](#environment-modes) below for details and how to switch to system tools.

Most commands operate on both components when no selector is given. Add `node`, `pm`, `npm`, `pnpm`, `yarn`, or `bun` to narrow the command. `pm` means all four families for listing and cleanup, but the single selected package manager for project operations.

Unqualified versions remain Node.js versions for compatibility:

```bash
lined env pin 22.0.0               # Node.js only
lined env pin pnpm@10.18.0         # pnpm only
lined env pin node@24 pnpm@12      # Both components
lined env pin 22.0.0 pnpm@10.18.0  # Also both components
```

Use `lined env pin` to save a project's versions, `lined env default` to set fallback versions, and `lined env use` to override versions for the current shell. Run `lined env current` to see the resolved environment.

## Node.js Selection

To select the project's Node.js version, Lined checks the current directory first, then walks up through its parents. The nearest directory with a supported declaration wins. Within each directory, sources are checked in this order:

1. `.node-version` file
2. `devEngines.runtime` in `package.json` (the [devEngines standard](https://docs.npmjs.com/cli/v11/configuring-npm/package-json#devengines))
3. `engines.node` in `package.json`
4. `.nvmrc` file

If no directory declares a version, Lined uses the global default (`lined env default`) and then the latest LTS.

The `lts` alias selects the newest LTS release. The `latest` alias selects the newest stable release, LTS or not, and skips pre-releases such as `27.0.0-alpha.0.0.0`. To use a pre-release, specify its exact version.

`devEngines.runtime` ranks above `engines.node` because it declares the development-environment requirement, while `engines.node` is a consumer-facing support range. `lined env doctor` warns when declared sources conflict.

`devEngines.runtime.version` accepts only semver versions and ranges, as in npm and pnpm. Aliases such as `lts/*` and `latest` work in `.node-version`, `.nvmrc`, and CLI arguments, but not in this field. When this field selects the Node.js version, an alias makes the command fail with the default `onFail` (`error`) or `download`. With `warn` or `ignore`, Lined skips the entry and checks the next sources. When a valid `.node-version` in the same directory selects the version, an alias in this field only causes a warning, and no warning when its `onFail` is `ignore`. To pin the current LTS release there, run `lined env pin lts`.

::: tip Using pnpm with Lined runtime management
pnpm can also manage the runtime declared in `devEngines.runtime`. When both pnpm and Lined manage Node.js, they can download the same version separately or select different versions, causing inconsistent behavior between commands.

If your project uses Lined to manage Node.js and pnpm versions, add these settings to the project's `pnpm-workspace.yaml` (pnpm 11+):

```yaml
runtimeOnFail: ignore
pmOnFail: ignore
```

[`runtimeOnFail`](https://pnpm.io/settings/cli#runtimeonfail) disables pnpm's automatic management of declared runtimes. [`pmOnFail`](https://pnpm.io/settings/cli#pmonfail) prevents pnpm from switching to the package-manager version declared in `package.json`. Commit these settings so the project shares the same policy.

`runtimeOnFail: ignore` also affects other declared runtimes, including Bun and Deno. If the project relies on pnpm to manage them, consider that before enabling this setting. Switching an existing project to this policy can change runtime entries in `pnpm-lock.yaml` on the next install; review and commit those changes with the configuration.
:::

## Package-Manager Selection

Package-manager selection uses this priority:

1. Explicit command override
2. `LINED_PACKAGE_MANAGER`
3. Top-level `packageManager`
4. `devEngines.packageManager`
5. Lockfile or manager-specific configuration
6. The named package manager's global default version
7. The named shim's latest release (Node.js' bundled version for `npm`)

`LINED_PACKAGE_MANAGER` selects the manager and version for commands such as `lined install`. Direct package-manager shims ignore this variable and use independent version overrides:

| Variable          | Shims                       |
| ----------------- | --------------------------- |
| `LINED_NPM_VERSION`  | `npm`, `npx`                |
| `LINED_PNPM_VERSION` | `pnpm`, `pnpx`, `pn`, `pnx` |
| `LINED_YARN_VERSION` | `yarn`, `yarnpkg`           |
| `LINED_BUN_VERSION`  | `bun`, `bunx`               |

These variables accept a version, range, or npm dist-tag, such as `10.18.0`, `10`, `latest`, or `latest-10`, and override the matching shim's project and default versions. They do not change the manager or version selected by `lined install`.

`lined env use pnpm@10.20.0` sets `LINED_PNPM_VERSION` for the current shell, just as `lined env use node@22` sets `LINED_NODE_VERSION`. Each package manager has its own override, so switching Yarn does not clear a pnpm override. `lined env use` does not set or clear `LINED_PACKAGE_MANAGER`.

Direct shims resolve their version from the matching environment variable, then the matching session file when no shell wrapper is available, then project configuration and the family default. `lined env current pnpm` and `lined env which pnpm` inspect this shim selection; `lined env current pm` reports the manager selected for lined commands.

```bash
LINED_PACKAGE_MANAGER=pnpm@10.18.0 lined install
LINED_PNPM_VERSION=10.20.0 pnpm --version
```

The overrides apply in managed mode. A package manager can also perform its own version switching after Lined launches it; for example, pnpm 11+'s [`pmOnFail`](https://pnpm.io/settings/cli#pmonfail) defaults to `download` and may switch back to the version in `package.json`. To let Lined control the pnpm version, set `pmOnFail: ignore` in the project's `pnpm-workspace.yaml`. In pnpm 10, the corresponding setting is `managePackageManagerVersions`.

A project selection applies only to its matching shims. For example, pnpm controls `pnpm`, `pnpx`, `pn`, and `pnx`; invoking `npm` still resolves npm independently. Without a matching project selection, a named shim uses its configured default version and otherwise uses the latest release without prompting. The npm shim falls back to Node's bundled npm. `lined env use npm` selects standalone npm's latest release for the current shell when no project version or global default is configured.

Package-manager specs follow npm's order: an exact version, then a semver range, then a dist-tag. `default` is an alias of `latest`, except for npm, where it selects the npm on `PATH`.

::: details Dist-tag caching
When a package-manager dist-tag such as `latest` or `latest-10` is resolved, including a named shim falling back to the latest release, the resolved version is cached for one hour. An expired cache remains available when the registry cannot be reached. Registries other than `https://registry.npmjs.org` that have credentials in `.npmrc` are queried on every resolution, because their responses can differ between users.
:::

`pn` runs the same managed binary as `pnpm`, and `pnx` runs the same managed binary as `pnpx` (`pnpm dlx`). These aliases also work with managed pnpm versions older than v11.

## Environment Modes

Managed mode is on by default, so Node.js and configured package-manager shims resolve through Lined and pick the right versions for the current project. Fresh installers record managed mode for npm, pnpm, Yarn, and Bun after the user enables environment management.

To enable managed mode, run:

```bash
lined env on
```

This enables managed mode for both components. Their modes can also be changed independently, including one package-manager family:

```bash
lined env on node
lined env off pm
lined env off pnpm
lined env on bun
```

If you do not want Lined to manage Node.js first, run:

```bash
lined env off
```

This switches both components to system-first mode. Lined prefers system tools and falls back to managed installations. Mixed configurations compose: package-manager launchers that look up Node.js through PATH receive the runtime selected by the Node mode.

Using `pm` records the selected mode for all currently supported package managers and replaces their individual choices. An unscoped `on` or `off` does the same while also changing Node.js.

## Commands

### Setup

- `lined env setup` creates tool shims and writes shell setup scripts.
- `lined env setup --refresh` recreates Lined shims and regenerates shell setup scripts using your saved preferences.
- `lined env on` / `lined env off` switches between Lined-managed and system-first modes; append `node`, `pm`, `npm`, `pnpm`, `yarn`, or `bun` to narrow the change.
- `lined env print` prints PATH setup for both components; append a selector to print one.

Upgrades refresh the setup automatically. Open a new terminal or reload your shell setup script afterward.

PowerShell needs to dot-source the generated setup script in the current shell before `lined env use` can affect only that shell session:

```powershell
. "$env:APPDATA\lined\env.ps1"
```

If an older Lined install uses `%USERPROFILE%\.lined`, source the `env.ps1` file in that directory instead.

Add that line to the end of your PowerShell `$PROFILE` to apply it automatically in new shells. It does not require elevated privileges.

Create the profile file if it does not already exist:

```powershell
if (-not (Test-Path $PROFILE)) { New-Item $PROFILE -Force }
```

Open the profile file for editing:

```powershell
Invoke-Item $PROFILE
```

Windows Command Prompt (`cmd.exe`) cannot define the wrapper function needed for `lined env use` to update the current shell session. Use the generated `lined-use.cmd` command instead:

```batch
lined-use 20
node --version
lined-use --unset
```

Only `lined env use` needs this alternate command. Other `lined env` commands work normally in Command Prompt. `lined env setup` creates `lined-use.cmd` in the bin directory on Windows.

In CI, `lined env use` can run without shell initialization. It writes a temporary session file per runtime or package manager in the resolved state directory, such as `.session-node-version` or `.session-pnpm-version`. Later shim calls in the same job use these files to resolve the same environment.

#### Shell completion

The global CLI supports Tab completion in Bash, Zsh, Fish, Nushell, and PowerShell. Run `lined env setup` and follow its printed shell setup instructions to enable it. Press Tab to complete commands, or project task names after `lined run` and `linedr`.

- **Zsh**: Run `autoload -Uz compinit; compinit` before loading the setup script if your shell has not initialized completion.
- **Nushell**: Completion requires `fish` on `PATH`. Use Nushell 0.112.1 or later; see [Nushell version](/guide/global-cli#nushell-version).

### Manage

- `lined env default` shows the global Node.js default and each configured package-manager version. Bare versions set Node.js; qualified specs such as `pnpm@10.18.0` set that package manager's shim default without replacing the defaults for Bun, Yarn, or npm. `--unset` clears all defaults unless scoped.
- `lined env default <lts|latest>` and package-manager dist-tags such as `pnpm@latest` or `pnpm@latest-10` re-resolve on each use, so the default follows the tag, including new majors for `latest`. Other versions and ranges, such as `24` or `pnpm@10`, resolve to an exact version when set.
- `lined env pin` shows or writes project pins. Node.js pins use the current directory. Package-manager pins use the workspace root `package.json`, or the current project `package.json` outside a workspace. Pinning both components can update two different files.

  Existing `.node-version` and top-level `packageManager` fields keep being updated for compatibility. An existing `.nvmrc` is updated when it is the effective Node source in the current directory. Its comments and other non-version content are preserved. Otherwise Lined writes the matching `devEngines` entry.

  Use `--target node-version`, `--target nvmrc`, `--target dev-engines`, or `--target package-manager` to choose the pin source explicitly. This does not change the project directory. Package-manager output shows the file path relative to the current working directory and the field that was updated, or the target before an existing overwrite prompt. Pinning in a child directory does not modify an inherited `.nvmrc`.

- `lined env unpin` (alias for `lined env pin --unpin`) removes both effective pins by default. Append a selector to remove one. Node.js removal uses the current directory. Package-manager removal uses the workspace root manifest, or the current project manifest outside a workspace. `--target` selects the pin source within that scope. The output identifies the removed package-manager field, or the fields checked when no matching pin is found. Lower-priority declarations are not deleted.
- `lined env use` activates the complete project environment. Explicit specs override selected components; `--unset` clears both unless scoped.
- `lined env install` installs the complete resolved environment, a selected component, or explicit specs.
- `lined env uninstall` removes the Node.js version resolved from an explicit version or selector, such as `22` or `lts`. Package managers require a qualified exact version, such as `pnpm@10.18.0`.
- `lined env clean` removes unused installs. Use `clean node`, `clean pm`, or a concrete manager. Current and configured-default versions are preserved. Cleaning Node.js also removes partial downloads left by interrupted installs.
- `lined env exec` runs a command in the resolved environment. Use `--node` and `--package-manager`; `--npm` is an alias for `--package-manager npm@…`.
- `lined node` uses the resolved Node.js runtime and exposes the selected package-manager path to child processes. It runs Node.js as is, so TypeScript files get Node.js type stripping only; [`linedx <file>`](/guide/linedx#running-scripts) runs them on the same runtime with full TypeScript support.

### Inspect

- `lined env current` shows the current resolved environment
- `lined env doctor` runs environment diagnostics. Append `node` to focus on Node.js, `pm` for all package managers, or `npm`, `pnpm`, `yarn`, or `bun` for a specific package manager.
- `lined env which` shows which tool path will be used
- `lined env list` shows separate Node.js, npm, pnpm, Yarn, and Bun sections; selectors narrow output
- `lined env list-remote` fetches Node.js and all four PM registries concurrently; selectors narrow network work. `--lts` implicitly selects Node.js.

## Project Setup

- Pin a project version with `lined env pin`
- Use `lined install`, `lined dev`, and `lined build` normally
- Let Lined pick the right runtime for the project

## Examples

```bash
# Setup
lined env setup                  # Create Node.js and package-manager shims
lined env on                     # Manage Node.js and package managers
lined env off pm                 # Prefer system package managers only
lined env off pnpm               # Prefer system pnpm only
lined env print                  # Print PATH setup for both components

# Manage
lined env pin lts                # Pin Node.js only to an exact version
lined env pin node@26            # Pin Node.js 26 to an exact version
lined env pin lts pnpm@10        # Pin both project components to exact versions
lined env pin pnpm@latest-10     # Pin pnpm to the version of its latest-10 dist-tag
lined env install                # Install the complete resolved environment
lined env use 20 pnpm@10         # Override both components for this shell
lined env use --unset pnpm       # Remove only the pnpm session version
lined env use --unset pm         # Remove all package-manager session versions

# Manage (global)
lined env default lts            # Always use the latest LTS, including new majors
lined env default node@24        # Pin the Node.js default to an exact version
lined env default pnpm@10        # Pin the pnpm default to an exact version
lined env clean                  # Remove unused managed Node.js and package manager versions

# Inspect
lined env current                # Show current resolved environment
lined env current --json         # JSON output for automation
lined env which node             # Show which node binary will be used
lined env which npx              # Show pinned package-manager alias when packageManager matches
lined env list                   # Show every locally installed component
lined env list node              # Show only Node.js installations
lined env list-remote --lts      # List only Node.js LTS versions

# Execute
lined env exec --node lts --package-manager pnpm@10 pnpm install
lined env exec node -v           # Use shim mode with automatic version resolution
lined node script.js             # Shorthand: run a Node.js script with the resolved version
lined node -e "console.log(1+1)" # Shorthand: forward any node flag or argument
```

## JSON output

The JSON output for `current`, `list`, and `list-remote` is organized by component. `current --json` returns sibling `node` and `package_manager` objects:

```json
{
  "node": {
    "version": "22.0.0",
    "source": "devEngines.runtime",
    "source_path": "/project/package.json",
    "project_root": "/project",
    "bin_path": "/home/.local/share/lined/js_runtime/node/22.0.0/bin/node",
    "installed": true,
    "mode": "managed"
  },
  "package_manager": {
    "name": "pnpm",
    "version": "10.18.0",
    "source": "packageManager",
    "source_path": "/project/package.json",
    "project_root": "/project",
    "bin_paths": {
      "pnpm": "/home/.local/share/lined/package_manager/pnpm/10.18.0/pnpm/bin/pnpm",
      "pnpx": "/home/.local/share/lined/package_manager/pnpm/10.18.0/pnpm/bin/pnpx"
    },
    "installed": true,
    "mode": "managed"
  }
}
```

`list --json` and `list-remote --json` group the component arrays:

```json
{
  "node": [],
  "package_managers": {
    "npm": [],
    "pnpm": [],
    "yarn": [],
    "bun": []
  }
}
```

Selectors omit unselected top-level fields or PM families. Registry listing is all-or-error: Lined prints no partial human or JSON result when any selected registry request fails.

## Custom Node.js Mirror

Set `LINED_NODE_DIST_MIRROR` to use a mirror for Node.js version lookups and downloads. The default URL depends on your platform.

- macOS, Windows, and glibc Linux use `https://nodejs.org/dist`.
- musl Linux uses `https://unofficial-builds.nodejs.org/download/release`.

```bash
# Install a specific version from your custom mirror
LINED_NODE_DIST_MIRROR=https://my-mirror.example.com/nodejs/dist lined env install 22

# Set the global default version using a custom mirror
LINED_NODE_DIST_MIRROR=https://my-mirror.example.com/nodejs/dist lined env default lts

# Set it permanently in your shell profile (.bashrc, .zshrc, etc.)
echo 'export LINED_NODE_DIST_MIRROR=https://my-mirror.example.com/nodejs/dist' >> ~/.zshrc
```

For firewall rules, see [Network Hosts](/guide/global-cli#network-hosts).

## Node.js Signature Verification

When installing Node.js from the official `nodejs.org` distribution, Lined downloads the PGP-signed `SHASUMS256.txt.asc` and verifies it against the bundled Node.js release keys before trusting any checksum. This protects against a tampered `SHASUMS256.txt` paired with a matching malicious archive. The SHA-256 checksum of the downloaded archive is always verified afterward.

Custom mirrors (`LINED_NODE_DIST_MIRROR`) that publish only the plain `SHASUMS256.txt` fall back to checksum-only verification. A mirror that does publish a `.asc` still has its signature verified, and an invalid signature is a hard error.

If a future keyring or certificate issue blocks downloads, set `LINED_NODE_SKIP_SIGNATURE_VERIFY` to temporarily bypass PGP verification. The SHA-256 checksum is still verified, and Lined prints a warning when the signature check is skipped:

```bash
LINED_NODE_SKIP_SIGNATURE_VERIFY=1 lined env install 22
```

## Replacing nvm or fnm

`lined env` can replace [nvm](https://github.com/nvm-sh/nvm) and [fnm](https://github.com/Schniz/fnm) for Node.js version management. It reads the version files that those tools use, so existing projects need no changes. The `lined env` commands do not run Node.js themselves, so projects that use older releases, such as Node.js 16 or 18, also work.

### Similarities between nvm or fnm and Lined

- `.nvmrc` and `.node-version` files work as they are. Lined also reads `engines.node` and `devEngines.runtime` in `package.json`. See [Node.js Selection](#node-js-selection) for the order of these sources.
- An `.nvmrc` file can contain an exact version such as `18.20.8` or `v18.20.8`, a major version such as `18`, an LTS alias such as `lts/*` or `lts/hydrogen`, or `node` for the latest release. Lined ignores `system`, `default`, and `iojs`, and then checks the next source.
- You do not need a directory-change hook, such as `fnm env --use-on-cd` or an nvm auto-use script. The `node`, `npm`, and `npx` shims select the version for the current directory each time they run. An editor or a script gets the same version when the shim directory is on its `PATH`.
- When a shim needs a version that is not installed, Lined installs it. To install a version in advance, use `lined env install`.

### Command Equivalents

| Task                               | nvm                       | fnm                               | Lined                               |
| ---------------------------------- | ------------------------- | --------------------------------- | ----------------------------------- |
| Install a version                  | `nvm install 18`          | `fnm install 18`                  | `lined env install 18`                 |
| Use a version in the current shell | `nvm use 18`              | `fnm use 18`                      | `lined env use 18`                     |
| Set the default version            | `nvm alias default 18`    | `fnm default 18`                  | `lined env default 18`                 |
| Pin the project version            | Edit `.nvmrc`             | Edit `.node-version`              | `lined env pin 18`                     |
| Show the current version           | `nvm current`             | `fnm current`                     | `lined env current`                    |
| List installed versions            | `nvm ls`                  | `fnm list`                        | `lined env list node`                  |
| List available versions            | `nvm ls-remote`           | `fnm list-remote`                 | `lined env list-remote node`           |
| Run a command with a version       | `nvm exec 18 node app.js` | `fnm exec --using=18 node app.js` | `lined env exec --node 18 node app.js` |
| Show the path of `node`            | `nvm which current`       |                                   | `lined env which node`                 |
| Uninstall a version                | `nvm uninstall 16.20.2`   | `fnm uninstall 16.20.2`           | `lined env uninstall 16.20.2`          |

`lined env use` changes only the current shell, and it needs the shell setup from `lined env setup`. In Command Prompt, use `lined-use` instead. See [Setup](#setup).

`lined env pin` updates an existing `.nvmrc` or `.node-version` file. See [Manage](#manage) for the other pin targets.

### Migrating from nvm or fnm

1. Install the Lined global CLI. See [Install `lined` Globally](/guide/#install-lined-globally).
2. Make sure that Lined manages Node.js:

   ```bash
   lined env on node
   ```

3. Remove the lines that load nvm or fnm from your shell profile, such as `~/.zshrc`, `~/.bashrc`, or the PowerShell `$PROFILE`. These lines put the `node` of nvm or fnm before the Lined shims on `PATH`. For example:

   ```bash
   # nvm
   export NVM_DIR="$HOME/.nvm"
   [ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"

   # fnm
   eval "$(fnm env --use-on-cd)"
   ```

4. Open a new terminal and run `lined env doctor node`. In its `PATH` section, the `node` line must show the Lined shim. A warning such as `node ~/.nvm/... (not lined shim)` means that another `node` still comes first.
5. In each project, run `node -v` to check the selected version.
6. Install the global command-line tools that you need again with [`lined install -g`](/guide/package-management/global-packages). Packages that you installed with `npm install -g` under nvm or fnm stay in the directories of those tools.
7. After you check your projects, you can uninstall nvm or fnm.

### Older Node.js Releases

`lined env` can install a Node.js release when the Node.js project publishes a binary for your operating system and CPU architecture.

Package managers and other tools that you run keep their own Node.js requirements.
