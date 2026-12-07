// Exports the game's arenas to C++ for the native client: collision geometry
// AND the look each map's theme file gives it (surface materials, sky, fog,
// sun/hemisphere/fill rig, every light and fixture, floor inlays, skyline).
//
// The TypeScript maps and world themes are the single source of truth (the
// browser client and the game server both read them), so the native app must
// not keep a second copy by hand. This writes native/src/gen/arena_data.cpp:
//
//   lined exec tsx native/tools/export-arena.ts
//
// Run it whenever a map under src/game/maps/ or a look under
// src/game/world/looks/ changes. The committed .cpp is what the Windows build
// compiles, so the build itself needs no Node.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAPS } from '../../src/game/arena-map-data';
import { themeForMapId } from '../../src/game/world/themes';
import type { WorldTheme } from '../../src/game/world/theme-kit';
import type { SurfaceKind, SurfaceTextures } from '../../src/game/textures';
import type { AABB } from '../../src/game/types';
import type { MapBox } from '../../src/game/maps/kit';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'src', 'gen');
mkdirSync(outDir, { recursive: true });

const SLOTS: SurfaceKind[] = ['floor', 'wall', 'ceiling', 'platform', 'cover', 'tower'];

const f = (n: number): string => {
  // Fixed precision keeps the generated file readable; 4 decimals is 0.1 mm.
  const v = Math.round(n * 10_000) / 10_000;
  return Number.isInteger(v) ? `${v}.0f` : `${v}f`;
};

// ── colour ────────────────────────────────────────────────────────────────
// The game authors sRGB hex; the renderer lights in linear space (like the web
// client, whose materials work in linear) and tone maps once at the end.
const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

const linear = (hex: number, k = 1): [number, number, number] => {
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  return [srgbToLinear(r) * k, srgbToLinear(g) * k, srgbToLinear(b) * k];
};

const rgb = (c: [number, number, number]): string => `${f(c[0])}, ${f(c[1])}, ${f(c[2])}`;

// ── surface recipes: sample the real baked albedo ─────────────────────────
// Each theme's recipes build deterministic 256² DataTextures with no DOM, so
// the exporter can run them here and read the true albedo instead of guessing.
type SlotSampled = { base: [number, number, number]; seam: [number, number, number]; line: [number, number, number]; tile: number; roughness: number };

const slotCache = new Map<string, SlotSampled>();

