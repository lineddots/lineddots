// Community map format — engine-free, shared client + server.
//
// A tiny, strict, versioned JSON contract for player-authored arenas:
//
//   {
//     "v": 1,
//     "name": "Spiral",
//     "theme": "foundry",              // optional look (default causeway)
//     "accent": 654321,                // optional trim colour (0xRRGGBB)
//     "boxes": [[x0,y0,z0,x1,y1,z1,"tag"], ...],
//     "spawns": [[x,y,z], ...]
//   }
//
// Boxes are axis-aligned (the whole game is built on AABBs); `tag` is optional
// and only drives the look. The first box is not required to be the floor — the
// validator checks that every spawn actually stands on some box and is not
// inside geometry. Everything is bounded (size, count, coordinates) so a pasted
// map can never hang the renderer or memory-bomb a client. Sharing is the JSON
// itself or its base64url share code (`encodeMapCode`).
//
// Online play is deliberately not wired to this yet (the roadmap defers a map
// editor / workshop to when population supports it); the format is playable in
// Solo vs Bots today and is the storage contract any future uploader would use.

import type { ArenaMap, MapBox } from './arena-map-data';

export const COMMUNITY_MAP_VERSION = 1;
// sessionStorage bridge from the map editor's Playtest button to LinedClient.
// The editor and `/play` are separate routes, so the source is handed over
// before the SPA reload and registered as a session map on the play side.
export const COMMUNITY_MAP_PLAYTEST_KEY = 'lined-community-playtest-v1';
export const COMMUNITY_MAP_MAX_BOXES = 600;
export const COMMUNITY_MAP_MAX_SPAWNS = 32;
export const COMMUNITY_MAP_MIN_SPAWNS = 2;
export const COMMUNITY_MAP_MAX_EXTENT = 320; // metres per axis
export const COMMUNITY_MAP_MAX_HEIGHT = 120;

// Looks a community map may borrow (each is a shipped world theme).
export const COMMUNITY_MAP_THEMES = [
  'causeway', 'reactor', 'lounge', 'nuketown', 'foundry', 'harbor',
  'containeryard', 'derrick', 'bastion', 'kiln', 'training', 'zenith',
] as const;
export type CommunityMapTheme = (typeof COMMUNITY_MAP_THEMES)[number];

export type CommunityMapBox = [number, number, number, number, number, number, string?];
export type CommunityMapSpawn = [number, number, number];
export type CommunityMapSource = {
  v: 1;
  name: string;
  theme?: CommunityMapTheme;
  accent?: number;
  boxes: CommunityMapBox[];
  spawns: CommunityMapSpawn[];
};

export type CommunityMapResult =
  | { ok: true; map: ArenaMap; theme: CommunityMapTheme; name: string }
  | { ok: false; error: string };

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

function boxOverlapsPoint(b: MapBox, x: number, y: number, z: number): boolean {
  return x > b.min.x && x < b.max.x && y > b.min.y && y < b.max.y && z > b.min.z && z < b.max.z;
}

