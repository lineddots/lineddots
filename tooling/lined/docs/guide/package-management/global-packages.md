# Global Packages

Global package operations require the [global CLI](/guide/global-cli). Use `-g` to manage tools independently of a project's dependencies:

```bash
lined install -g typescript
lined install -g --node 22 typescript
lined uninstall -g typescript
lined update -g
lined list -g
lined outdated -g
```

## Storage and Node.js

Lined stores global packages in `packages/` under its resolved data directory, not in the underlying package manager's global installation directory.

Without `--node`, a global install uses the Node.js version resolved for the current directory. A project's pin therefore takes precedence over `lined env default`. See [Node.js Selection](/guide/env#node-js-selection).

`lined link` uses native package-manager links. It does not modify Lined's global package store, and those links do not appear in `lined list -g`.

## Updating Packages

Updates preserve the version specification recorded at installation. A package installed with `some-pkg@nightly` updates to the newest version of that tag. A version range stays within the range.

```bash
lined update -g some-pkg
lined update -g some-pkg@latest
lined update -g --latest
```

With --latest, future updates follow the latest tag instead of the original tag or version range.
