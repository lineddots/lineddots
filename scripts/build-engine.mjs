// Builds engine from the installed three.js + @types/three.
//
// Run after upgrading three: `lined run engine:build`.
// Copies:
//   - build/three.module.js        → build/engine.module.js  (rebranded)
//   - the addons src/ imports      → addons/**  (transitive closure only)
//   - DefinitelyTyped declarations → types/**   (core tree + addon closure)
// and rewrites the `three` specifier to `@lined/engine` throughout.
//
// The upstream MIT licence and copyright are preserved verbatim: the tree is rebranded, not re-licensed. See engine/LICENSE.
import fs from 'node:fs';
import path from 'node:path';

const THREE = 'node_modules/three';
const TYPES = 'node_modules/@types/three';
const OUT = 'engine';
if (!fs.existsSync(`${THREE}/package.json`)) {
  console.error(
    'engine:build copies from an installed three, which is not a project dependency.\n' +
      'Install it for this run only:\n' +
      '  lined install three@0.184.0 @types/three@0.184.1 --no-save',
  );
  process.exit(1);
}
const VERSION = JSON.parse(fs.readFileSync(`${THREE}/package.json`, 'utf8')).version;

// Entry points the client imports. Keep in sync with `@lined/engine/addons/…`.
const ADDON_ENTRIES = [
  'controls/OrbitControls.js',
  'environments/RoomEnvironment.js',
  'geometries/ConvexGeometry.js',
  'geometries/RoundedBoxGeometry.js',
  'math/ConvexHull.js',
  'modifiers/TessellateModifier.js',
  'objects/Reflector.js',
  'postprocessing/EffectComposer.js',
  'postprocessing/MaskPass.js',
  'postprocessing/OutputPass.js',
  'postprocessing/Pass.js',
  'postprocessing/RenderPass.js',
  'postprocessing/SMAAPass.js',
  'postprocessing/ShaderPass.js',
  'postprocessing/UnrealBloomPass.js',
  'shaders/CopyShader.js',
  'shaders/LuminosityHighPassShader.js',
  'shaders/OutputShader.js',
  'shaders/SMAAShader.js',
  'shaders/VignetteShader.js',
  'utils/BufferGeometryUtils.js',
];

const mkdirp = (p) => fs.mkdirSync(p, { recursive: true });

function importsOf(src) {
  const out = new Set();
  // Anchored to the start of a line so `import … from '…'` snippets inside
  // JSDoc examples and string literals in the addons are not mistaken for
  // real dependencies.
  const stmt = /^[ \t]*(?:import|export)\b[^;]*?\bfrom\s*['"]([^'"]+)['"]/gm;
  const bare = /^[ \t]*import\s*['"]([^'"]+)['"]/gm;
  for (const re of [stmt, bare]) for (let m; (m = re.exec(src)); ) out.add(m[1]);
  return out;
}

