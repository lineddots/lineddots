import { createRequire } from 'node:module';
import path from 'node:path';

import { isObjectValue } from '../packages/cli/src/utils/json-value.ts';
import { readJsonObject } from '../scripts/json.ts';
import { linedTgzVersion } from './paths.ts';

const require = createRequire(`${process.cwd()}/`);

// patch-project.ts serves the packed tgz through the local registry, so a
// correctly installed local build always reports the tgz version (0.0.0 on
// CI, where the pack step pins it precisely so a local build is never
// mistaken for a published registry version).
const expectedVersion = linedTgzVersion();

try {
  const pkgPath = require.resolve('lined/package.json');
  const pkg = readJsonObject(pkgPath);
  if (pkg.version !== expectedVersion) {
    console.error(
      `x lined: expected version ${expectedVersion}, got ${JSON.stringify(pkg.version)}`,
    );
    process.exit(1);
  }

  const projectPkg = readJsonObject(path.join(process.cwd(), 'package.json'));
  const prod = projectPkg.dependencies;
  const dev = projectPkg.devDependencies;
  const linedSpec =
    (isObjectValue(prod) ? prod['lined'] : undefined) ??
    (isObjectValue(dev) ? dev['lined'] : undefined);

  // The migration must pin the local version as a plain registry spec
  // (resolved through the local registry), exactly like a real migration,
  // not a file:/link: escape hatch. pnpm workspace projects reference the
  // pinned version through the catalog instead of an inline version; the
  // installed `pkg.version` assertion above already proves which version the
  // catalog resolved to.
  if (
    linedSpec !== expectedVersion &&
    !(typeof linedSpec === 'string' && linedSpec.startsWith('catalog:'))
  ) {
    console.error(
      `x lined: expected exact registry spec ${expectedVersion} (or a catalog reference), got ${typeof linedSpec === 'string' ? linedSpec : '<missing>'}`,
    );
    console.error(`  resolved to ${pkgPath}`);
    process.exit(1);
  }

  const linedRequire = createRequire(pkgPath);
  const oxlintPkgPath = linedRequire.resolve('oxlint/package.json');
  const oxlintPkg = readJsonObject(oxlintPkgPath);
  const expectedOxlint =
    isObjectValue(pkg.dependencies) &&
    typeof pkg.dependencies.oxlint === 'string' &&
    pkg.dependencies.oxlint.replace(/^[=^~]/, '');
  if (!expectedOxlint) {
    console.error('x lined: package.json missing oxlint dependency');
    process.exit(1);
  }
  if (oxlintPkg.version !== expectedOxlint) {
    console.error(`x oxlint: expected ${expectedOxlint}, got ${JSON.stringify(oxlintPkg.version)}`);
    console.error(`  resolved to ${oxlintPkgPath}`);
    process.exit(1);
  }

  console.log(`ok lined@${pkg.version} (${linedSpec})`);
  console.log(`ok oxlint@${oxlintPkg.version} from lined dependency tree`);
} catch (error) {
  console.error('x lined: not installed or incomplete');
  if (error instanceof Error) {
    console.error(error.message);
  }
  process.exit(1);
}