// Validate a parsed/JSON value into an ArenaMap. Never throws; returns a clear
// error string on anything suspicious.
export function parseCommunityMapSource(raw: unknown): CommunityMapResult {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Not a map object.' };
  const src = raw as Partial<CommunityMapSource>;
  if (src.v !== COMMUNITY_MAP_VERSION) {
    return { ok: false, error: `Unsupported map version (expected v${COMMUNITY_MAP_VERSION}).` };
  }
  const name = typeof src.name === 'string' ? src.name.trim().slice(0, 40) : '';
  if (!name) return { ok: false, error: 'Give the map a name.' };
  if (!Array.isArray(src.boxes) || src.boxes.length < 3) {
    return { ok: false, error: 'A map needs at least a floor, a ceiling and a wall (3 boxes).' };
  }
  if (src.boxes.length > COMMUNITY_MAP_MAX_BOXES) {
    return { ok: false, error: `Too many boxes (max ${COMMUNITY_MAP_MAX_BOXES}).` };
  }
  if (!Array.isArray(src.spawns) || src.spawns.length < COMMUNITY_MAP_MIN_SPAWNS) {
    return { ok: false, error: `A map needs at least ${COMMUNITY_MAP_MIN_SPAWNS} spawns.` };
  }
  if (src.spawns.length > COMMUNITY_MAP_MAX_SPAWNS) {
    return { ok: false, error: `Too many spawns (max ${COMMUNITY_MAP_MAX_SPAWNS}).` };
  }
  const theme: CommunityMapTheme = COMMUNITY_MAP_THEMES.includes(src.theme as CommunityMapTheme)
    ? (src.theme as CommunityMapTheme)
    : 'causeway';
  const accent = isNum(src.accent) ? Math.max(0, Math.min(0xffffff, Math.floor(src.accent))) : undefined;

  const boxes: MapBox[] = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < src.boxes.length; i++) {
    const b = src.boxes[i];
    if (!Array.isArray(b) || b.length < 6 || !b.slice(0, 6).every(isNum)) {
      return { ok: false, error: `Box ${i + 1} needs six numbers.` };
    }
    const [x0, y0, z0, x1, y1, z1] = b as number[];
    if (Math.abs(x0) > COMMUNITY_MAP_MAX_EXTENT || Math.abs(x1) > COMMUNITY_MAP_MAX_EXTENT ||
        Math.abs(z0) > COMMUNITY_MAP_MAX_EXTENT || Math.abs(z1) > COMMUNITY_MAP_MAX_EXTENT) {
      return { ok: false, error: `Box ${i + 1} is outside ±${COMMUNITY_MAP_MAX_EXTENT} m.` };
    }
    if (y0 < -40 || y1 > COMMUNITY_MAP_MAX_HEIGHT) {
      return { ok: false, error: `Box ${i + 1} has an impossible height.` };
    }
    const min: [number, number, number] = [Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)];
    const max: [number, number, number] = [Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)];
    if (max[0] - min[0] < 0.02 || max[1] - min[1] < 0.02 || max[2] - min[2] < 0.02) {
      return { ok: false, error: `Box ${i + 1} is flat (each side needs at least 2 cm).` };
    }
    const tag = typeof b[6] === 'string' ? b[6].slice(0, 24) : undefined;
    const box: MapBox = { min: { x: min[0], y: min[1], z: min[2] }, max: { x: max[0], y: max[1], z: max[2] } };
    if (tag) box.tag = tag;
    boxes.push(box);
    minX = Math.min(minX, min[0]); minY = Math.min(minY, min[1]); minZ = Math.min(minZ, min[2]);
    maxX = Math.max(maxX, max[0]); maxY = Math.max(maxY, max[1]); maxZ = Math.max(maxZ, max[2]);
  }
  const width = maxX - minX;
  const depth = maxZ - minZ;
  if (width < 20 || depth < 20) return { ok: false, error: 'The map is too small (at least 20 × 20 m).' };
  if (width > COMMUNITY_MAP_MAX_EXTENT || depth > COMMUNITY_MAP_MAX_EXTENT) {
    return { ok: false, error: `The map is too large (max ${COMMUNITY_MAP_MAX_EXTENT} m per side).` };
  }
  if (maxY - minY < 4) return { ok: false, error: 'The map needs some headroom (at least 4 m tall).' };

  const spawns: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < src.spawns.length; i++) {
    const sp = src.spawns[i];
    if (!Array.isArray(sp) || sp.length !== 3 || !sp.every(isNum)) {
      return { ok: false, error: `Spawn ${i + 1} needs three numbers.` };
    }
    const [x, y, z] = sp as [number, number, number];
    if (x <= minX || x >= maxX || z <= minZ || z >= maxZ || y < minY || y > maxY) {
      return { ok: false, error: `Spawn ${i + 1} is outside the map.` };
    }
    // Must not be inside geometry (feet, waist, head).
    for (const b of boxes) {
      if (boxOverlapsPoint(b, x, y + 0.1, z) || boxOverlapsPoint(b, x, y + 0.9, z) || boxOverlapsPoint(b, x, y + 1.7, z)) {
        return { ok: false, error: `Spawn ${i + 1} is inside a box.` };
      }
    }
    // Must be standing on something within a short drop (y = surface top + 0.05).
    const supported = boxes.some((b) =>
      x > b.min.x && x < b.max.x && z > b.min.z && z < b.max.z && y >= b.max.y - 0.2 && y <= b.max.y + 1.6,
    );
    if (!supported) return { ok: false, error: `Spawn ${i + 1} is floating — place it on a box top.` };
    spawns.push({ x, y, z });
  }

  const map: ArenaMap = {
    name,
    boxes,
    spawn: spawns[0],
    spawns,
    bounds: { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } },
    accent,
  };
  return { ok: true, map, theme, name };
}

// Parse a JSON string (or its base64url share code) into a playable map.
export function parseCommunityMap(text: string): CommunityMapResult {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: 'Paste a map code or JSON first.' };
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    try {
      raw = JSON.parse(decodeMapCode(trimmed));
    } catch {
      return { ok: false, error: 'That is not valid map JSON or a map code.' };
    }
  }
  return parseCommunityMapSource(raw);
}

// base64url helpers (UTF-8 safe; btoa/atob exist in browsers and Node 16+).
function b64urlEncode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function b64urlDecode(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(pad);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// A compact share code for a source object (what "Copy code" hands to a friend).
export function encodeMapCode(src: CommunityMapSource): string {
  return `lined-map-${b64urlEncode(JSON.stringify(src))}`;
}
export function decodeMapCode(code: string): string {
  const body = code.startsWith('lined-map-') ? code.slice('lined-map-'.length) : code;
  return b64urlDecode(body);
}

// Serialize a validated source back to pretty JSON (for export / docs).
export function communityMapSourceJSON(src: CommunityMapSource): string {
  return JSON.stringify(src, null, 2);
}