// Rebrand: module specifier, `'THREE.Foo:'` message prefixes, and prose
// mentions of the upstream name. License headers and upstream URLs are left
// untouched — attribution is not branding.
function rebrand(src) {
  return src
    .replace(/\bfrom\s+(['"])three\1/g, "from '@lined/engine'")
    .replace(/(['"])THREE\./g, '$1ENG.')
    // `Three.js Authors` is the MIT copyright line: never rewrite it.
    .replace(/(?<![/\w.-])(three|Three)\.js\b(?!\s+Authors)/g, '@lined/engine')
    // Build-to-build imports (three.module.js → ./three.core.js).
    .replace(/(['"])\.\/three\.([\w.-]+)\.js\1/g, '$1./engine.$2.js$1');
}

function closure(entries, dirFor, { allowExternal }) {
  const seen = new Set();
  const external = new Set();
  const walk = (rel) => {
    // Declarations import `./Foo.js`; the declaration lives at `./Foo.d.ts`.
    let file = path.join(dirFor(rel), rel);
    if (!fs.existsSync(file)) {
      const alt = rel.replace(/\.js$/, '.d.ts');
      if (fs.existsSync(path.join(dirFor(alt), alt))) {
        rel = alt;
        file = path.join(dirFor(rel), rel);
      }
    }
    if (seen.has(rel)) return;
    seen.add(rel);
    if (!fs.existsSync(file)) throw new Error(`missing ${file}`);
    for (const spec of importsOf(fs.readFileSync(file, 'utf8'))) {
      if (spec === 'three') continue;
      if (spec.startsWith('.')) {
        walk(path.normalize(path.join(path.dirname(rel), spec)));
      } else if (!allowExternal.has(spec)) {
        external.add(spec);
      }
    }
  };
  entries.forEach(walk);
  return { files: [...seen].sort(), external };
}

const addons = closure(ADDON_ENTRIES, (rel) => `${THREE}/examples/jsm`, {
  allowExternal: new Set(),
});
if (addons.external.size) throw new Error(`addon imports: ${[...addons.external]}`);

const typeAddons = closure(
  ADDON_ENTRIES.map((rel) => rel.replace(/\.js$/, '.d.ts')),
  (rel) => `${TYPES}/examples/jsm`,
  { allowExternal: new Set() },
);
if (typeAddons.external.size) throw new Error(`type imports: ${[...typeAddons.external]}`);

fs.rmSync(OUT, { recursive: true, force: true });

const byteCount = (files, root) =>
  files.reduce((n, rel) => n + fs.statSync(path.join(root, rel)).size, 0);

// ── runtime ────────────────────────────────────────────────────────────────
// The ES build is two files: three.module.js re-exports three.core.js. Copy
// the closure and rename both (engine.module.js / engine.core.js).
const buildFiles = [];
(function walkBuild(rel) {
  if (buildFiles.includes(rel)) return;
  buildFiles.push(rel);
  for (const spec of importsOf(fs.readFileSync(`${THREE}/build/${rel}`, 'utf8'))) {
    if (spec.startsWith('./')) walkBuild(path.normalize(path.join(path.dirname(rel), spec)));
    else throw new Error(`${rel} imports ${spec}`);
  }
})('three.module.js');
for (const rel of buildFiles) {
  const src = fs.readFileSync(`${THREE}/build/${rel}`, 'utf8');
  if (src.includes('sourceMappingURL')) throw new Error(`${rel} references a source map`);
  if (!src.includes('Copyright 2010-2026 Three.js Authors')) {
    throw new Error(`${rel} is missing the MIT copyright header`);
  }
  const dest = `${OUT}/build/${rel.replace(/^three\./, 'engine.')}`;
  mkdirp(path.dirname(dest));
  fs.writeFileSync(dest, rebrand(src));
}

for (const rel of addons.files) {
  const dest = `${OUT}/addons/${rel}`;
  mkdirp(path.dirname(dest));
  fs.writeFileSync(dest, rebrand(fs.readFileSync(`${THREE}/examples/jsm/${rel}`, 'utf8')));
}

// ── types ──────────────────────────────────────────────────────────────────
mkdirp(`${OUT}/types`);
fs.writeFileSync(`${OUT}/types/index.d.ts`, rebrand(fs.readFileSync(`${TYPES}/index.d.ts`, 'utf8')));

const coreTypes = [];
(function walkDir(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) walkDir(abs);
    else coreTypes.push(path.relative(`${TYPES}/src`, abs));
  }
})(`${TYPES}/src`);
for (const rel of coreTypes) {
  const dest = `${OUT}/types/src/${rel}`;
  mkdirp(path.dirname(dest));
  fs.writeFileSync(dest, rebrand(fs.readFileSync(`${TYPES}/src/${rel}`, 'utf8')));
}

for (const rel of typeAddons.files) {
  const dest = `${OUT}/types/examples/jsm/${rel}`;
  mkdirp(path.dirname(dest));
  fs.writeFileSync(dest, rebrand(fs.readFileSync(`${TYPES}/examples/jsm/${rel}`, 'utf8')));
}

// ── package metadata + attribution ─────────────────────────────────────────
fs.copyFileSync(`${THREE}/LICENSE`, `${OUT}/LICENSE`);
fs.writeFileSync(
  `${OUT}/package.json`,
  JSON.stringify(
    {
      name: '@lined/engine',
      version: `${VERSION}-lined.1`,
      description: `Lined's renderer core. Derived from three.js ${VERSION} (MIT); declarations from @types/three.`,
      type: 'module',
      license: 'MIT',
      module: './build/engine.module.js',
      types: './types/index.d.ts',
      exports: {
        '.': { types: './types/index.d.ts', default: './build/engine.module.js' },
        './addons/*': './addons/*',
      },
    },
    null,
    2,
  ) + '\n',
);
fs.writeFileSync(
  `${OUT}/README.md`,
  `# @lined/engine

Lined's renderer core, derived from [three.js](https://threejs.org) ${VERSION}.

This directory is generated by \`lined run engine:build\` — do not edit
it by hand; edit the script and re-run it, or the change is lost on the next
upgrade.

The script copies from an installed three, which is deliberately not a project
dependency; install it just for the run:
\`lined install three@0.184.0 @types/three@0.184.1 --no-save\`.

\`\`\`ts
import * as ENG from '@lined/engine';
import { EffectComposer } from '@lined/engine/addons/postprocessing/EffectComposer.js';
\`\`\`

- \`build/engine.module.js\` — the upstream ES module build, rebranded;
  it re-exports \`build/engine.core.js\` (the same split as upstream).
- \`addons/\` — only the addons the client imports and their transitive imports.
  To add one, add it to \`ADDON_ENTRIES\` in the script and re-run.
- \`types/\` — DefinitelyTyped declarations for the exact same surface.

## Licence

The code is MIT-licensed, © the three.js authors; see [LICENSE](LICENSE). It is the upstream source apart from the namespace and name rewrites the script applies.
The @license header inside \`build/engine.module.js\` is deliberately untouched.
`,
);

const total = (dir) => {
  let n = 0;
  (function walk(d) {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, ent.name);
      if (ent.isDirectory()) walk(abs);
      else n += fs.statSync(abs).size;
    }
  })(dir);
  return n;
};

console.log(
  `engine ${VERSION}: ${addons.files.length} addons (${(byteCount(addons.files, `${THREE}/examples/jsm`) / 1024).toFixed(0)} KB), ` +
    `${coreTypes.length} core type files, ${typeAddons.files.length} addon type files, ` +
    `${(total(OUT) / 1024 / 1024).toFixed(1)} MB total`,
);
