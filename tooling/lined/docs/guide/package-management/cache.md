# lined pm cache

Inspect or clean the package manager's download cache or store. This is distinct from [`lined cache`](/guide/cache), which manages task results.

```bash
lined pm cache dir
lined pm cache clean
```

## Options

- `dir` and `path` print the cache or store location.
- `clean` requests native cache cleanup.

Other subcommands warn and exit successfully without running a command. There are no additional Lined options.

### `dir`

Print the cache or store location. Alias: `path`. There are no command-specific options.

### `clean`

Request native cache cleanup. There are no command-specific options.

## Compatibility

### `dir`

- **npm:** `npm config get cache`.
- **pnpm:** `pnpm store path`.
- **Yarn Classic:** `yarn cache dir`.
- **Yarn Modern:** `yarn config get cacheFolder`.
- **Bun:** `bun pm cache`.

### `clean`

- **npm:** `npm cache clean`.
- **pnpm:** `pnpm store prune`. Prunes the store rather than deleting all content.
- **Yarn Classic:** `yarn cache clean`.
- **Yarn Modern:** `yarn cache clean`.
- **Bun:** `bun pm cache rm`.

npm normally requires an explicit native `--force` for cache deletion:

```bash
lined pm cache clean -- --force
```

That example is npm-specific. Lined does not expose a separate `lined pm store` command.

## Native Options

For native options, see [npm config](https://docs.npmjs.com/cli/v11/commands/npm-config), [npm cache](https://docs.npmjs.com/cli/v11/commands/npm-cache), [pnpm store](https://pnpm.io/cli/store), [Yarn config get](https://yarnpkg.com/cli/config/get), [Yarn cache clean](https://yarnpkg.com/cli/cache/clean), [Yarn Classic cache](https://classic.yarnpkg.com/en/docs/cli/cache), and [Bun pm cache](https://bun.com/docs/pm/cli/pm). To pass these options through Lined, see [Native Arguments](./#native-arguments).
