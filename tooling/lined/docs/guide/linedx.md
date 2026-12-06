# Running Binaries

Use `linedx`, `lined exec`, and `lined dlx` to run package binaries and scripts without switching between local installs, downloaded packages, and project-specific tools.

## Overview

`linedx` does one of two things, depending on its first argument:

- [`linedx <package>`](#running-package-binaries) runs a binary from a local or remote npm package, like `npx`.
- [`linedx <file>`](#running-scripts) runs a TypeScript or JavaScript file, like `tsx`, and [`linedx --watch <file>`](#watch-mode) runs it again when a file it uses changes, like `tsx watch`.

The other commands give stricter control over where a binary comes from:

- [`lined exec`](#lined-exec) runs a command from local `node_modules/.bin` directories, falling back to `PATH`.
- [`lined dlx`](#lined-dlx) runs a package binary without adding it as a dependency.

`linedx -v` or `linedx --version` prints the Lined version, like `lined --version`. In `package.json` scripts, `linedx` prints the version of the project's `lined` package.

## Running Package Binaries

```bash
linedx [options] <pkg[@version]> [args...]
```

`linedx` looks for the binary in local `node_modules/.bin` directories, Lined-managed global packages, and the system `PATH`, in that order. If none has it, `linedx` downloads the package and runs it via `lined dlx`. With `pkg@version`, `--package/-p`, or `--shell-mode`, it runs via `lined dlx` directly.

### Options

- `-p, --package <name>` installs one or more additional packages before running the command
- `-c, --shell-mode` executes the command inside a shell
- `-s, --silent` suppresses Lined output and only shows the command output

### Examples

```bash
linedx eslint .
linedx create-vue my-app
linedx oxlint@1.85.0 --version
linedx -p cowsay -c 'echo "hi" | cowsay'
```

Package managers and `lined run` put `node_modules/.bin` first on `PATH`, so `package.json` scripts run the `linedx` bin of the project's `lined` package. That bin does not need the global CLI, and it looks only in local `node_modules/.bin` directories. It runs an installed binary directly, as the global `linedx` does, and `pkg@version`, `--package/-p`, or `--shell-mode` via `lined dlx`. A binary that is not installed is an error, so a script never downloads a package by accident:

```
error: linedx: 'eslint' is not installed in node_modules
note: Add it to devDependencies, or run `lined dlx eslint` to download and run it.
```

## Running Scripts

```bash
linedx [--tsconfig <path>] [node options] <file> [args...]
```

`linedx` runs TypeScript and JavaScript files directly, without a `tsx` or `ts-node` dependency. Scripts run on the project's Node.js version, the same one [`lined node`](/guide/env) selects, with the [oxc-node](https://github.com/oxc-project/oxc-node) loader that ships with Lined.

```bash
linedx ./scripts/seed.ts --dry-run
linedx scripts/build.mts
linedx --watch ./server.ts
linedx --env-file=.env ./scripts/migrate.ts
linedx --tsconfig tsconfig.scripts.json ./tools/gen.ts
```

### Files and Package Names

`linedx` runs its argument as a file when it is:

- a path (starting with `./`, `../`, or `/`; on Windows also `.\`, `..\`, a drive such as `C:\`, or `\\`) ending in `.ts`, `.mts`, `.cts`, `.tsx`, `.js`, `.mjs`, `.cjs`, or `.jsx`
- a name with one of those extensions that exists as a file, such as `scripts/seed.ts`
- a path to a file whose shebang runs `linedx` (see [Shebang Scripts](#shebang-scripts))

A missing path, or a missing name with a TypeScript extension, is an error: `linedx` never downloads a package for it. After Node.js options, such as `linedx --inspect seed.ts`, only a missing path is reported by `linedx`; Node.js reports a missing name itself. A name with a JavaScript extension that is not a file, such as `highlight.js`, runs the package of that name.

### Supported Syntax

- TypeScript syntax that Node.js type stripping rejects: enums, namespaces, parameter properties, and JSX
- Decorators with `"experimentalDecorators": true`, including `emitDecoratorMetadata`; standard decorators and `accessor` fields are not supported yet
- tsconfig `paths` for `import`, `.js` imports that point at `.ts` files, and extensionless imports
- ESM and CommonJS, including `require()` of `.ts` files; a `.cts` file is CommonJS, so it uses `import x = require('...')` and `export =`, and `import`/`export` declarations there fail with an error that suggests renaming the file to `.mts`
- TypeScript published in `node_modules`
- tsconfig `jsx`, `jsxImportSource`, `jsxFactory`, `jsxFragmentFactory`, `useDefineForClassFields`, and `verbatimModuleSyntax`; see [JSX](#jsx) and [tsconfig](#tsconfig) for the defaults

`linedx` does not type-check. Run [`lined check`](/guide/check) for that.

### Options

- `--tsconfig <path>` applies one tsconfig to every file (see [tsconfig](#tsconfig))
- `--watch` runs the file again when a file it uses changes (see [Watch Mode](#watch-mode))
- Node.js options before the file, such as `--inspect`, `--test`, `--env-file`, `--require`, and `--import`, are passed to Node.js; modules loaded with `--require` and `--import` can be TypeScript too
- Everything after the file, including `--`, is passed to the script

### Shebang Scripts

Scripts can use `linedx` as their interpreter. Make the file executable and keep its extension:

```ts
#!/usr/bin/env linedx
// scripts/release.ts
```

### In `package.json` Scripts

The `linedx` bin of the `lined` package runs scripts on its own, so `"seed": "linedx ./scripts/seed.ts"` works in `package.json` scripts without the global CLI. It runs them on the Node.js that started it, which inside `lined run` and package manager scripts is the project's version.

### Using Node.js Directly

To run TypeScript with `node`, use `--import lined/register`. This registers the Lined TypeScript loader before your script runs:

```bash
node --import=lined/register ./scripts/seed.ts
node --import lined/register --test ./test/example.test.ts
NODE_OPTIONS='--import=lined/register' node ./scripts/seed.ts
```

Install `lined` in the project first. Node.js resolves `lined/register` from the project. The loader provides the same TypeScript transforms, tsconfig resolution, and source maps as `linedx`, and requires the same Node.js versions as Lined.

If a tool starts Node.js itself, add `--import lined/register` to its Node.js arguments or `NODE_OPTIONS`. Replace an existing `--import tsx` argument with `--import lined/register`. For example, an AVA configuration can use:

```json
{
  "ava": {
    "nodeArguments": ["--import=lined/register"]
  }
}
```

Keep the tool's existing TypeScript file patterns and other settings. A JavaScript launcher can also run `await import('lined/register')` before dynamically importing a TypeScript file. A static TypeScript import in that launcher is resolved before registration, so use `--import` for static imports.

`fork()` and workers inherit the `--import` option through Node.js arguments. `NODE_OPTIONS` also passes the option to spawned Node.js processes. Replacing a child's arguments or environment follows Node.js's normal inheritance rules.

To select a tsconfig, set `LINED_SCRIPT_TSCONFIG=tsconfig.scripts.json`. The existing `TSX_TSCONFIG_PATH` variable also works, with `LINED_SCRIPT_TSCONFIG` taking precedence. Otherwise the [usual tsconfig discovery](#tsconfig) applies. Each worker selects its config from its own environment, so workers can use different configs without changing their parent.

Node.js owns its flags, test discovery, and native watch mode. Eval and stdin can import TypeScript files, but their input text is not transformed. Modules loaded with `--require` run before modules loaded with `--import`. To load a TypeScript setup file, put `--import ./setup.ts` after `--import lined/register`. Repeated imports of `lined/register` are harmless, including when a tool already runs under `linedx`.

The [compiler differences from tsx](#coming-from-tsx) also apply when you use `lined/register`.

### Watch Mode

```bash
linedx --watch [watch options] [node options] <file> [args...]
```

`linedx --watch` runs a file and runs it again when a file it uses changes, like `tsx watch`. It is not Node.js's own watch mode: `linedx` runs oxc-node's watcher (`oxnode watch`) instead, which runs the file with the `linedx` loader.

```bash
linedx --watch ./src/server.ts --port 3000
linedx --watch --include "./config/*.json" --exclude "src/**/*.test.ts" ./src/server.ts
linedx --watch --inspect --clear-screen=false ./src/index.ts
```

It watches every file the script imports or requires (in worker threads too, on Node.js 24 and later), the tsconfig files `linedx` read and the ones they `extends`, the files a failed import looked for, so creating one reruns the script, and `--env-file` files. `node_modules` is not watched unless `--include` names it. Press Return to rerun at once. Ctrl+C stops the script and the watcher; press it again to force kill. `linedx --watch --help` lists the options:

- `--include <glob>` also watches matching files, and `--exclude <glob>` never watches them
- `--clear-screen=false` (or `--no-clear-screen`) keeps the output of earlier runs; the screen is cleared only on a terminal
- `--kill-signal <signal>` stops the script before a rerun (default `SIGTERM`), and `--kill-timeout <ms>` force kills it after that long (default 5000)
- `--rerun-on-enter=false` (or `--no-rerun-on-enter`) leaves stdin to the script
- `--poll[=<ms>]` polls files instead of using file system events, for Docker, WSL, and network drives
- `--tsconfig <path>` applies one tsconfig to every file, as for `linedx <file>`

`tsx watch`'s `--ignore` and `--no-cache` and its `CHOKIDAR_USEPOLLING` variable work too (`--no-cache` does nothing: `linedx` has no transform cache), and so do the Node.js watch mode options `--watch-preserve-output` and `--watch-kill-signal`, so scripts written for `tsx watch` or `node --watch` move over. `--watch-path`, which would start Node.js's watch mode, is an error that points to `--include`, and so are `--test`, `--eval`, and other options that run no file. Other Node.js options go before the file.

### tsconfig

`linedx` reads compiler options from a tsconfig but does not type-check with it. Each file uses the nearest `tsconfig.json` above it that includes it through `files`, `include`, `exclude`, or project `references`, as `tsc` does, and `extends` is followed. Files in `node_modules` use no tsconfig, and neither does a file that no tsconfig includes, so it gets the defaults below. Such a file still resolves `paths` aliases through the nearest `tsconfig.json` above it, as tsx does: with a root tsconfig whose `include` is `["src"]`, a script in `scripts/` can import the same aliases as `src/`. Because the config depends on the file's location, not on the working directory, `linedx` compiles a file the same way wherever it runs from.

`--tsconfig <path>` applies one config to every file instead, including files that config does not include. Without `--tsconfig`, `TSX_TSCONFIG_PATH`, `TS_NODE_PROJECT`, or `OXC_TSCONFIG_PATH` can select a config, in that order. If it names a file that does not exist, or a tsconfig fails to parse, `linedx` prints a warning and runs without that config.

A file that no tsconfig applies to runs as if its `compilerOptions` were empty:

| Option                            | Without a tsconfig                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `module`                          | The module format comes from `package.json` `"type"`: ESM with `"module"`, CommonJS otherwise. `.mts` is always ESM and `.cts` always CommonJS. With a tsconfig `module` of `node16`, `node18`, `nodenext`, `es2015`, or later, `.ts` and `.tsx` files run as ESM regardless of `"type"`; for the `node*` values, `tsc` and tsx follow `"type"` instead. |
| `paths`, `baseUrl`                | None. Imports resolve as in Node.js, plus `.js` to `.ts` or `.tsx`, `.mjs` to `.mts`, `.cjs` to `.cts`, and extensionless imports.                                                                                                                                                                                                                       |
| `useDefineForClassFields`         | `true`: class fields have `[[Define]]` semantics and run natively, as with a `target` of `ES2022` or later. A lower `target` switches to `[[Set]]` semantics, as in `tsc`.                                                                                                                                                                               |
| `experimentalDecorators`          | `false`: a decorator fails with an error that asks for this option.                                                                                                                                                                                                                                                                                      |
| `emitDecoratorMetadata`           | `false`.                                                                                                                                                                                                                                                                                                                                                 |
| `jsx`, `jsxImportSource`          | The automatic runtime, importing `react/jsx-runtime` (see [JSX](#jsx)).                                                                                                                                                                                                                                                                                  |
| `verbatimModuleSyntax`            | `false`: imports whose bindings are unused at runtime are removed, with their side effects.                                                                                                                                                                                                                                                              |
| `rewriteRelativeImportExtensions` | `false`. `./file.ts` imports work either way.                                                                                                                                                                                                                                                                                                            |

Types are removed, and enums, namespaces, and parameter properties are compiled, whatever the tsconfig says. `strict`, `lib`, and other type-checking options have no effect, and `target` only changes the class field default.

### JSX

`.jsx` and `.tsx` files compile to calls into a JSX runtime, React's by default. Install the runtime they use, `react` or the package named by `jsxImportSource`; Lined does not ship one. tsconfig options select the runtime:

| tsconfig `jsx`                 | Output                                                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| not set, or `"react-jsx"`      | The automatic runtime: `jsx()` and `jsxs()` from `<jsxImportSource>/jsx-runtime`, with `jsxImportSource` defaulting to `react`     |
| `"react-jsxdev"`               | The development runtime: `jsxDEV()` from `<jsxImportSource>/jsx-dev-runtime`, with the file name, line, and column of each element |
| `"react"`                      | The classic runtime: `React.createElement()`, or `jsxFactory`, with fragments as `React.Fragment`, or `jsxFragmentFactory`         |
| `"preserve"`, `"react-native"` | The automatic runtime, because Node.js cannot run JSX                                                                              |

A classic factory that the file imports, such as `import { h, Fragment } from 'my-jsx'`, is kept even though only JSX uses it.

Pragma comments override the tsconfig for that file:

```tsx
/** @jsxImportSource my-jsx */
```

```tsx
/** @jsxRuntime classic */
/** @jsx h */
/** @jsxFrag Fragment */
import { h, Fragment } from 'my-jsx';
```

When a file has both `@jsx` and `@jsxImportSource`, `@jsxImportSource` selects the automatic runtime and `@jsx` is ignored. Pragmas are read from every comment in the file, so prose such as `// @jsxImportSource is set above` in an ordinary comment changes the runtime too.

A `.jsx` file gets a tsconfig's JSX options only when that tsconfig sets `"allowJs": true`, as in `tsc` and tsx. Otherwise it uses the defaults above.

JSX that depends on a compiler plugin is not supported. `linedx` compiles JSX only into calls to a runtime's `jsx()`, `jsxs()`, and `jsxDEV()` exports or to a classic factory. A setup that relies on a Babel or bundler plugin to transform JSX, usually with `"jsx": "preserve"`, fails at runtime or loses what that plugin adds.

### Coming from tsx

`lined migrate` rewrites tsx commands in `package.json` scripts to `linedx` and removes the `tsx` devDependency once nothing uses it; see [tsx to `linedx`](/guide/migrate-rules#tsx-to-linedx). Most scripts that run with tsx run with `linedx` unchanged. These differences can need a change:

- **JSX default**: without a tsconfig `jsx` option, tsx compiles JSX to `React.createElement()`, which needs `React` in scope, while `linedx` uses the automatic runtime. Set `"jsx": "react"` to keep the classic output. Because of its default, tsx also ignores a lone `/** @jsxImportSource … */` comment unless the file has `/** @jsxRuntime automatic */` or the tsconfig sets `"jsx": "react-jsx"`; `linedx` applies the comment on its own.
- **`.cts` files with `import` or `export`**: tsx compiles them to CommonJS, and `linedx` reports an error. Rename the file to `.mts`, or write it with `import x = require()` and `export =`.
- **`import` in a CommonJS package**: in a package without `"type": "module"`, tsx compiles a `.ts` or `.js` file that uses `import`, `export`, or `import.meta` to CommonJS, so `__filename`, `__dirname`, and `require` still work. `linedx` runs such a file as an ES module, as Node.js does, so they are not defined, and a default import of it from an ES module gets its default export rather than the whole module. Use `import.meta.filename`, `import.meta.dirname`, and `createRequire(import.meta.url)` instead.
- **`require()` resolution**: tsx maps `require('./a.js')` to `a.ts` and applies tsconfig `paths` to `require()`. `linedx` resolves `require()` as Node.js does, so write the `.ts` extension, and use `paths` aliases only with `import`.
- **Signals**: tsx turns `SIGINT` and `SIGTERM` into exit codes 130 and 143 and runs `process.on('exit')` handlers first. Under `linedx` the signal ends the script, as it does under Node.js, so clean up in a `process.on('SIGINT')` or `process.on('SIGTERM')` handler.
- **Node.js version**: `linedx` needs Node.js `^22.18.0 || ^24.11.0 || >=26.0.0`, while tsx also runs on older releases.
- **Watch mode**: `tsx watch` becomes `linedx --watch`, which takes tsx watch's options (see [Watch Mode](#watch-mode)). It also reruns the script on tsconfig edits and when a file a failed import looked for is created, which tsx watch misses.
- **Eval, REPL, and `--check`**: `linedx --eval`, the REPL, and `linedx --check` do not transform TypeScript.
- **`node --import tsx`**: replace it with [`node --import lined/register`](#using-nodejs-directly), including in tool settings and `NODE_OPTIONS`.
- **Other loaders**: replace `--import tsx` with `--import lined/register`. Registering both TypeScript loaders makes them compete for the same files.

### Coming from oxnode

`lined migrate` can replace `oxnode <file>` with `linedx <file>` and `oxnode watch <file>` with `linedx --watch <file>`. Both use oxc-node's transformer and watcher. Node.js commands and literal `NODE_OPTIONS` assignments that load `@oxc-node/core/register` use `lined/register` instead. Migration removes the standalone development dependencies only when no remaining commands or imports need them. See [oxnode to `linedx`](/guide/migrate-rules#oxnode-to-linedx).

### Coming from ts-node

`lined migrate` can replace supported transpile-only ts-node commands with `linedx`. Supported Node.js preloads and literal `NODE_OPTIONS` assignments use `lined/register`. Migration keeps commands that type-check because neither replacement performs that check. Custom compiler settings and remaining loader or API usage can also keep `ts-node` installed. See [ts-node to `linedx`](/guide/migrate-rules#ts-node-to-linedx).

## `lined exec`

Use `lined exec` to run tools already installed in your project or available in your environment.

```bash
lined exec <command> [args...]
```

Examples:

```bash
lined exec eslint .
lined exec tsc --noEmit
```

## `lined dlx`

Use `lined dlx` for one-off package execution without adding the package to your project dependencies. See the [dlx command reference](/guide/package-management/dlx) for options and package-manager compatibility.

```bash
lined dlx <package> [args...]
```

Examples:

```bash
lined dlx create-vite
lined dlx oxlint@1.85.0 --version
```
