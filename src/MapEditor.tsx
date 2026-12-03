import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  COMMUNITY_MAP_MAX_BOXES,
  COMMUNITY_MAP_MAX_EXTENT,
  COMMUNITY_MAP_MAX_SPAWNS,
  COMMUNITY_MAP_PLAYTEST_KEY,
  encodeMapCode,
  parseCommunityMapSource,
  type CommunityMapSource,
} from './game/community-map';
import {
  BOX_TAGS,
  THEME_IDS,
  THEME_LABELS,
  boxCenter,
  boxSize,
  dropBoxToFloor,
  dropSpawnToSurface,
  moveBoxAxis,
  newId,
  parseEditorMap,
  resizeBoxAxis,
  sourceFromDoc,
  starterDoc,
  validateDoc,
  type EditorBox,
  type EditorDoc,
  type EditorSpawn,
} from './editor/map-doc';
import './editor/editor.css';

const LIBRARY_KEY = 'lined-map-editor-library-v1';
const DRAFT_KEY = 'lined-map-editor-draft-v1';

type Selection = { kind: 'box' | 'spawn'; id: string };
type SavedMap = { id: string; name: string; updatedAt: number; source: CommunityMapSource };
type Notice = { text: string; tone: 'ok' | 'bad' };

const fmt = (n: number) => String(Math.round(n * 100) / 100);

function readLibrary(): SavedMap[] {
  try {
    const raw = window.localStorage.getItem(LIBRARY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((m): m is SavedMap => {
      if (!m || typeof m !== 'object') return false;
      const v = m as Partial<SavedMap>;
      return typeof v.id === 'string' && typeof v.name === 'string' && typeof v.updatedAt === 'number' &&
        !!v.source && parseCommunityMapSource(v.source).ok;
    });
  } catch {
    return [];
  }
}

function readDraft(): { doc: EditorDoc; currentId: string | null } {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    if (!raw) return { doc: starterDoc(), currentId: null };
    const parsed = JSON.parse(raw) as { source?: unknown; currentId?: unknown };
    if (parsed?.source) {
      const loaded = parseEditorMap(JSON.stringify(parsed.source));
      if (loaded.ok) {
        return {
          doc: loaded.doc,
          currentId: typeof parsed.currentId === 'string' ? parsed.currentId : null,
        };
      }
    }
  } catch {
    // invalid/blocked storage → start clean
  }
  return { doc: starterDoc(), currentId: null };
}

function sourceLabel(src: CommunityMapSource): string {
  return `${src.boxes.length} solids · ${src.spawns.length} spawns`;
}

function NumField({
  label,
  value,
  onChange,
  step = 0.5,
  min = -COMMUNITY_MAP_MAX_EXTENT,
  max = COMMUNITY_MAP_MAX_EXTENT,
  title,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  step?: number;
  min?: number;
  max?: number;
  title?: string;
}) {
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(fmt(value));
  }, [value]);
  return (
    <label className='block' title={title}>
      <span className='me-axis-label'>{label}</span>
      <input
        type='number'
        value={text}
        step={step}
        min={min}
        max={max}
        onFocus={() => { focused.current = true; }}
        onBlur={() => { focused.current = false; setText(fmt(value)); }}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          const n = Number(next);
          if (next.trim() !== '' && Number.isFinite(n)) onChange(n);
        }}
        className='me-input w-full text-center'
      />
    </label>
  );
}

function MapModal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <div className='me-modal-backdrop' role='presentation' onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className='me-modal' role='dialog' aria-modal='true' aria-label={title}>
        <div className='me-modal-head'>
          <h2>{title}</h2>
          <button type='button' className='me-btn' onClick={onClose}>Close</button>
        </div>
        <div className='me-modal-body'>{children}</div>
      </div>
    </div>
  );
}

/* ── Viewport ───────────────────────────────────────────────────────────── */

const BOX_COLORS: Record<string, number> = {
  floor: 0x203645,
  cap: 0x1b2630,
  perimeter: 0x2b3945,
  wall: 0x354550,
  cover: 0x665337,
  platform: 0x2f5b50,
  tower: 0x513d60,
  stair: 0x4b4a39,
};

