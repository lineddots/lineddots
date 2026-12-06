import cloudflare from '@cloudflare/oxlint-config/vite-plus';
import { defineConfig } from 'lined';

export default defineConfig({
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: cloudflare.ignorePatterns,
    options: { typeCheck: true },
    jsPlugins: [{ name: 'lined', specifier: 'lined/oxlint-plugin' }],
    rules: {
      'no-console': ['error', { allow: ['error'] }],
      'typescript/no-non-null-assertion': 'off',
      'lined/prefer-lined-imports': 'error',
    },
  },
  run: {
    cache: true,
  },
});
