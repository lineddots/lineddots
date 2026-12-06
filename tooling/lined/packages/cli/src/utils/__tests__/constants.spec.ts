import { afterEach, describe, expect, it, vi } from 'vitest';

import corePkg from '../../../../core/package.json' with { type: 'json' };
import cliPkg from '../../../package.json' with { type: 'json' };

describe('Lined dependency versions', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('uses the concrete CLI and core versions by default', async () => {
    vi.stubEnv('LINED_VERSION', '');
    vi.stubEnv('LINED_OVERRIDE_PACKAGES', '');
    vi.resetModules();

    const { LINED_CORE_VERSION, LINED_OVERRIDE_PACKAGES, LINED_VERSION } =
      await import('../constants.ts');

    expect(LINED_VERSION).toBe(cliPkg.version);
    expect(LINED_CORE_VERSION).toBe(corePkg.version);
    expect(LINED_OVERRIDE_PACKAGES.vite).toBe(
      `npm:@lined/core@${corePkg.version}`,
    );
  });

  it.each(['1.0.1', '0.0.0', '0.0.0-commit.0c515e3'])(
    'keeps the core manifest version for LINED_VERSION %s',
    async (version) => {
      vi.stubEnv('LINED_VERSION', version);
      vi.stubEnv('LINED_OVERRIDE_PACKAGES', '');
      vi.resetModules();

      const { LINED_CORE_VERSION } = await import('../constants.ts');

      expect(LINED_CORE_VERSION).toBe(corePkg.version);
    },
  );

  it('preserves explicit prerelease overrides', async () => {
    const vitePlusUrl = 'https://pkg.pr.new/voidzero-dev/vite-plus@1891';
    const viteCoreUrl =
      'https://pkg.pr.new/voidzero-dev/vite-plus/@lined/core@1891';
    vi.stubEnv('LINED_VERSION', vitePlusUrl);
    vi.stubEnv('LINED_OVERRIDE_PACKAGES', JSON.stringify({ vite: viteCoreUrl, vitest: '4.1.9' }));
    vi.resetModules();

    const { LINED_OVERRIDE_PACKAGES, LINED_VERSION } = await import('../constants.ts');

    expect(LINED_VERSION).toBe(vitePlusUrl);
    expect(LINED_OVERRIDE_PACKAGES.vite).toBe(viteCoreUrl);
  });
});