function sampleSlot(theme: WorldTheme, slot: SurfaceKind): SlotSampled {
  const key = `${theme.id}:${slot}`;
  const hit = slotCache.get(key);
  if (hit) return hit;

  let tex: SurfaceTextures | null = null;
  try {
    tex = theme.textures[slot]();
  } catch {
    tex = null;
  }

  // Fallback: the theme's own palette is unavailable, so use a neutral metal.
  let out: SlotSampled = {
    base: [0.16, 0.17, 0.2],
    seam: [0.06, 0.06, 0.08],
    line: [0.32, 0.33, 0.36],
    tile: 4,
    roughness: 0.55,
  };

  if (tex) {
    const img = tex.map.image as { data?: Uint8Array; width: number; height: number };
    const data = img.data;
    if (data && data.length >= 4) {
      const n = data.length / 4;
      // Luminance histogram, so the seams (low band) and bevels (high band)
      // come out of the texture's own range instead of a hard-coded guess.
      const buckets = 64;
      const total = new Float64Array(buckets);
      const sums = new Float64Array(buckets * 3);
      const lum = new Float32Array(n);
      let minL = Infinity;
      let maxL = -Infinity;
      for (let i = 0; i < n; i++) {
        const l = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
        lum[i] = l;
        if (l < minL) minL = l;
        if (l > maxL) maxL = l;
      }
      const span = Math.max(1e-4, maxL - minL);
      for (let i = 0; i < n; i++) {
        const bi = Math.min(buckets - 1, Math.floor(((lum[i] - minL) / span) * buckets));
        total[bi]++;
        sums[bi * 3] += data[i * 4];
        sums[bi * 3 + 1] += data[i * 4 + 1];
        sums[bi * 3 + 2] += data[i * 4 + 2];
      }
      // Mean colour of the texels between two cumulative fractions.
      const band = (lo: number, hi: number): [number, number, number] => {
        let acc = 0;
        let picked = 0;
        const c = [0, 0, 0];
        for (let bi = 0; bi < buckets; bi++) {
          const from = acc / n;
          acc += total[bi];
          const to = acc / n;
          if (to < lo || from > hi) continue;
          c[0] += sums[bi * 3];
          c[1] += sums[bi * 3 + 1];
          c[2] += sums[bi * 3 + 2];
          picked += total[bi];
        }
        if (picked <= 0) return [0.5, 0.5, 0.5];
        return [c[0] / picked / 255, c[1] / picked / 255, c[2] / picked / 255];
      };
      const mean = band(0, 1);
      const seam = band(0, 0.16);

      // ORM: G is roughness.
      const orm = (tex.orm.image as { data?: Uint8Array }).data;
      let rough = 0.55;
      if (orm) {
        let sum = 0;
        for (let i = 1; i < orm.length; i += 4) sum += orm[i];
        rough = sum / (orm.length / 4) / 255;
      }

      // The percentile bands are dominated by plate texture, so the groove and
      // bevel colours are re-based on the mean to keep the pattern readable on
      // large surfaces (a 96 m deck at 40 m shows seams as thin lines).
      const baseLin: [number, number, number] = [
        srgbToLinear(mean[0]),
        srgbToLinear(mean[1]),
        srgbToLinear(mean[2]),
      ];
      const seamSampled: [number, number, number] = [
        srgbToLinear(seam[0]),
        srgbToLinear(seam[1]),
        srgbToLinear(seam[2]),
      ];
      out = {
        base: baseLin,
        seam: [
          baseLin[0] * 0.42 + seamSampled[0] * 0.18,
          baseLin[1] * 0.42 + seamSampled[1] * 0.18,
          baseLin[2] * 0.42 + seamSampled[2] * 0.18,
        ],
        line: [Math.min(1, baseLin[0] * 1.45), Math.min(1, baseLin[1] * 1.45), Math.min(1, baseLin[2] * 1.45)],
        tile: tex.tile,
        roughness: rough,
      };
    }
  }

  slotCache.set(key, out);
  return out;
}

// ── geometry helpers mirrored from src/game/map.ts ────────────────────────
type V3 = readonly [number, number, number];

const surfaceKindFor = (index: number, b: AABB): SurfaceKind => {
  const sx = b.max.x - b.min.x;
  const sy = b.max.y - b.min.y;
  const sz = b.max.z - b.min.z;
  if (index === 0) return 'floor';
  if (index === 1) return 'ceiling';
  if (sy < 1.3) return 'cover';
  if (sy >= 4 && sx <= 5 && sz <= 5) return 'tower';
  if (sy < 3) return 'platform';
  return 'wall';
};

const isPerimeter = (i: number, b: AABB, bounds: AABB): boolean => {
  if (i < 2 || b.max.y - b.min.y < 4) return false;
  const e = 1e-3;
  return (
    b.min.x <= bounds.min.x + e ||
    b.max.x >= bounds.max.x - e ||
    b.min.z <= bounds.min.z + e ||
    b.max.z >= bounds.max.z - e
  );
};

const FACE_NORMAL: Record<string, V3> = {
  '+x': [1, 0, 0],
  '-x': [-1, 0, 0],
  '+y': [0, 1, 0],
  '-y': [0, -1, 0],
  '+z': [0, 0, 1],
  '-z': [0, 0, -1],
};

type LightDef = {
  at: V3;
  face: string;
  size?: [number, number];
  color: number;
  intensity: number;
  range: number;
  out?: number;
  level?: number;
  spot?: { dir: V3; angle: number };
  kind?: string;
};

type Inlay = { min: V3; max: V3; color: number; glow?: number };
type SkyProp = { min: V3; max: V3; color?: number; beacon?: number };

