import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resolveCore } from '../resolve-core.ts';
import { pack, resolvePackBin } from '../resolve-pack.ts';
import { CORE_VERSION, writeCli, writeCore, writePackageJson } from './lined-fixture.ts';

// A `lined` installation with its pack entry and the core that its `vite` alias selects.
function writeInstallation(directory: string, coreVersion = CORE_VERSION): void {
  writeCli(directory, undefined, `npm:@lined/core@${coreVersion}`);
  writeCore(join(directory, 'node_modules', 'vite'), undefined, coreVersion);
  mkdirSync(join(directory, 'dist'), { recursive: true });
  writeFileSync(packBin(directory), '');
}

function packBin(installation: string): string {
  return join(installation, 'dist', 'pack-bin.js');
}

function link(target: string, path: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  symlinkSync(target, path, 'junction');
}

describe('resolvePackBin', () => {
  let root: string;
  // The installation that runs `lined run` at the workspace root.
  let cli: string;
  // The installation that pnpm creates for a package with other peer versions.
  let instance: string;
  let pkg: string;

  const resolveFrom = (cwd: string) => resolvePackBin(cwd, join(cli, 'dist'));

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'lined-pack-resolver-')));
    cli = join(root, 'store', 'lined_typescript@6', 'lined');
    instance = join(root, 'store', 'lined_typescript@7', 'lined');
    writeInstallation(cli);
    writeInstallation(instance);
    const workspace = join(root, 'workspace');
    link(cli, join(workspace, 'node_modules', 'lined'));
    pkg = join(workspace, 'packages', 'model');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("starts the pack entry of the package's own installation", () => {
    link(instance, join(pkg, 'node_modules', 'lined'));

    expect(resolveFrom(pkg)).toBe(packBin(instance));
    expect(resolveFrom(join(pkg, 'src'))).toBe(packBin(instance));
  });

  it('keeps the running installation when the package resolves it', () => {
    // The package inherits the workspace root's installation through its symlink.
    expect(resolveFrom(pkg)).toBe(packBin(cli));
    link(cli, join(pkg, 'node_modules', 'lined'));
    expect(resolveFrom(pkg)).toBe(packBin(cli));
  });

  it('keeps the running installation when the other one has no pack entry', () => {
    link(instance, join(pkg, 'node_modules', 'lined'));
    rmSync(packBin(instance));

    expect(resolveFrom(pkg)).toBe(packBin(cli));
  });

  it('keeps the running installation when the project resolves no lined', () => {
    // pnpm injects NODE_PATH, which can supply an unrelated lined.
    // Resolve in a process without global search paths.
    const binPath = execFileSync(
      process.execPath,
      [
        '--no-global-search-paths',
        '--input-type=module',
        '--eval',
        `import { resolvePackBin } from ${JSON.stringify(new URL('../resolve-pack.ts', import.meta.url).href)};
         process.stdout.write(resolvePackBin(${JSON.stringify(join(root, 'standalone'))}, ${JSON.stringify(join(cli, 'dist'))}));`,
      ],
      { encoding: 'utf8' },
    );
    expect(binPath).toBe(packBin(cli));
  });

  it('validates the project core against the selected installation', async () => {
    writeInstallation(instance, '0.0.0-instance');
    link(instance, join(pkg, 'node_modules', 'lined'));
    writePackageJson(pkg, {
      devDependencies: { vite: 'npm:@lined/core@0.0.0-instance' },
    });
    writeCore(join(pkg, 'node_modules', 'vite'), undefined, '0.0.0-instance');

    await expect(pack(null, { cwd: pkg, args: [] })).resolves.toMatchObject({
      binPath: packBin(instance),
    });
    // The running installation's core does not match the package's alias.
    expect(() => resolveCore('/pack', pkg, packBin(cli))).toThrow(
      'found @lined/core@0.0.0-instance',
    );
  });
});
