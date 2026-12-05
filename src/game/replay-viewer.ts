// ── Standalone full-run replay viewer ────────────────────────────────────────
//
// Plays back a downloaded weekly-challenge run end-to-end, first-person through
// the runner's eyes, with play/pause/scrub/speed controls. It is intentionally
// decoupled from `Game` (no net, no input, no match lifecycle): it builds its own
// renderer/scene/camera + map geometry + combatants and drives a full-run
// `ReplayPlayer`. Reuses the same scene/lighting/map builders the live game uses
// so the arena looks identical to playing it.

import * as THREE from 'three';
import { loadBotModel } from './bots';
import { buildMapMesh, mapById, rayAabb } from './map';
import { EffectsManager } from './effects';
import { ReplayPlayer, type ReplaySource } from './replay';
import { createCamera, createRenderer, createScene } from './renderer';
import type { ReplayData } from './replay-codec';
import { SoundManager, type AnnouncerPackId } from './audio';
import { makeReplaySfx } from './replay-audio';
import { spawnEffectById } from './cosmetics';
import type { AABB, Vec3 } from './types';
import { CINEMA_ASPECT, ReplayCinema } from './replay-cinema';
import { CanvasClipRecorder, clipSupported, type ClipFormat } from './clip-recorder';

const BEAM_LIFE = 0.14; // seconds a replayed rail trace lingers before fading
const STATE_EMIT_MS = 80; // throttle the progress callback (≈12.5 Hz) for React

export type ReplayViewerState = {
  t: number; // current match-time (seconds)
  duration: number; // full run length (seconds)
  playing: boolean;
  atEnd: boolean;
  speed: number;
  ready: boolean;
};

// Mirror the player's own graphics settings so the replay looks like the game.
export type ReplayViewerOptions = {
  fov?: number;
  resolutionScale?: number;
  lowSpec?: boolean;
  // The player's audio settings, so the rewatch honours their mix + mute.
  volume?: number;
  sfxVolume?: number;
  announcerVolume?: number;
  announcerEnabled?: boolean;
  announcerPack?: AnnouncerPackId;
};

type Beam = { mesh: THREE.Mesh; life: number };

// Whole-replay export: exact output size and frame rate, whatever the window is.
export type ClipExportOptions = { width: number; height: number; fps: number; cinematic: boolean };
export type ClipExportResult = { blob: Blob; format: ClipFormat };

// The in-flight export. `recorder` is null for the one frame it takes to render
// frame zero at the new size, so the file never opens on the old view.
type CaptureRun = {
  width: number;
  height: number;
  fps: number;
  acc: number;
  recorder: CanvasClipRecorder | null;
};