// ── interned tag names ────────────────────────────────────────────────────
const tags: string[] = [''];
const tagIndex = new Map<string, number>();
for (const { map } of MAPS) {
  for (const box of map.boxes) {
    const t = box.tag ?? '';
    if (!tagIndex.has(t)) {
      tagIndex.set(t, tags.length);
      tags.push(t);
    }
  }
}

const lines: string[] = [];
const push = (s = ''): void => void lines.push(s);

push('// GENERATED by native/tools/export-arena.ts — do not edit by hand.');
push('// Source: src/game/maps/* + src/game/world/looks/* via src/game/arena-map-data.ts');
push('// and src/game/world/themes.ts. Colours are LINEAR floats.');
push('#include "arena_data.h"');
push();
push('namespace lined {');
push('namespace {');
push();
push(`const char* const kTagNames[] = {${tags.map((t) => `"${t.replace(/"/g, '\\"')}"`).join(', ')}};`);
push(`const int kTagCount = ${tags.length};`);
push();
push(`const char* const kSlotNames[] = {${SLOTS.map((s) => `"${s}"`).join(', ')}};`);
push();

const capitals = (id: string): string => `${id.charAt(0).toUpperCase()}${id.slice(1)}`;
const arenaEntries: string[] = [];

for (const { id, label, map } of MAPS) {
  const theme = themeForMapId(id);
  const C = capitals(id);
  const boxes = map.boxes as MapBox[];

  // ── boxes ──
  push(`// ── ${label} (${theme.id}) — ${boxes.length} boxes, ${theme.lights.length} lights ──`);
  push(`const Box k${C}Boxes[] = {`);
  for (const b of boxes) {
    push(`  {${f(b.min.x)}, ${f(b.min.y)}, ${f(b.min.z)}, ${f(b.max.x)}, ${f(b.max.y)}, ${f(b.max.z)}, ${tagIndex.get(b.tag ?? '') ?? 0}},`);
  }
  push('};');
  push();

  // ── per-box look: material slot, tint, drawn height ──
  const slotIdx: number[] = [];
  const tints: string[] = [];
  const tops: number[] = [];
  boxes.forEach((b, i) => {
    const kind = surfaceKindFor(i, b);
    const slot = theme.slotFor ? theme.slotFor(i, b, kind) : kind;
    slotIdx.push(Math.max(0, SLOTS.indexOf(slot)));
    const tint = theme.tintFor ? theme.tintFor(i, b, slot) : null;
    const t = tint === null || tint === undefined ? [1, 1, 1] : linear(tint);
    tints.push(rgb(t as [number, number, number]));
    const perim = theme.perimeterTop !== undefined && isPerimeter(i, b, map.bounds);
    tops.push(perim && b.max.y > theme.perimeterTop! ? Math.max(b.min.y + 0.5, theme.perimeterTop!) : b.max.y);
  });
  push(`const short k${C}Slot[] = {${slotIdx.join(', ')}};`);
  push(`const float k${C}Tint[] = {`);
  for (const t of tints) push(`  ${t},`);
  push('};');
  push(`const float k${C}DrawTop[] = {${tops.map(f).join(', ')}};`);
  push();

  // ── slot materials ──
  const slotLines: string[] = [];
  for (const slot of SLOTS) {
    const s = sampleSlot(theme, slot);
    const metal = theme.slots[slot]?.metalness ?? 0.2;
    slotLines.push(
      `    {${rgb(s.base)}, ${rgb(s.seam)}, ${rgb(s.line)}, ${f(s.tile)}, ${f(s.roughness)}, ${f(metal)}}, // ${slot}`,
    );
  }

  // ── sky ──
  const sky = theme.sky;
  const MODE_ID: Record<string, number> = { lab: 0, dusk: 1, space: 2, night: 3, interior: 4 };
  const top = linear(sky.top);
  const horizon = linear(sky.horizon);
  const mid = linear(sky.mid ?? sky.horizon);
  const ground = linear(sky.ground ?? sky.horizon);
  const sunColor = linear(sky.sunColor ?? 0xffffff);
  const glow = linear(sky.glow ?? sky.horizon);
  const neb = (sky.nebula ?? [0x6a36c4, 0x2a62c8, 0xd0508e]).map((c) => linear(c));
  // The struct stores one channel-major array per nebula channel.
  const nebR: [number, number, number] = [neb[0][0], neb[1][0], neb[2][0]];
  const nebG: [number, number, number] = [neb[0][1], neb[1][1], neb[2][1]];
  const nebB: [number, number, number] = [neb[0][2], neb[1][2], neb[2][2]];
  const skyLine =
    `    {${MODE_ID[sky.mode] ?? 0}, ${rgb(top)}, ${rgb(horizon)}, ${rgb(mid)}, ${rgb(ground)}, ` +
    `${rgb(sunColor)}, ${rgb(glow)}, {${rgb(nebR)}}, {${rgb(nebG)}}, {${rgb(nebB)}}, ` +
    `${f(sky.sunSize ?? 0.02)}, ${f(sky.sunGlow ?? 0.5)}, ${f(sky.band ?? 0.2)}, ${f(sky.stars ?? 0)}}`;

  // ── theme ──
  const trimHex = theme.trim ? (theme.trim.color ?? map.accent ?? 0xffffff) : 0xffffff;
  const trimCol = linear(trimHex, theme.trim ? theme.trim.intensity : 0);
  const ambient = linear(theme.bake.ambientUp, theme.bake.ambient);
  const bg = linear(theme.background);
  const fog = linear(theme.fog.color);
  const sunDir = theme.sun.dir;
  const sunCol = linear(theme.sun.color);
  const sunPower = theme.sun.intensity * theme.sun.mapScale;
  const hemi = linear(theme.hemi.sky);
  const hemiG = linear(theme.hemi.ground);
  const hemiPower = theme.hemi.intensity * theme.hemi.mapScale;
  const fillDir = theme.fill.dir;
  const fillCol = linear(theme.fill.color);
  const fillPower = theme.fill.intensity * theme.fill.mapScale;

  push(`const Theme k${C}Theme = {`);
  push(`  ${f(theme.exposure)},`);
  push(`  ${rgb(bg)},`);
  push(`  ${rgb(fog)}, ${f(theme.fog.near)}, ${f(theme.fog.far)},`);
  push(`  ${f(sunDir[0])}, ${f(sunDir[1])}, ${f(sunDir[2])}, ${rgb(sunCol)}, ${f(sunPower)},`);
  push(`  ${rgb(hemi)}, ${rgb(hemiG)}, ${f(hemiPower)},`);
  push(`  ${f(fillDir[0])}, ${f(fillDir[1])}, ${f(fillDir[2])}, ${rgb(fillCol)}, ${f(fillPower)},`);
  push(`  ${rgb(trimCol)}, ${f(theme.trim ? theme.trim.intensity : 0)},`);
  push(`  ${rgb(ambient)},`);
  push(`  ${theme.openSky ? 'true' : 'false'}, ${theme.perimeterTop !== undefined ? 'true' : 'false'}, ${f(theme.perimeterTop ?? 0)},`);
  push(`  ${skyLine},`);
  push(`  {`);
  for (const s of slotLines) push(s);
  push(`  },`);
  push('};');
  push();

  // ── lights + fixtures ──
  const lights = theme.lights as LightDef[];
  push(`const LightDef k${C}Lights[] = {`);
  for (const l of lights) {
    const n = FACE_NORMAL[l.face] ?? ([0, 1, 0] as V3);
    const level = l.level ?? 1;
    const col = linear(l.color, level);
    const spot = l.spot?.dir ?? ([0, -1, 0] as V3);
    const angle = l.spot ? l.spot.angle : 0;
    const strip = l.intensity === 0 || l.kind === 'strip' || l.kind === 'window' ? 1 : 0;
    push(
      `  {${f(l.at[0])}, ${f(l.at[1])}, ${f(l.at[2])}, ${f(n[0])}, ${f(n[1])}, ${f(n[2])}, ` +
        `${f(l.size?.[0] ?? 1)}, ${f(l.size?.[1] ?? 1)}, ${rgb(col)}, ${f(l.intensity)}, ${f(l.range)}, ` +
        `${f(l.out ?? 0.5)}, ${f(spot[0])}, ${f(spot[1])}, ${f(spot[2])}, ${f(angle)}, ${strip}},`,
    );
  }
  push('};');
  push();

  // ── inlays ──
  const inlays = (theme.inlays ?? []) as Inlay[];
  if (inlays.length) {
    push(`const Inlay k${C}Inlays[] = {`);
    for (const i of inlays) {
      const c = linear(i.color, 1);
      push(
        `  {${f(i.min[0])}, ${f(i.min[1])}, ${f(i.min[2])}, ${f(i.max[0])}, ${f(i.max[1])}, ${f(i.max[2])}, ` +
          `${rgb(c)}, ${f(i.glow ?? 0)}},`,
      );
    }
    push('};');
    push();
  }

  // ── skyline props ──
  const props = (theme.skyline ?? []) as SkyProp[];
  if (props.length) {
    push(`const Prop k${C}Props[] = {`);
    for (const p of props) {
      const c = linear(p.color ?? 0x30303c);
      const b = p.beacon !== undefined ? linear(p.beacon) : ([0, 0, 0] as [number, number, number]);
      push(
        `  {${f(p.min[0])}, ${f(p.min[1])}, ${f(p.min[2])}, ${f(p.max[0])}, ${f(p.max[1])}, ${f(p.max[2])}, ` +
          `${rgb(c)}, ${rgb(b)}},`,
      );
    }
    push('};');
    push();
  }

  // ── spawns ──
  const spawns = map.spawns.length ? map.spawns : [map.spawn];
  push(`const float k${C}Spawns[] = {`);
  for (const s of spawns) push(`  ${f(s.x)}, ${f(s.y)}, ${f(s.z)},`);
  push('};');
  push();

  const bd = map.bounds;
  arenaEntries.push(
    [
      `  {"${id}", "${label.replace(/"/g, '\\"')}",`,
      `   ${f(bd.min.x)}, ${f(bd.min.y)}, ${f(bd.min.z)}, ${f(bd.max.x)}, ${f(bd.max.y)}, ${f(bd.max.z)},`,
      `   ${f(map.spawn.x)}, ${f(map.spawn.y)}, ${f(map.spawn.z)},`,
      `   ${f(bd.min.y - 6)}, ${map.openTop ? 'true' : 'false'},`,
      `   k${C}Boxes, ${boxes.length}, k${C}Spawns, ${spawns.length},`,
      `   &k${C}Theme, k${C}Slot, k${C}Tint, k${C}DrawTop,`,
      `   k${C}Lights, ${lights.length},`,
      inlays.length ? `   k${C}Inlays, ${inlays.length},` : '   nullptr, 0,',
      props.length ? `   k${C}Props, ${props.length}},` : '   nullptr, 0},',
    ].join('\n'),
  );
}

push('} // namespace');
push();
push('const Arena kArenas[] = {');
for (const entry of arenaEntries) push(entry);
push('};');
push();
push(`const int kArenaCount = ${MAPS.length};`);
push();
push('const char* arenaTagName(int tag) {');
push('  return tag >= 0 && tag < kTagCount ? kTagNames[tag] : "";');
push('}');
push();
push('const char* surfaceSlotName(int slot) {');
push(`  return slot >= 0 && slot < ${SLOTS.length} ? kSlotNames[slot] : "";`);
push('}');
push();
push('} // namespace lined');

const out = join(outDir, 'arena_data.cpp');
writeFileSync(out, `${lines.join('\n')}\n`);
const totalLights = MAPS.reduce((n, m) => n + themeForMapId(m.id).lights.length, 0);
console.log(
  `wrote ${out} (${MAPS.length} arenas, ${MAPS.reduce((n, m) => n + m.map.boxes.length, 0)} boxes, ${totalLights} lights)`,
);
