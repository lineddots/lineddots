# Staged Config

`lined staged` reads staged-file rules from the `staged` block in `vite.config.ts`. See the [Commit Hooks](/guide/commit-hooks).

## Example

```ts [vite.config.ts]
import { defineConfig } from 'lined';

export default defineConfig({
  staged: {
    '*': 'lined check --fix',
  },
});
```
