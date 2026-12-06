import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createCiInstallPackage } from '../install-global-cli.ts';

describe('createCiInstallPackage', () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'lined-ci-deps-'));
  });

  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it.each(['0.3.0', '0.0.0-commit.1234567'])('installs the packed core alias for %s', (version) => {
    const core = join(directory, `voidzero-dev-lined-core-${version}.tgz`);
    const cli = join(directory, `lined-${version}.tgz`);
    writeFileSync(core, '');
    const result = createCiInstallPackage(
      { vite: `npm:@lined/core@${version}`, vitest: '4.1.11' },
      cli,
    );
    expect(result.dependencies).toEqual({ 'lined': `file:${cli}`, vite: `file:${core}` });
    expect(result.overrides).toEqual({ vite: '$vite' });
  });

  it('keeps canonical dependencies compatible with older packed CLIs', () => {
    const core = join(directory, 'voidzero-dev-lined-core-0.3.0.tgz');
    writeFileSync(core, '');
    const result = createCiInstallPackage(
      { '@lined/core': '0.3.0' },
      join(directory, 'lined-0.3.0.tgz'),
    );
    expect(result.dependencies['@lined/core']).toBe(`file:${core}`);
    expect(result.overrides).toEqual({
      '@lined/core': '$@lined/core',
    });
  });
});
