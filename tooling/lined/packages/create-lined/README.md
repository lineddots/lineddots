# create-lined

Create a new [Lined](https://lineddots.up.railway.app) project without installing the global `lined` CLI.

```bash
pnpm create lined
npm create lined@latest
yarn create lined
bun create lined
```

This runs [`lined create`](https://lineddots.up.railway.app/guide/create) from the `lined` package and uses the package manager that ran it, unless you pass `--package-manager` or create the project inside an existing workspace. Arguments are forwarded unchanged, so the first argument is the template:

```bash
pnpm create lined vite:application --directory my-app
pnpm create lined vite -- --template react-ts
```

npm needs `--` before options meant for `lined create`, for example `npm create lined@latest -- vite:library --no-interactive`.