export class ReplayViewer {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private mapMesh: THREE.Object3D | null = null;
  private effects = new EffectsManager();
  private audio = new SoundManager();
  private tmpDir = new THREE.Vector3();
  private player: ReplayPlayer | null = null;
  private beams: Beam[] = [];
  private beamGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 6, 1, true);
  private beamMat = new THREE.MeshBasicMaterial({
    color: 0x7ff0ff,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private raf = 0;
  private prevNow = 0;
  private endT = 0;
  private disposed = false;
  private ready = false;
  private lastEmit = -1;
  // Cinematic clip mode: a derived camera with hard cuts, per-frag close-ups
  // and a slow-motion dip, letterboxed to CINEMA_ASPECT (replay-cinema.ts).
  private cinema: ReplayCinema | null = null;
  private cinemaOn = false;
  private userSpeed = 1; // what the speed buttons asked for, before the dip
  private baseFov = 74;
  private mapBoxes: AABB[] = [];
  private bounds: AABB | null = null;
  private readonly clearScratch = new THREE.Color();
  // Whole-replay export: renders into a buffer of exactly the requested size at
  // a fixed frame step, independent of the window and of playback controls.
  private capture: CaptureRun | null = null;
  private captureResolve: ((r: ClipExportResult) => void) | null = null;
  private captureReject: ((e: unknown) => void) | null = null;
  private prevPixelRatio = 1;
  private prevSpeed = 1;
  private resizeHandler: () => void;
  private up = new THREE.Vector3(0, 1, 0);

  constructor(
    private canvas: HTMLCanvasElement,
    private data: ReplayData,
    private onState?: (s: ReplayViewerState) => void,
    opts: ReplayViewerOptions = {},
  ) {
    this.renderer = createRenderer(canvas);
    this.scene = createScene(this.renderer);
    this.camera = createCamera(canvas);
    // Match the player's own FOV + render quality so the rewatch looks like the game.
    if (typeof opts.fov === 'number' && Number.isFinite(opts.fov)) {
      this.camera.fov = Math.max(60, Math.min(130, opts.fov));
      this.camera.updateProjectionMatrix();
    }
    this.applyQuality(opts.resolutionScale ?? 1, opts.lowSpec ?? false);
    if (typeof opts.volume === 'number') this.audio.setVolume(opts.volume);
    if (typeof opts.sfxVolume === 'number') this.audio.setSfxVolume(opts.sfxVolume);
    if (typeof opts.announcerVolume === 'number') this.audio.setAnnouncerVolume(opts.announcerVolume);
    if (typeof opts.announcerEnabled === 'boolean') this.audio.setAnnouncerEnabled(opts.announcerEnabled);
    if (opts.announcerPack) this.audio.setAnnouncerPack(opts.announcerPack);
    this.audio.setLowSpec(opts.lowSpec ?? false);
    this.resizeHandler = () => this.handleResize();
    window.addEventListener('resize', this.resizeHandler);
  }

  // Render-resolution pixel ratio, mirroring Game.setQuality/applyPixelRatio.
  private applyQuality(resolutionScale: number, lowSpec: boolean) {
    const scale = Number.isFinite(resolutionScale) ? Math.max(0.4, Math.min(2, resolutionScale)) : 1;
    const dpr = window.devicePixelRatio || 1;
    const cap = lowSpec ? 1 : 2;
    this.renderer.setPixelRatio(Math.min(Math.min(dpr, cap) * scale, lowSpec ? 1.5 : 3));
    this.effects.setQuality(lowSpec ? 0.5 : 1);
  }

  // Async for API stability (the combatant is built in code now, so the model
  // token resolves immediately). Safe to call once.
  async start() {
    const arena = mapById(this.data.mapId);
    this.audio.setMap(this.data.mapId);
    // The replay's sound set (shots, frags + finishers, other runners' footsteps).
    // Best-effort: with no audio context the rewatch is simply silent.
    void this.audio.init().then(() => {
      if (this.disposed) {
        this.audio.dispose(); // disposed while the context was being created
        return;
      }
      this.audio.resume();
      this.audio.replayBegin(1, 0.25);
    });
    this.mapMesh = buildMapMesh(arena);
    this.scene.add(this.mapMesh);

    const botModel = await loadBotModel().catch(() => null);
    if (this.disposed) return;

    const frames = this.data.frames;
    this.endT = frames.length ? frames[frames.length - 1].t : this.data.durationMs / 1000;

    const source: ReplaySource = {
      profiles: new Map(this.data.profiles.map((p) => [p.id, p])),
      frames,
      kills: this.data.kills,
      shots: this.data.shots,
      taunts: this.data.taunts,
    };
    const localName = source.profiles.get(this.data.localId)?.name ?? 'Runner';

    const player = new ReplayPlayer({
      scene: this.scene,
      camera: this.camera,
      botModel,
      spawnBeam: (o, e) => this.spawnBeam(o, e),
      spawnMuzzleFlash: (at) =>
        this.effects.spawnMuzzleFlash(this.scene, new THREE.Vector3(at.x, at.y, at.z)),
      spawnKillEffect: (at, headshot, _killerId, finisher) =>
        this.effects.spawnKillBurst(this.scene, at, headshot, finisher),
      spawnIn: (at, id) => this.effects.spawnInBurst(this.scene, at, spawnEffectById(id).style),
      reducedEffects: () => false,
      sfx: makeReplaySfx(this.audio, { announcer: false }),
    });
    player.start(
      {
        starId: this.data.localId,
        starName: localName,
        label: '',
        startT: 0,
        endT: this.endT,
        kills: this.data.kills,
      },
      source,
      { holdAtEnd: true },
    );
    // Start paused on the first frame so the user presses play deliberately.
    player.pause();
    this.player = player;
    // The director works off the same decoded data: kills define the cut points.
    this.cinema = new ReplayCinema({ start: 0, end: this.endT, kills: this.data.kills });
    this.mapBoxes = arena.boxes;
    this.bounds = arena.bounds;
    this.baseFov = this.camera.fov;
    this.ready = true;
    this.handleResize();
    this.loop();
    this.emit(true);
  }

  // ── Controls (the React overlay drives these) ──
  play() { this.player?.resume(); this.emit(true); }
  pause() { this.player?.pause(); this.emit(true); }
  togglePlay() { this.player?.togglePause(); this.emit(true); }
  seek(t: number) { this.player?.seek(t); this.emit(true); }
  setSpeed(s: number) {
    this.userSpeed = s > 0 ? s : 1;
    this.player?.setSpeed(this.userSpeed);
    this.emit(true);
  }
  get duration(): number { return this.endT; }

  // Cinematic camera on/off (the clip recorder uses whatever is on screen).
  setCinematic(on: boolean) {
    if (this.cinemaOn === on) return;
    this.cinemaOn = on;
    this.camera.fov = this.baseFov;
    // Outside the player's eyes the star needs a body, and a clip reads better
    // without floating nameplates over everyone.
    this.player?.setStarBody(on);
    this.player?.setPlatesSuppressed(on);
    if (!on) {
      // Hand the clock and the full-frame aspect back to the normal viewer.
      this.player?.setSpeed(this.userSpeed);
      this.handleResize();
    }
    this.emit(true);
  }
  get cinematic(): boolean { return this.cinemaOn; }

  // Render the WHOLE replay to a video file: no scrubbing, no window sizing, no
  // waiting for someone to play it. The renderer draws into a buffer of exactly
  // width×height and the clock is stepped at a fixed 1/fps, so the file is the
  // resolution and frame rate that were asked for. `cinematic` decides which
  // camera the clip is shot on. Resolves once the run ends and the encoder has
  // flushed; the file's length is the replay's length.
  async exportClip(opts: ClipExportOptions): Promise<ClipExportResult> {
    if (!this.player || !this.ready) throw new Error('not-ready');
    if (this.capture) throw new Error('busy');
    if (!clipSupported()) throw new Error('unsupported');
    const width = Math.max(320, Math.min(3840, Math.round(opts.width) || 1920));
    const height = Math.max(180, Math.min(2160, Math.round(opts.height) || 1080));
    const fps = Math.max(10, Math.min(60, Math.round(opts.fps) || 60));
    this.prevPixelRatio = this.renderer.getPixelRatio();
    this.prevSpeed = this.userSpeed;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.setCinematic(opts.cinematic);
    this.setSpeed(1);
    this.seek(0);
    this.play();
    this.capture = { width, height, fps, acc: 0, recorder: null };
    const done = new Promise<ClipExportResult>((resolve, reject) => {
      this.captureResolve = resolve;
      this.captureReject = reject;
    });
    // Frame zero at the export size before the encoder starts, so the first
    // frame in the file is the first frame of the run (and, in cinema, with the
    // opening camera already placed rather than wherever the window left it).
    if (this.cinemaOn) this.applyCinema();
    this.renderFrame();
    const cap = this.capture;
    if (cap) cap.recorder = new CanvasClipRecorder(this.canvas, { fps });
    return done;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    // Closing the viewer mid-export ends the take; the promise settles so the
    // overlay isn't left waiting on a file that will never arrive.
    if (this.capture) {
      this.capture.recorder?.dispose();
      this.capture = null;
      this.captureReject?.(new Error('closed'));
      this.captureReject = null;
      this.captureResolve = null;
    }
    if (this.raf) cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resizeHandler);
    this.player?.dispose();
    this.player = null;
    this.audio.replayEnd(0.05);
    this.audio.dispose();
    for (const b of this.beams) this.scene.remove(b.mesh);
    this.beams.length = 0;
    this.effects.dispose(this.scene);
    if (this.mapMesh) {
      this.scene.remove(this.mapMesh);
      disposeObject(this.mapMesh);
    }
    this.beamGeo.dispose();
    this.beamMat.dispose();
    this.renderer.dispose();
    if (import.meta.env.PROD) this.renderer.forceContextLoss(); // see Game.dispose
  }

  // ── internals ──

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = this.prevNow ? Math.min(0.1, (now - this.prevNow) / 1000) : 1 / 60;
    this.prevNow = now;

    // A single bad frame (e.g. an actor mid-spawn) must never kill the loop and
    // leave a white canvas — advance defensively, then ALWAYS render.
    try {
      if (this.capture) {
        this.stepCapture(dt);
      } else {
        this.player?.update(dt);
        if (this.cinemaOn) this.applyCinema();
        this.effects.step(dt, this.scene);
        this.stepBeams(dt);
      }
      // Spatial audio follows the replay camera.
      this.camera.getWorldDirection(this.tmpDir);
      this.audio.setListenerPose(
        this.camera.position.x, this.camera.position.y, this.camera.position.z,
        this.tmpDir.x, this.tmpDir.y, this.tmpDir.z, 0, 1, 0,
      );
    } catch {
      /* keep rendering the last good state */
    }
    this.renderFrame();
    // The run's last frame is on screen: close the file after it.
    if (this.capture && this.player?.reachedEnd) void this.finishCapture();

    // Throttle the progress callback so React isn't re-rendered every frame.
    if (now - this.lastEmit >= STATE_EMIT_MS) this.emit(false);
  };

  // One captured frame per 1/fps of wall clock, stepping the replay by exactly
  // that much — the file's timeline is the replay's timeline, slow-motion dips
  // included. A hitch catches up at most three frames instead of spiralling.
  private stepCapture(dt: number): void {
    const cap = this.capture;
    const player = this.player;
    if (!cap || !player) return;
    // Playback controls must never be able to stall an export.
    if (player.isPaused && !player.reachedEnd) player.resume();
    const frame = 1 / cap.fps;
    cap.acc += dt;
    if (cap.acc < frame) return;
    const steps = Math.min(3, Math.floor(cap.acc / frame));
    cap.acc -= steps * frame;
    for (let i = 0; i < steps; i++) {
      player.update(frame);
      if (this.cinemaOn) this.applyCinema();
      this.effects.step(frame, this.scene);
      this.stepBeams(frame);
    }
  }

  private async finishCapture(): Promise<void> {
    const cap = this.capture;
    if (!cap) return;
    this.capture = null;
    const resolve = this.captureResolve;
    const reject = this.captureReject;
    this.captureResolve = null;
    this.captureReject = null;
    try {
      const blob = cap.recorder ? await cap.recorder.stop() : null;
      // Hand the renderer back the window's size and the viewer its speed.
      this.renderer.setPixelRatio(this.prevPixelRatio);
      this.userSpeed = this.prevSpeed;
      this.player?.setSpeed(this.userSpeed);
      this.handleResize();
      if (!blob) throw new Error('failed');
      resolve?.({ blob, format: (cap.recorder as CanvasClipRecorder).format });
    } catch (err) {
      this.renderer.setPixelRatio(this.prevPixelRatio);
      this.handleResize();
      reject?.(err);
    }
  }

  // Place the derived camera for this frame. The player has just set the
  // first-person camera; this overrides it and owns the playback speed (the
  // director's slow-motion dip rides on top of whatever the buttons asked for).
  private applyCinema(): void {
    const p = this.player;
    const cinema = this.cinema;
    if (!p || !cinema) return;
    const star = p.poseOf(p.starId);
    if (!star) return;
    const frame = cinema.frame(p.currentT, star, (id) => p.poseOf(id));
    const pos = this.clearCamera(frame.pos, frame.target);
    this.camera.position.set(pos.x, pos.y, pos.z);
    const dx = frame.target.x - pos.x;
    const dy = frame.target.y - pos.y;
    const dz = frame.target.z - pos.z;
    this.camera.rotation.set(Math.atan2(dy, Math.hypot(dx, dz)), Math.atan2(-dx, -dz), 0, 'YXZ');
    this.camera.fov = frame.fov;
    this.camera.updateProjectionMatrix();
    p.setSpeed(this.userSpeed * frame.speed);
  }

  // Keep the camera out of the geometry: clamp it inside the arena, then pull it
  // in along the boom until the line from what it is looking at is clear. The
  // look-at target is untouched, so a pulled shot still frames its subject —
  // only the distance changes.
  private clearCamera(pos: Vec3, target: Vec3): Vec3 {
    let { x, y, z } = pos;
    const b = this.bounds;
    if (b) {
      x = Math.min(b.max.x - 0.35, Math.max(b.min.x + 0.35, x));
      z = Math.min(b.max.z - 0.35, Math.max(b.min.z + 0.35, z));
      y = Math.max(b.min.y + 0.4, y);
    }
    let dx = x - target.x;
    let dy = y - target.y;
    let dz = z - target.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.45) return { x, y, z };
    dx /= dist;
    dy /= dist;
    dz /= dist;
    let hit = dist;
    for (const box of this.mapBoxes) {
      const t = rayAabb(target, { x: dx, y: dy, z: dz }, box);
      if (t !== null && t > 0.05 && t < hit) hit = t;
    }
    if (hit >= dist) return { x, y, z };
    const safe = Math.max(0.55, hit - 0.3);
    return { x: target.x + dx * safe, y: target.y + dy * safe, z: target.z + dz * safe };
  }

  // Draw a frame. In cinema mode the world renders into a 2.39:1 band and the
  // renderer itself paints the bars, so they are part of the recorded file
  // (a DOM overlay would be left out of a canvas capture).
  // Render-resolution size in CSS px: the window normally, the export's exact
  // output size while capturing (the canvas is then drawn at 1× pixel ratio, so
  // buffer pixels and this number are the same).
  private frameSize(): { w: number; h: number } {
    const cap = this.capture;
    if (cap) return { w: cap.width, h: cap.height };
    return {
      w: this.canvas.clientWidth || window.innerWidth,
      h: this.canvas.clientHeight || window.innerHeight,
    };
  }

  private renderFrame(): void {
    const r = this.renderer;
    const { w, h } = this.frameSize();
    if (!this.cinemaOn) {
      // The buffer can be a different shape than the window during an export.
      this.camera.aspect = w / Math.max(1, h);
      this.camera.updateProjectionMatrix();
      r.render(this.scene, this.camera);
      return;
    }
    const bar = Math.max(0, Math.round((h - w / CINEMA_ASPECT) / 2));
    const vh = Math.max(1, h - bar * 2);
    const prevClear = r.getClearColor(this.clearScratch);
    const prevAlpha = r.getClearAlpha();
    r.setScissorTest(false);
    r.setViewport(0, 0, w, h);
    r.setClearColor(0x000000, 1);
    r.clear();
    r.setScissorTest(true);
    r.setScissor(0, bar, w, vh);
    r.setViewport(0, bar, w, vh);
    this.camera.aspect = w / vh;
    this.camera.updateProjectionMatrix();
    r.render(this.scene, this.camera);
    r.setScissorTest(false);
    r.setViewport(0, 0, w, h);
    r.setClearColor(prevClear, prevAlpha);
  }

  private emit(force: boolean) {
    if (!this.onState || (!force && this.disposed)) return;
    this.lastEmit = performance.now();
    const p = this.player;
    this.onState({
      t: p ? p.currentT : 0,
      duration: this.endT,
      playing: p ? !p.isPaused : false,
      atEnd: p ? p.reachedEnd : false,
      speed: p ? p.speed : 1,
      ready: this.ready,
    });
  }

  // A short-lived additive cylinder along the rail path (a lightweight stand-in
  // for the live weapon's beam — the viewer doesn't own a Weapon).
  private spawnBeam(origin: Vec3, end: Vec3) {
    const a = new THREE.Vector3(origin.x, origin.y, origin.z);
    const b = new THREE.Vector3(end.x, end.y, end.z);
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 1e-3) return;
    const mesh = new THREE.Mesh(this.beamGeo, this.beamMat.clone());
    mesh.scale.set(1, len, 1);
    mesh.position.copy(a).addScaledVector(dir, 0.5);
    mesh.quaternion.setFromUnitVectors(this.up, dir.normalize());
    this.scene.add(mesh);
    this.beams.push({ mesh, life: BEAM_LIFE });
  }

  private stepBeams(dt: number) {
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const beam = this.beams[i];
      beam.life -= dt;
      if (beam.life <= 0) {
        this.scene.remove(beam.mesh);
        (beam.mesh.material as THREE.Material).dispose();
        this.beams.splice(i, 1);
        continue;
      }
      (beam.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, beam.life / BEAM_LIFE);
    }
  }

  private handleResize() {
    if (this.capture) return; // the export owns the buffer size
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

// Recursively free a built map mesh's geometries + materials.
function disposeObject(obj: THREE.Object3D) {
  obj.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = (mesh as THREE.Mesh).material;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else if (mat) (mat as THREE.Material).dispose();
  });
}
