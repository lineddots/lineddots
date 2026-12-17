// Editor document helpers for community maps. Pure data: no engine, no DOM.
// The editor keeps boxes and spawns as stable, editable records; conversion to
// the shipped CommunityMapSource happens at validation/save/playtest time.
import {
  COMMUNITY_MAP_THEMES,
  decodeMapCode,
  parseCommunityMapSource,
  type CommunityMapBox,
  type CommunityMapResult,
  type CommunityMapSource,
  type CommunityMapTheme,
} from '../game/community-map';

export type Vec3Tuple = [number, number, number];

export type EditorBox = {
  id: string;
  min: Vec3Tuple;
  max: Vec3Tuple;
  tag: string;
};

export type EditorSpawn = {
  id: string;
  x: number;
  y: number;
  z: number;
};

export type EditorDoc = {
  name: string;
  theme: CommunityMapTheme;
  accent: string;
  boxes: EditorBox[];
  spawns: EditorSpawn[];
};

export const THEME_LABELS: Record<CommunityMapTheme, string> = {
  causeway: 'Causeway',
  reactor: 'Reactor',
  lounge: 'Lounge',
  nuketown: 'Nuketown',
  foundry: 'Foundry',
  harbor: 'Harbor',
  containeryard: 'Container Yard',
  derrick: 'Derrick',
  bastion: 'Bastion',
  kiln: 'Kiln',
  training: 'Training Range',
  zenith: 'Zenith',
};

export const BOX_TAGS = [
  'floor', 'cap', 'perimeter', 'wall', 'cover', 'platform', 'tower', 'stair',
] as const;

let idSeq = 0;
export function newId(prefix: string): string {
  idSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${idSeq.toString(36)}`;
}

export function boxCenter(b: EditorBox): Vec3Tuple {
  return [
    (b.min[0] + b.max[0]) / 2,
    (b.min[1] + b.max[1]) / 2,
    (b.min[2] + b.max[2]) / 2,
  ];
}

export function boxSize(b: EditorBox): Vec3Tuple {
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
}

export function moveBoxAxis(b: EditorBox, axis: 0 | 1 | 2, value: number): EditorBox {
  const center = boxCenter(b);
  const delta = value - center[axis];
  const min = [...b.min] as Vec3Tuple;
  const max = [...b.max] as Vec3Tuple;
  min[axis] += delta;
  max[axis] += delta;
  return { ...b, min, max };
}

export function resizeBoxAxis(b: EditorBox, axis: 0 | 1 | 2, value: number): EditorBox {
  const center = boxCenter(b);
  const half = Math.max(0.05, value) / 2;
  const min = [...b.min] as Vec3Tuple;
  const max = [...b.max] as Vec3Tuple;
  min[axis] = center[axis] - half;
  max[axis] = center[axis] + half;
  return { ...b, min, max };
}

export function dropBoxToFloor(b: EditorBox): EditorBox {
  const height = b.max[1] - b.min[1];
  return { ...b, min: [b.min[0], 0, b.min[2]], max: [b.max[0], height, b.max[2]] };
}

export function dropSpawnToSurface(spawn: EditorSpawn, boxes: EditorBox[]): EditorSpawn {
  let top = 0;
  for (const b of boxes) {
    if (spawn.x > b.min[0] && spawn.x < b.max[0] && spawn.z > b.min[2] && spawn.z < b.max[2]) {
      if (b.max[1] <= spawn.y + 4 && b.max[1] > top) top = b.max[1];
    }
  }
  return { ...spawn, y: top + 0.05 };
}

function defaultTag(index: number): string {
  if (index === 0) return 'floor';
  if (index === 1) return 'cap';
  return 'perimeter';
}

export function docFromSource(src: CommunityMapSource): EditorDoc {
  return {
    name: src.name,
    theme: src.theme ?? 'causeway',
    accent: `#${(src.accent ?? 0x5ce1ff).toString(16).padStart(6, '0')}`,
    boxes: src.boxes.map((b, i) => ({
      id: newId('box'),
      min: [b[0], b[1], b[2]],
      max: [b[3], b[4], b[5]],
      tag: b[6] ?? defaultTag(i),
    })),
    spawns: src.spawns.map(([x, y, z]) => ({ id: newId('spawn'), x, y, z })),
  };
}

export function sourceFromDoc(doc: EditorDoc): CommunityMapSource {
  const accent = /^#[0-9a-f]{6}$/i.test(doc.accent) ? parseInt(doc.accent.slice(1), 16) : undefined;
  return {
    v: 1,
    name: doc.name.trim() || 'Untitled Arena',
    theme: doc.theme,
    ...(accent === undefined ? {} : { accent }),
    boxes: doc.boxes.map((b) => {
      const row: CommunityMapBox = [b.min[0], b.min[1], b.min[2], b.max[0], b.max[1], b.max[2]];
      if (b.tag) row.push(b.tag);
      return row;
    }),
    spawns: doc.spawns.map((s) => [s.x, s.y, s.z]),
  };
}

export function validateDoc(doc: EditorDoc): CommunityMapResult {
  return parseCommunityMapSource(sourceFromDoc(doc));
}

function sourceFromResult(result: Extract<CommunityMapResult, { ok: true }>): CommunityMapSource {
  return {
    v: 1,
    name: result.name,
    theme: result.theme,
    ...(result.map.accent === undefined ? {} : { accent: result.map.accent }),
    boxes: result.map.boxes.map((b) => {
      const row: CommunityMapBox = [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z];
      if (b.tag) row.push(b.tag);
      return row;
    }),
    spawns: result.map.spawns.map((s) => [s.x, s.y, s.z]),
  };
}

// Parse either the JSON or a `lined-map-…` share code. Returns the normalized
// editor document (the validator's clamped/ordered boxes and spawns).
export function parseEditorMap(text: string):
  | { ok: true; doc: EditorDoc }
  | { ok: false; error: string } {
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
  const result = parseCommunityMapSource(raw);
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, doc: docFromSource(sourceFromResult(result)) };
}

const STARTER_SOURCE: CommunityMapSource = {
  v: 1,
  name: 'Untitled Arena',
  theme: 'causeway',
  accent: 0x5ce1ff,
  boxes: [
    [-24, -1, -24, 24, 0, 24, 'floor'],
    [-24, 14, -24, 24, 15, 24, 'cap'],
    [-24, 0, -24, -23, 14, 24, 'perimeter'],
    [23, 0, -24, 24, 14, 24, 'perimeter'],
    [-24, 0, -24, 24, 14, -23, 'perimeter'],
    [-24, 0, 23, 24, 14, 24, 'perimeter'],
    [-3, 0, -3, 3, 2.5, 3, 'cover'],
    [-14, 0, 6, -9, 1.6, 11, 'cover'],
    [7, 0, -12, 12, 1.6, -7, 'cover'],
  ],
  spawns: [
    [-18, 0.05, -18],
    [18, 0.05, -18],
    [-18, 0.05, 18],
    [18, 0.05, 18],
  ],
};

export function starterDoc(): EditorDoc {
  return docFromSource(STARTER_SOURCE);
}

export const THEME_IDS = COMMUNITY_MAP_THEMES;
