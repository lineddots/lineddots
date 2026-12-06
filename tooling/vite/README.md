# Lined build tool

Lined's build tool and dev server. The runtime code starts from Vite 8.4.1 and is
rebranded throughout; the upstream MIT licence is retained (see `LICENSE.md`).

The package is installed as `vite` because that is the module specifier the
ecosystem's plugins import (`@vitejs/plugin-react`, `@tailwindcss/vite`); the
command, banner, log prefix and config filename are Lined's:

```
lined            # dev server (also: lined build, lined preview)
lined.config.ts  # project config
```

Diff from upstream, all inside `dist/`:

- CLI name `vite` → `lined` (both binaries are installed).
- Banner `VITE v…` → `LINED v…`.
- Log prefix `[vite]` → `[lined]`.
- Config discovery `vite.config.*` → `lined.config.*`.
- Docs in the type declarations follow the config rename.

Everything else, including the protocol paths the HMR client and server share
(`/@vite/client`, `__vite*`), is untouched so a patch of upstream stays small.

## Licence

MIT, © Yuxi (Evan) You and Vite contributors — see [LICENSE.md](LICENSE.md).
The fork is renamed, not re-licensed.
