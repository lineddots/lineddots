// Use the plugin API that matches the bundled linter. This entry also makes
// the API accessible through a direct lined dependency under strict pnpm.
// The migrator and prefer-lined-imports rule both target this entry.

export { definePlugin, defineRule, eslintCompatPlugin } from '@oxlint/plugins';
export type * from '@oxlint/plugins';