function fitEditorCamera(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  boxes: EditorBox[],
  mode: 'perspective' | 'top' | 'front',
) {
  let minX = -24, maxX = 24, minY = -1, maxY = 15, minZ = -24, maxZ = 24;
  if (boxes.length) {
    minX = Infinity; maxX = -Infinity; minY = Infinity; maxY = -Infinity; minZ = Infinity; maxZ = -Infinity;
    for (const b of boxes) {
      minX = Math.min(minX, b.min[0]); maxX = Math.max(maxX, b.max[0]);
      minY = Math.min(minY, b.min[1]); maxY = Math.max(maxY, b.max[1]);
      minZ = Math.min(minZ, b.min[2]); maxZ = Math.max(maxZ, b.max[2]);
    }
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(12, maxX - minX, maxY - minY, maxZ - minZ);
  const target = new THREE.Vector3(cx, cy, cz);
  camera.up.set(0, 1, 0);
  if (mode === 'top') {
    camera.position.set(cx, maxY + span * 1.55, cz + 0.01);
    target.set(cx, minY, cz);
  } else if (mode === 'front') {
    camera.position.set(cx, cy + span * 0.18, maxZ + span * 1.2);
  } else {
    camera.position.set(cx + span * 0.8, maxY + span * 0.65, cz + span * 0.8);
  }
  camera.near = 0.1;
  camera.far = Math.max(600, span * 8);
  camera.updateProjectionMatrix();
  controls.target.copy(target);
  controls.maxDistance = Math.max(180, span * 4);
  controls.update();
}

function disposeChildren(group: THREE.Group) {
  for (const child of [...group.children]) {
    child.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    });
    group.remove(child);
  }
}

function pickedObject(obj: THREE.Object3D): Selection | null {
  let o: THREE.Object3D | null = obj;
  while (o) {
    const kind = o.userData.kind;
    const id = o.userData.id;
    if ((kind === 'box' || kind === 'spawn') && typeof id === 'string') return { kind, id };
    o = o.parent;
  }
  return null;
}

function EditorViewport({
  boxes,
  spawns,
  selected,
  onSelect,
  view,
  fitTick,
}: {
  boxes: EditorBox[];
  spawns: EditorSpawn[];
  selected: Selection | null;
  onSelect: (s: Selection | null) => void;
  view: 'perspective' | 'top' | 'front';
  fitTick: number;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const boxGroupRef = useRef<THREE.Group | null>(null);
  const spawnGroupRef = useRef<THREE.Group | null>(null);
  const selectRef = useRef(onSelect);
  const boxesRef = useRef(boxes);

  useEffect(() => {
    selectRef.current = onSelect;
  }, [onSelect]);
  useEffect(() => {
    boxesRef.current = boxes;
  }, [boxes]);

  // Scene / renderer / camera live for the whole editor session; the box and
  // spawn groups are rebuilt whenever the document changes.
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setClearColor(0x080d14, 1);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'none';
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x080d14);
    scene.fog = new THREE.Fog(0x080d14, 100, 280);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 700);
    camera.position.set(38, 32, 38);
    camera.lookAt(0, 4, 0);
    cameraRef.current = camera;

    scene.add(new THREE.HemisphereLight(0xa8e6ff, 0x16202a, 2.35));
    scene.add(new THREE.AmbientLight(0x6c8b9c, 0.28));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(40, 62, 24);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x5ce1ff, 0.55);
    fill.position.set(-30, 20, -28);
    scene.add(fill);

    const grid = new THREE.GridHelper(180, 90, 0x2f5968, 0x182630);
    const gridMat = grid.material as THREE.Material;
    gridMat.transparent = true;
    gridMat.opacity = 0.5;
    scene.add(grid);

    const boxGroup = new THREE.Group();
    const spawnGroup = new THREE.Group();
    boxGroupRef.current = boxGroup;
    spawnGroupRef.current = spawnGroup;
    scene.add(boxGroup);
    scene.add(spawnGroup);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 4, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.09;
    controls.screenSpacePanning = true;
    controls.minDistance = 3;
    controls.maxDistance = 280;
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    controls.update();
    controlsRef.current = controls;

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.button !== 0 || Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      ndc.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects([boxGroup, spawnGroup], true);
      const pick = hits.map((h) => pickedObject(h.object)).find((v): v is Selection => v !== null) ?? null;
      selectRef.current(pick);
    };
    const onContextMenu = (e: MouseEvent) => e.preventDefault();
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('contextmenu', onContextMenu);

    const resize = () => {
      const w = Math.max(1, el.clientWidth);
      const h = Math.max(1, el.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      controls.update();
      renderer.render(scene, camera);
    };
    tick();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);
      controls.dispose();
      disposeChildren(boxGroup);
      disposeChildren(spawnGroup);
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      boxGroupRef.current = null;
      spawnGroupRef.current = null;
    };
  }, []);

  // Rebuild the editable geometry. One mesh + selection outline per box keeps
  // the 600-box cap trivial for the editor.
  useEffect(() => {
    const group = boxGroupRef.current;
    const spawnGroup = spawnGroupRef.current;
    if (!group || !spawnGroup) return;
    disposeChildren(group);
    disposeChildren(spawnGroup);

    for (const b of boxes) {
      const size = boxSize(b);
      if (size[0] <= 0 || size[1] <= 0 || size[2] <= 0) continue;
      const selectedBox = selected?.kind === 'box' && selected.id === b.id;
      const color = BOX_COLORS[b.tag] ?? 0x465563;
      const isCap = b.tag === 'cap' || b.tag === 'ceiling';
      const geom = new THREE.BoxGeometry(size[0], size[1], size[2]);
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.78,
        metalness: 0.08,
        transparent: isCap,
        opacity: isCap ? 0.16 : 1,
        depthWrite: !isCap,
        emissive: selectedBox ? 0x1a8fa3 : 0x000000,
        emissiveIntensity: selectedBox ? 0.42 : 0,
      });
      const mesh = new THREE.Mesh(geom, mat);
      const center = boxCenter(b);
      mesh.position.set(center[0], center[1], center[2]);
      mesh.userData = { kind: 'box', id: b.id };
      mesh.receiveShadow = false;
      mesh.castShadow = false;
      const edge = new THREE.LineSegments(
        new THREE.EdgesGeometry(geom),
        new THREE.LineBasicMaterial({
          color: selectedBox ? 0x67e8f9 : 0x0a1118,
          transparent: true,
          opacity: selectedBox ? 0.95 : 0.42,
        }),
      );
      mesh.add(edge);
      group.add(mesh);
    }

    for (const s of spawns) {
      const selectedSpawn = selected?.kind === 'spawn' && selected.id === s.id;
      const color = selectedSpawn ? 0xfbbf24 : 0x34d399;
      const spawn = new THREE.Group();
      spawn.position.set(s.x, s.y, s.z);
      spawn.userData = { kind: 'spawn', id: s.id };

      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.46, 1.1, 12),
        new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false }),
      );
      cone.position.y = 0.55;
      cone.renderOrder = 10;
      spawn.add(cone);

      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.9, 0.06, 8, 28),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.04;
      ring.renderOrder = 11;
      spawn.add(ring);

      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.08, 2.8, 8),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.2, depthTest: false, depthWrite: false }),
      );
      beam.position.y = 1.4;
      beam.renderOrder = 9;
      spawn.add(beam);

      spawnGroup.add(spawn);
    }
  }, [boxes, spawns, selected]);

  // View presets / Fit are explicit actions, so changing geometry never yanks
  // the camera out from under the author.
  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (camera && controls) fitEditorCamera(camera, controls, boxesRef.current, view);
  }, [view, fitTick]);

  return <div ref={mountRef} className='me-canvas-host' aria-label='3D map editor viewport' />;
}

