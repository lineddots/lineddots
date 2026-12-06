import { describe, expect, it } from 'vitest';

import { extractOverrideTargetName } from './package-overrides.ts';

describe('extractOverrideTargetName', () => {
  it.each([
    ['lined', 'lined'],
    ['lined@^0.3.0', 'lined'],
    ['@vitest/coverage-v8@4', '@vitest/coverage-v8'],
    ['app>lined', 'lined'],
    ['app@1>test>@vitest/browser-playwright@4', '@vitest/browser-playwright'],
    ['app/@vitest/coverage-v8@4', '@vitest/coverage-v8'],
    ['**/vitest', 'vitest'],
    ['pkg@>4', 'pkg'],
    ['pkg@>=4', 'pkg'],
  ])('extracts %s', (selector, expected) => {
    expect(extractOverrideTargetName(selector)).toBe(expected);
  });
});