/* ── Editor ─────────────────────────────────────────────────────────────── */

export default function MapEditor() {
  const [initial] = useState(readDraft);
  const [doc, setDoc] = useState<EditorDoc>(initial.doc);
  const [currentId, setCurrentId] = useState<string | null>(initial.currentId);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [past, setPast] = useState<EditorDoc[]>([]);
  const [future, setFuture] = useState<EditorDoc[]>([]);
  const [library, setLibrary] = useState<SavedMap[]>(readLibrary);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState('');
  const [view, setView] = useState<'perspective' | 'top' | 'front'>('perspective');
  const [fitTick, setFitTick] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeTimer = useRef<number | null>(null);
  const docRef = useRef(doc);
  useEffect(() => {
    docRef.current = doc;
  }, [doc]);

  const say = useCallback((text: string, tone: 'ok' | 'bad' = 'ok') => {
    setNotice({ text, tone });
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 3400);
  }, []);
  useEffect(() => () => {
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
  }, []);

  const source = useMemo(() => sourceFromDoc(doc), [doc]);
  const validation = useMemo(() => parseCommunityMapSource(source), [source]);
  const selectedBox = selected?.kind === 'box' ? doc.boxes.find((b) => b.id === selected.id) : undefined;
  const selectedSpawn = selected?.kind === 'spawn' ? doc.spawns.find((s) => s.id === selected.id) : undefined;
  const selectedBoxIndex = selectedBox ? doc.boxes.indexOf(selectedBox) : -1;
  const selectedSpawnIndex = selectedSpawn ? doc.spawns.indexOf(selectedSpawn) : -1;

  useEffect(() => {
    try {
      window.localStorage.setItem(DRAFT_KEY, JSON.stringify({ source, currentId }));
    } catch {
      // storage may be unavailable; the editor still works in memory
    }
  }, [source, currentId]);

  const commit = useCallback((fn: (d: EditorDoc) => EditorDoc) => {
    const prev = docRef.current;
    const next = fn(prev);
    if (next === prev) return;
    setPast((p) => [...p.slice(-49), prev]);
    setFuture([]);
    setDoc(next);
  }, []);

  const applyDoc = useCallback((next: EditorDoc, id: string | null) => {
    setPast([]);
    setFuture([]);
    setSelected(null);
    setDoc(next);
    setCurrentId(id);
  }, []);

  const patchBox = useCallback((id: string, fn: (b: EditorBox) => EditorBox) => {
    commit((d) => ({ ...d, boxes: d.boxes.map((b) => (b.id === id ? fn(b) : b)) }));
  }, [commit]);

  const patchSpawn = useCallback((id: string, fn: (s: EditorSpawn) => EditorSpawn) => {
    commit((d) => ({ ...d, spawns: d.spawns.map((s) => (s.id === id ? fn(s) : s)) }));
  }, [commit]);

  const undo = useCallback(() => {
    if (!past.length) return;
    const prev = past[past.length - 1];
    setPast(past.slice(0, -1));
    setFuture((f) => [docRef.current, ...f].slice(0, 50));
    setSelected(null);
    setDoc(prev);
  }, [past]);

  const redo = useCallback(() => {
    if (!future.length) return;
    const next = future[0];
    setFuture(future.slice(1));
    setPast((p) => [...p.slice(-49), docRef.current]);
    setSelected(null);
    setDoc(next);
  }, [future]);

  const addBox = useCallback(() => {
    if (docRef.current.boxes.length >= COMMUNITY_MAP_MAX_BOXES) {
      say(`Box limit reached (${COMMUNITY_MAP_MAX_BOXES}).`, 'bad');
      return;
    }
    const box: EditorBox = {
      id: newId('box'),
      min: [-2, 0, -2],
      max: [2, 2, 2],
      tag: 'cover',
    };
    commit((d) => ({ ...d, boxes: [...d.boxes, box] }));
    setSelected({ kind: 'box', id: box.id });
    say('Box added — edit its position and size on the right.');
  }, [commit, say]);

  const addSpawn = useCallback(() => {
    if (docRef.current.spawns.length >= COMMUNITY_MAP_MAX_SPAWNS) {
      say(`Spawn limit reached (${COMMUNITY_MAP_MAX_SPAWNS}).`, 'bad');
      return;
    }
    const b = selected?.kind === 'box'
      ? docRef.current.boxes.find((box) => box.id === selected.id)
      : undefined;
    const center = b ? boxCenter(b) : [0, 0, 0];
    const spawn: EditorSpawn = {
      id: newId('spawn'),
      x: center[0],
      y: b ? b.max[1] + 0.05 : 0.05,
      z: center[2],
    };
    commit((d) => ({ ...d, spawns: [...d.spawns, spawn] }));
    setSelected({ kind: 'spawn', id: spawn.id });
    say('Spawn added — drop it onto a surface if needed.');
  }, [commit, say, selected]);

  const duplicateSelected = useCallback(() => {
    if (!selected) return;
    if (selected.kind === 'box') {
      const b = docRef.current.boxes.find((box) => box.id === selected.id);
      if (!b) return;
      if (docRef.current.boxes.length >= COMMUNITY_MAP_MAX_BOXES) {
        say(`Box limit reached (${COMMUNITY_MAP_MAX_BOXES}).`, 'bad');
        return;
      }
      const copy: EditorBox = {
        ...b,
        id: newId('box'),
        min: [b.min[0] + 1, b.min[1], b.min[2] + 1],
        max: [b.max[0] + 1, b.max[1], b.max[2] + 1],
      };
      commit((d) => ({ ...d, boxes: [...d.boxes, copy] }));
      setSelected({ kind: 'box', id: copy.id });
      return;
    }
    const s = docRef.current.spawns.find((spawn) => spawn.id === selected.id);
    if (!s) return;
    if (docRef.current.spawns.length >= COMMUNITY_MAP_MAX_SPAWNS) {
      say(`Spawn limit reached (${COMMUNITY_MAP_MAX_SPAWNS}).`, 'bad');
      return;
    }
    const copy: EditorSpawn = { ...s, id: newId('spawn'), x: s.x + 1 };
    commit((d) => ({ ...d, spawns: [...d.spawns, copy] }));
    setSelected({ kind: 'spawn', id: copy.id });
  }, [commit, say, selected]);

  const deleteSelected = useCallback(() => {
    if (!selected) return;
    commit((d) => selected.kind === 'box'
      ? { ...d, boxes: d.boxes.filter((b) => b.id !== selected.id) }
      : { ...d, spawns: d.spawns.filter((s) => s.id !== selected.id) });
    setSelected(null);
  }, [commit, selected]);

  const validSource = useCallback((): CommunityMapSource | null => {
    const result = validateDoc(docRef.current);
    if (!result.ok) {
      say(result.error, 'bad');
      return null;
    }
    return sourceFromDoc(docRef.current);
  }, [say]);

  const save = useCallback(() => {
    const src = validSource();
    if (!src) return;
    const id = currentId ?? newId('map');
    const entry: SavedMap = { id, name: src.name, updatedAt: Date.now(), source: src };
    const next = [entry, ...library.filter((m) => m.id !== id)];
    setLibrary(next);
    try {
      window.localStorage.setItem(LIBRARY_KEY, JSON.stringify(next));
    } catch {
      say('Could not write local storage.', 'bad');
    }
    setCurrentId(id);
    say(`Saved “${src.name}” to your local maps.`);
  }, [currentId, library, say, validSource]);

  const exportJson = useCallback(() => {
    const src = validSource();
    if (!src) return;
    const blob = new Blob([JSON.stringify(src, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${src.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'arena'}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    say('Exported map JSON.');
  }, [say, validSource]);

  const copyCode = useCallback(async () => {
    const src = validSource();
    if (!src) return;
    try {
      await navigator.clipboard.writeText(encodeMapCode(src));
      say('Share code copied to the clipboard.');
    } catch {
      say('Clipboard blocked — use Export JSON instead.', 'bad');
    }
  }, [say, validSource]);

  const playtest = useCallback(() => {
    const src = validSource();
    if (!src) return;
    try {
      window.sessionStorage.setItem(COMMUNITY_MAP_PLAYTEST_KEY, JSON.stringify(src));
      window.location.assign('/play');
    } catch {
      say('Could not hand the map to the match.', 'bad');
    }
  }, [say, validSource]);

  const importMap = useCallback(() => {
    const result = parseEditorMap(importText);
    if (!result.ok) {
      setImportError(result.error);
      return;
    }
    applyDoc(result.doc, null);
    setImportOpen(false);
    setImportText('');
    setImportError('');
    say('Map imported. Save it to keep a local copy.');
  }, [applyDoc, importText, say]);

  const newMap = useCallback(() => {
    if (!window.confirm('Start a new map? The current draft will be replaced.')) return;
    applyDoc(starterDoc(), null);
    setImportOpen(false);
    say('New arena started.');
  }, [applyDoc, say]);

  const openSaved = useCallback((entry: SavedMap) => {
    const parsed = parseEditorMap(JSON.stringify(entry.source));
    if (!parsed.ok) {
      say(parsed.error, 'bad');
      return;
    }
    applyDoc(parsed.doc, entry.id);
    setLibraryOpen(false);
    say(`Opened “${entry.name}”.`);
  }, [applyDoc, say]);

  const deleteSaved = useCallback((id: string) => {
    const next = library.filter((m) => m.id !== id);
    setLibrary(next);
    try {
      window.localStorage.setItem(LIBRARY_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    if (currentId === id) setCurrentId(null);
  }, [currentId, library]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' || target.isContentEditable
      )) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelected();
      } else if (e.key === 'Escape') {
        setSelected(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deleteSelected, redo, undo]);

  const bounds = validation.ok ? validation.map.bounds : null;
  const width = bounds ? bounds.max.x - bounds.min.x : 0;
  const depth = bounds ? bounds.max.z - bounds.min.z : 0;

  return (
    <div className='me-root'>
      <header className='me-top'>
        <button type='button' className='me-btn' onClick={() => window.location.assign('/play')} title='Back to the menu'>
          ← Menu
        </button>
        <div className='me-wordmark'>
          <b>Lined / Map Editor</b>
          <span>Community arena workshop</span>
        </div>
        <input
          className='me-title'
          value={doc.name}
          maxLength={40}
          aria-label='Map name'
          onChange={(e) => commit((d) => ({ ...d, name: e.target.value }))}
        />
        <div className='ml-auto flex items-center gap-2'>
          <button type='button' className='me-btn' onClick={undo} disabled={!past.length} title='Undo (Ctrl+Z)'>Undo</button>
          <button type='button' className='me-btn' onClick={redo} disabled={!future.length} title='Redo (Ctrl+Shift+Z)'>Redo</button>
          <button type='button' className='me-btn' onClick={() => setLibraryOpen(true)}>My maps</button>
          <button type='button' className='me-btn' onClick={save} disabled={!validation.ok}>Save</button>
          <button type='button' className='me-btn me-btn-primary' onClick={playtest} disabled={!validation.ok}>
            Playtest
          </button>
        </div>
      </header>

      <div className='me-body'>
        <aside className='me-panel me-left'>
          <div className='me-section'>
            <div className='me-section-title'>File</div>
            <div className='grid grid-cols-2 gap-1.5'>
              <button type='button' className='me-btn' onClick={newMap}>New</button>
              <button type='button' className='me-btn' onClick={() => setLibraryOpen(true)}>Open</button>
              <button type='button' className='me-btn' onClick={() => { setImportOpen(true); setImportError(''); }}>Import</button>
              <button type='button' className='me-btn' onClick={exportJson} disabled={!validation.ok}>Export</button>
            </div>
          </div>

          <div className='me-section'>
            <div className='me-section-title'>Create</div>
            <div className='flex flex-col gap-1.5'>
              <button type='button' className='me-btn me-btn-wide' onClick={addBox}>+ Add box</button>
              <button type='button' className='me-btn me-btn-wide' onClick={addSpawn}>+ Add spawn</button>
              <button type='button' className='me-btn me-btn-wide' onClick={duplicateSelected} disabled={!selected}>Duplicate selected</button>
              <button type='button' className='me-btn me-btn-wide me-btn-danger' onClick={deleteSelected} disabled={!selected}>Delete selected</button>
            </div>
          </div>

          <div className='me-section'>
            <div className='me-section-title'>Camera</div>
            <div className='grid grid-cols-2 gap-1.5'>
              <button type='button' className={`me-btn ${view === 'perspective' ? 'me-btn-active' : ''}`} onClick={() => setView('perspective')}>Perspective</button>
              <button type='button' className={`me-btn ${view === 'top' ? 'me-btn-active' : ''}`} onClick={() => setView('top')}>Top</button>
              <button type='button' className={`me-btn ${view === 'front' ? 'me-btn-active' : ''}`} onClick={() => setView('front')}>Front</button>
              <button type='button' className='me-btn' onClick={() => setFitTick((n) => n + 1)}>Fit map</button>
            </div>
            <p className='me-help mt-2'>Drag to orbit · right-drag to pan · wheel to zoom · click to select.</p>
          </div>

          <div className='me-section'>
            <div className='me-section-title'>Solids <b>{doc.boxes.length}</b></div>
            <div className='me-layer-list'>
              {doc.boxes.map((b, i) => {
                const size = boxSize(b);
                return (
                  <button
                    type='button'
                    key={b.id}
                    onClick={() => setSelected({ kind: 'box', id: b.id })}
                    className={`me-layer ${selected?.kind === 'box' && selected.id === b.id ? 'me-layer-active' : ''}`}
                  >
                    <span className='me-layer-tag'>{i === 0 ? 'floor' : b.tag}</span>
                    <span className='me-layer-meta'>{fmt(size[0])}×{fmt(size[1])}×{fmt(size[2])}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className='me-section'>
            <div className='me-section-title'>Spawns <b>{doc.spawns.length}</b></div>
            <div className='me-layer-list'>
              {doc.spawns.map((s, i) => (
                <button
                  type='button'
                  key={s.id}
                  onClick={() => setSelected({ kind: 'spawn', id: s.id })}
                  className={`me-layer ${selected?.kind === 'spawn' && selected.id === s.id ? 'me-layer-active' : ''}`}
                >
                  <span className='me-layer-tag'>spawn {i + 1}</span>
                  <span className='me-layer-meta'>{fmt(s.x)}, {fmt(s.y)}, {fmt(s.z)}</span>
                </button>
              ))}
            </div>
          </div>
        </aside>

        <div className='me-viewport'>
          <EditorViewport
            boxes={doc.boxes}
            spawns={doc.spawns}
            selected={selected}
            onSelect={setSelected}
            view={view}
            fitTick={fitTick}
          />
          <div className='me-hud me-hud-tl'>
            <b>{view}</b> view · click to select
          </div>
          <div className='me-hud me-hud-tr'>
            {THEME_LABELS[doc.theme]}<br />
            {validation.ok ? `${fmt(width)} × ${fmt(depth)} m` : 'unvalidated'}
          </div>
          <div className='me-hud me-hud-bl'>
            {doc.boxes.length} solids · {doc.spawns.length} spawns
          </div>
        </div>

        <aside className='me-panel me-right'>
          <div className='me-section'>
            <div className='me-section-title'>Map</div>
            <label className='block'>
              <span className='me-axis-label me-axis-label-left'>Name</span>
              <input
                className='me-input w-full'
                value={doc.name}
                maxLength={40}
                onChange={(e) => commit((d) => ({ ...d, name: e.target.value }))}
              />
            </label>
            <div className='mt-2 flex items-center gap-2'>
              <label className='min-w-0 flex-1'>
                <span className='me-axis-label me-axis-label-left'>Theme</span>
                <select
                  className='me-input w-full'
                  value={doc.theme}
                  onChange={(e) => commit((d) => ({ ...d, theme: e.target.value as EditorDoc['theme'] }))}
                >
                  {THEME_IDS.map((id) => <option key={id} value={id}>{THEME_LABELS[id]}</option>)}
                </select>
              </label>
              <label>
                <span className='me-axis-label me-axis-label-left'>Accent</span>
                <input
                  type='color'
                  className='me-input'
                  value={doc.accent}
                  onChange={(e) => commit((d) => ({ ...d, accent: e.target.value }))}
                />
              </label>
            </div>
            <div className='mt-2 grid grid-cols-2 gap-1.5'>
              <button type='button' className='me-btn' onClick={copyCode} disabled={!validation.ok}>Copy code</button>
              <button type='button' className='me-btn' onClick={exportJson} disabled={!validation.ok}>Export JSON</button>
            </div>
            <div className='me-narrow-only mt-3 border-t border-white/10 pt-3'>
              <div className='grid grid-cols-2 gap-1.5'>
                <button type='button' className='me-btn' onClick={newMap}>New map</button>
                <button type='button' className='me-btn' onClick={() => { setImportOpen(true); setImportError(''); }}>Import</button>
              </div>
              <div className='me-axis-label me-axis-label-left mt-2'>Camera</div>
              <div className='grid grid-cols-4 gap-1.5'>
                <button type='button' className={`me-btn ${view === 'perspective' ? 'me-btn-active' : ''}`} onClick={() => setView('perspective')}>Persp</button>
                <button type='button' className={`me-btn ${view === 'top' ? 'me-btn-active' : ''}`} onClick={() => setView('top')}>Top</button>
                <button type='button' className={`me-btn ${view === 'front' ? 'me-btn-active' : ''}`} onClick={() => setView('front')}>Front</button>
                <button type='button' className='me-btn' onClick={() => setFitTick((n) => n + 1)}>Fit</button>
              </div>
            </div>
          </div>

          <div className='me-section'>
            <div className='me-section-title'>Selected</div>
            {selectedBox && (
              <div className='flex flex-col gap-2'>
                <div className='flex items-center justify-between'>
                  <b className='text-[12px]'>Solid #{selectedBoxIndex + 1}</b>
                  <span className='font-mono text-[9px] uppercase tracking-wider text-cyan-200/50'>{selectedBox.tag}</span>
                </div>
                <div>
                  <div className='me-axis-label me-axis-label-left'>Position (centre)</div>
                  <div className='me-grid-3'>
                    {(['X', 'Y', 'Z'] as const).map((axis, i) => (
                      <NumField
                        key={axis}
                        label={axis}
                        value={boxCenter(selectedBox)[i]}
                        onChange={(n) => patchBox(selectedBox.id, (b) => moveBoxAxis(b, i as 0 | 1 | 2, n))}
                      />
                    ))}
                  </div>
                </div>
                <div>
                  <div className='me-axis-label me-axis-label-left'>Size</div>
                  <div className='me-grid-3'>
                    {(['W', 'H', 'D'] as const).map((axis, i) => (
                      <NumField
                        key={axis}
                        label={axis}
                        value={boxSize(selectedBox)[i]}
                        min={0.1}
                        onChange={(n) => patchBox(selectedBox.id, (b) => resizeBoxAxis(b, i as 0 | 1 | 2, n))}
                      />
                    ))}
                  </div>
                </div>
                <label className='block'>
                  <span className='me-axis-label me-axis-label-left'>Look tag</span>
                  <select
                    className='me-input w-full'
                    value={selectedBox.tag}
                    onChange={(e) => patchBox(selectedBox.id, (b) => ({ ...b, tag: e.target.value }))}
                  >
                    {BOX_TAGS.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
                  </select>
                </label>
                <div className='grid grid-cols-2 gap-1.5'>
                  <button type='button' className='me-btn' onClick={() => patchBox(selectedBox.id, dropBoxToFloor)}>Drop to floor</button>
                  <button type='button' className='me-btn' onClick={duplicateSelected}>Duplicate</button>
                  <button type='button' className='me-btn me-btn-danger col-span-2' onClick={deleteSelected}>Delete solid</button>
                </div>
              </div>
            )}
            {selectedSpawn && (
              <div className='flex flex-col gap-2'>
                <b className='text-[12px]'>Spawn #{selectedSpawnIndex + 1}</b>
                <div>
                  <div className='me-axis-label me-axis-label-left'>Position</div>
                  <div className='me-grid-3'>
                    <NumField label='X' value={selectedSpawn.x} onChange={(n) => patchSpawn(selectedSpawn.id, (s) => ({ ...s, x: n }))} />
                    <NumField label='Y' value={selectedSpawn.y} onChange={(n) => patchSpawn(selectedSpawn.id, (s) => ({ ...s, y: n }))} />
                    <NumField label='Z' value={selectedSpawn.z} onChange={(n) => patchSpawn(selectedSpawn.id, (s) => ({ ...s, z: n }))} />
                  </div>
                </div>
                <div className='grid grid-cols-2 gap-1.5'>
                  <button type='button' className='me-btn' onClick={() => patchSpawn(selectedSpawn.id, (s) => dropSpawnToSurface(s, docRef.current.boxes))}>Drop to surface</button>
                  <button type='button' className='me-btn' onClick={duplicateSelected}>Duplicate</button>
                  <button type='button' className='me-btn me-btn-danger col-span-2' onClick={deleteSelected}>Delete spawn</button>
                </div>
              </div>
            )}
            {!selectedBox && !selectedSpawn && (
              <div>
                <p className='me-help'>
                  Click a solid or spawn in the viewport, or use the layer lists.
                  New solids start as a 4 × 2 × 4 m cover block.
                </p>
                <div className='mt-2 grid grid-cols-2 gap-1.5'>
                  <button type='button' className='me-btn' onClick={addBox}>+ Add box</button>
                  <button type='button' className='me-btn' onClick={addSpawn}>+ Add spawn</button>
                </div>
              </div>
            )}
          </div>

          <div className='me-section'>
            <div className='me-section-title'>Validation</div>
            <div className={`me-validation ${validation.ok ? 'me-valid' : 'me-invalid'}`}>
              {validation.ok ? (
                <>
                  <b>Ready to play.</b><br />
                  {doc.boxes.length} solids · {doc.spawns.length} spawns · {fmt(width)} × {fmt(depth)} m
                </>
              ) : validation.error}
            </div>
          </div>

          <div className='me-section'>
            <div className='me-section-title'>Share</div>
            <p className='me-help'>
              Maps live in this browser and in the JSON you export. Copy the share code
              and send it to a friend, or use it in Solo vs Bots → Community map.
            </p>
          </div>
        </aside>
      </div>

      <footer className='me-bottom'>
        <span><b>{doc.boxes.length}</b> / {COMMUNITY_MAP_MAX_BOXES} solids</span>
        <span><b>{doc.spawns.length}</b> / {COMMUNITY_MAP_MAX_SPAWNS} spawns</span>
        <span>{validation.ok ? 'validated' : 'needs fixes'}</span>
        {notice && <span className={`me-notice ${notice.tone === 'bad' ? 'me-notice-bad' : ''}`}>{notice.text}</span>}
      </footer>

      {libraryOpen && (
        <MapModal title='My maps' onClose={() => setLibraryOpen(false)}>
          {library.length === 0 && (
            <p className='me-help'>No saved maps yet. Build something, then press Save.</p>
          )}
          {library.map((entry) => (
            <div key={entry.id} className='me-saved'>
              <div className='me-saved-main'>
                <div className='me-saved-name'>{entry.name}</div>
                <div className='me-saved-meta'>
                  {sourceLabel(entry.source)} · {new Date(entry.updatedAt).toLocaleDateString()}
                  {entry.id === currentId ? ' · current' : ''}
                </div>
              </div>
              <button type='button' className='me-btn' onClick={() => openSaved(entry)}>Open</button>
              <button type='button' className='me-btn me-btn-danger' onClick={() => deleteSaved(entry.id)}>Delete</button>
            </div>
          ))}
        </MapModal>
      )}

      {importOpen && (
        <MapModal title='Import a community map' onClose={() => setImportOpen(false)}>
          <p className='me-help'>
            Paste map JSON or a <code>lined-map-…</code> share code. The map is
            validated before it replaces the current draft.
          </p>
          <textarea
            className='me-code'
            value={importText}
            spellCheck={false}
            placeholder='{"v":1,"name":"My Arena","boxes":[...],"spawns":[...]}'
            aria-label='Community map JSON or share code'
            onChange={(e) => { setImportText(e.target.value); setImportError(''); }}
          />
          {importError && <div className='font-mono text-[11px] text-rose-300'>{importError}</div>}
          <div className='flex justify-end gap-2'>
            <button type='button' className='me-btn' onClick={() => setImportOpen(false)}>Cancel</button>
            <button type='button' className='me-btn me-btn-primary' onClick={importMap}>Import map</button>
          </div>
        </MapModal>
      )}
    </div>
  );
}
