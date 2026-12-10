// ── Standalone full-run replay viewer ────────────────────────────────────────
//
// Plays back a downloaded weekly-challenge run end-to-end, first-person through
// the runner's eyes, with play/pause/scrub/speed controls. It is intentionally
// decoupled from `Game` (no net, no input, no match lifecycle): it builds its own
// renderer/scene/camera + map geometry + combatants and drives a full-run
// `ReplayPlayer`. Reuses the same scene/lighting/map builders the live game uses
// so the arena looks identical to playing it.

import * as ENG from '@lined/engine';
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
import { CINEMA_ASPECT, ReplayCinema, planTrailer, type TrailerSegment } from './replay-cinema';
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

type Beam = { mesh: ENG.Mesh; life: number };

// Whole-replay export: exact output size and frame rate, whatever the window is.
export type ClipExportOptions = { width: number; height: number; fps: number; cinematic: boolean };
// Trailer export: the size and rate of the file. The camera and the cut are the
// trailer's own (cinema camera, best frags, title + end cards).
export type TrailerExportOptions = { width: number; height: number; fps: number };
export type ClipExportResult = { blob: Blob; format: ClipFormat };

// The in-flight export. `recorder` is null for the one frame it takes to render
// frame zero at the new size, so the file never opens on the old view. `segments`
// is set only for a trailer: the windows to play back to back, with hard cuts.
type CaptureRun = {
  width: number;
  height: number;
  fps: number;
  acc: number;
  recorder: CanvasClipRecorder | null;
  frames: number; // frames written, i.e. the film's own clock
  segments?: TrailerSegment[];
  segIdx: number;
};

export class ReplayViewer {
  private renderer: ENG.WebGLRenderer;
  private scene: ENG.Scene;
  private camera: ENG.PerspectiveCamera;
  private mapMesh: ENG.Object3D | null = null;
  private effects = new EffectsManager();
  private audio = new SoundManager();
  private tmpDir = new ENG.Vector3();
  private player: ReplayPlayer | null = null;
  private beams: Beam[] = [];
  private beamGeo = new ENG.CylinderGeometry(0.035, 0.035, 1, 6, 1, true);
  private beamMat = new ENG.MeshBasicMaterial({
    color: 0x7ff0ff,
    transparent: true,
    blending: ENG.AdditiveBlending,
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
  private readonly clearScratch = new ENG.Color();
  // Whole-replay export: renders into a buffer of exactly the requested size at
  // a fixed frame step, independent of the window and of playback controls.
  private capture: CaptureRun | null = null;
  private captureResolve: ((r: ClipExportResult) => void) | null = null;
  private captureReject: ((e: unknown) => void) | null = null;
  private prevPixelRatio = 1;
  private prevSpeed = 1;
  private prevCinematic = false;
  // Trailer chrome, burned into the frame: a title card, an end card, and a
  // black sprite for the fades. A DOM overlay would never reach the file.
  private trailerFade: ENG.Sprite | null = null;
  private trailerCard: ENG.Sprite | null = null;
  private trailerCardTex: ENG.CanvasTexture | null = null;
  private trailerCardDoc: HTMLCanvasElement | null = null;
  private trailerCardKind: 'title' | 'end' | null = null;
  private trailerEndT = 0;
  private trailerFrags = 0;
  private resizeHandler: () => void;
  private up = new ENG.Vector3(0, 1, 0);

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
        this.effects.spawnMuzzleFlash(this.scene, new ENG.Vector3(at.x, at.y, at.z)),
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
    return this.beginCapture(opts.width, opts.height, opts.fps, opts.cinematic, null);
  }

  // "Make trailer": the best few minutes of the run cut down to a film — the
  // cinema camera, the star's best frags head to tail, letterboxed, with a
  // title card, an end card and fades to black. One press, one file. The
  // trailer IS the cinematic camera; there is no separate switch for it.
  async exportTrailer(opts: TrailerExportOptions): Promise<ClipExportResult> {
    if (!this.player || !this.ready) throw new Error('not-ready');
    if (this.capture) throw new Error('busy');
    if (!clipSupported()) throw new Error('unsupported');
    const plan = planTrailer({
      start: 0,
      end: this.endT,
      kills: this.data.kills,
      localId: this.data.localId,
    });
    // No frags at all is not a trailer: say so instead of saving a title card.
    if (plan.segments.length === 0 || plan.frags === 0) throw new Error('empty');
    this.trailerEndT = plan.segments[plan.segments.length - 1].end;
    this.trailerFrags = plan.frags;
    this.trailerCardKind = null;
    this.ensureTrailerChrome();
    return this.beginCapture(opts.width, opts.height, opts.fps, true, plan.segments);
  }

  // Shared capture setup: buffer size, camera, clock, encoder. `segments` is the
  // trailer's cut (null = the whole run in one take).
  private beginCapture(
    widthIn: number,
    heightIn: number,
    fpsIn: number,
    cinematic: boolean,
    segments: TrailerSegment[] | null,
  ): Promise<ClipExportResult> {
    if (!this.player || !this.ready) return Promise.reject(new Error('not-ready'));
    if (this.capture) return Promise.reject(new Error('busy'));
    if (!clipSupported()) return Promise.reject(new Error('unsupported'));
    const width = Math.max(320, Math.min(3840, Math.round(widthIn) || 1920));
    const height = Math.max(180, Math.min(2160, Math.round(heightIn) || 1080));
    const fps = Math.max(10, Math.min(60, Math.round(fpsIn) || 60));
    this.prevPixelRatio = this.renderer.getPixelRatio();
    this.prevSpeed = this.userSpeed;
    this.prevCinematic = this.cinemaOn;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.setCinematic(cinematic);
    this.setSpeed(1);
    this.seek(segments ? segments[0].start : 0);
    this.play();
    this.capture = {
      width,
      height,
      fps,
      acc: 0,
      recorder: null,
      frames: 0,
      segments: segments ?? undefined,
      segIdx: 0,
    };
    const done = new Promise<ClipExportResult>((resolve, reject) => {
      this.captureResolve = resolve;
      this.captureReject = reject;
    });
    // Frame zero at the export size before the encoder starts, so the first
    // frame in the file is the first frame of the run (and, in cinema, with the
    // opening camera already placed rather than wherever the window left it).
    if (this.cinemaOn) this.applyCinema();
    this.applyTrailerChrome();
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
    if (this.trailerFade) {
      this.scene.remove(this.trailerFade);
      (this.trailerFade.material as ENG.Material).dispose();
      this.trailerFade = null;
    }
    if (this.trailerCard) {
      this.scene.remove(this.trailerCard);
      (this.trailerCard.material as ENG.Material).dispose();
      this.trailerCard = null;
    }
    this.trailerCardTex?.dispose();
    this.trailerCardTex = null;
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
      if (!this.capture) return; // the take ended on the previous step
      const segs = cap.segments;
      if (segs) {
        // A trailer plays its windows back to back: the end of one is a hard
        // cut to the start of the next, and the end of the last closes the film.
        const seg = segs[cap.segIdx];
        if (!seg) {
          void this.finishCapture();
          return;
        }
        if (player.currentT >= seg.end - 1e-3) {
          const next = segs[cap.segIdx + 1];
          if (!next) {
            void this.finishCapture();
            return;
          }
          cap.segIdx += 1;
          this.cutTo(next.start);
        }
      }
      player.update(frame);
      if (this.cinemaOn) this.applyCinema();
      this.effects.step(frame, this.scene);
      this.stepBeams(frame);
      cap.frames += 1;
      this.applyTrailerChrome();
    }
  }

  // A hard cut in the trailer: jump the replay clock and drop anything the
  // previous shot left in the air (a rail beam would otherwise be drawn across
  // the new shot).
  private cutTo(t: number): void {
    this.player?.seek(t);
    this.player?.setSpeed(this.userSpeed);
    for (const b of this.beams) {
      this.scene.remove(b.mesh);
      (b.mesh.material as ENG.Material).dispose();
    }
    this.beams.length = 0;
  }

  private async finishCapture(): Promise<void> {
    const cap = this.capture;
    if (!cap) return;
    this.capture = null;
    // The trailer's cards and fades belong to the file, not the viewer.
    if (this.trailerFade) this.trailerFade.visible = false;
    if (this.trailerCard) this.trailerCard.visible = false;
    this.trailerCardKind = null;
    const resolve = this.captureResolve;
    const reject = this.captureReject;
    this.captureResolve = null;
    this.captureReject = null;
    try {
      const blob = cap.recorder ? await cap.recorder.stop() : null;
      // Hand the renderer back the window's size, the viewer its speed and the
      // camera the one it had before the take.
      this.renderer.setPixelRatio(this.prevPixelRatio);
      this.userSpeed = this.prevSpeed;
      this.player?.setSpeed(this.userSpeed);
      this.setCinematic(this.prevCinematic);
      this.handleResize();
      if (!blob) throw new Error('failed');
      resolve?.({ blob, format: (cap.recorder as CanvasClipRecorder).format });
    } catch (err) {
      this.renderer.setPixelRatio(this.prevPixelRatio);
      this.setCinematic(this.prevCinematic);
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

  // ── trailer chrome ────────────────────────────────────────────────────────
  // The title card, the end card and the fades are 3D sprites parked in front
  // of the camera, so they land inside the letterbox band and inside the
  // recorded file (a DOM overlay is never part of a canvas capture).

  private ensureTrailerChrome(): void {
    if (this.trailerFade && this.trailerCard) return;
    const doc = document.createElement('canvas');
    doc.width = 1280;
    doc.height = 720;
    const tex = new ENG.CanvasTexture(doc);
    tex.colorSpace = ENG.SRGBColorSpace;
    this.trailerCardDoc = doc;
    this.trailerCardTex = tex;
    const card = new ENG.Sprite(
      new ENG.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    );
    card.renderOrder = 999;
    card.visible = false;
    this.scene.add(card);
    this.trailerCard = card;
    const fade = new ENG.Sprite(
      new ENG.SpriteMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    );
    fade.renderOrder = 1000;
    fade.visible = false;
    this.scene.add(fade);
    this.trailerFade = fade;
  }

  private drawTrailerCard(kind: 'title' | 'end'): void {
    const doc = this.trailerCardDoc;
    const tex = this.trailerCardTex;
    const ctx = doc?.getContext('2d');
    if (!doc || !tex || !ctx) return;
    const W = doc.width;
    const H = doc.height;
    ctx.clearRect(0, 0, W, H);
    // A soft dark wash behind the type: white on a bright arena needs the help.
    const wash = ctx.createLinearGradient(0, H * 0.28, 0, H * 0.72);
    wash.addColorStop(0, 'rgba(0,0,0,0)');
    wash.addColorStop(0.5, 'rgba(0,0,0,0.55)');
    wash.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const map = (mapById(this.data.mapId)?.name ?? this.data.mapId).toUpperCase();
    const star = (this.data.profiles.find((p) => p.id === this.data.localId)?.name ?? 'Runner').toUpperCase();
    const small = '600 24px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(190,246,255,0.85)';
    ctx.font = small;
    ctx.fillText('REPLAY TRAILER', W / 2, H * 0.345);
    // Fit the headline: a long handle is not allowed to run off the frame.
    const headline = kind === 'title' ? 'LINED' : star;
    let size = 128;
    const face = 'system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.font = `800 ${size}px ${face}`;
    while (size > 44 && ctx.measureText(headline).width > W * 0.82) {
      size -= 4;
      ctx.font = `800 ${size}px ${face}`;
    }
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(34,211,238,0.55)';
    ctx.shadowBlur = 56;
    ctx.fillText(headline, W / 2, H * 0.47);
    ctx.shadowBlur = 0;
    ctx.font = small;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    const sub =
      kind === 'title'
        ? `${map} · ${star}`
        : `${this.trailerFrags} FRAG${this.trailerFrags === 1 ? '' : 'S'} · ${map}`;
    ctx.fillText(sub, W / 2, H * 0.585);
    tex.needsUpdate = true;
  }

  // Show the right card and fade for this frame, and park both in front of the
  // camera. Outside a trailer take there is neither.
  private applyTrailerChrome(): void {
    const fade = this.trailerFade;
    const card = this.trailerCard;
    if (!fade || !card) return;
    const cap = this.capture;
    const player = this.player;
    if (!cap || !cap.segments || !player) {
      fade.visible = false;
      card.visible = false;
      return;
    }
    const screenT = cap.frames / cap.fps;
    // Up from black, then down onto the end card.
    const fadeIn = clampUnit(1 - screenT / 0.7);
    const fadeOut = clampUnit((player.currentT - (this.trailerEndT - 0.8)) / 0.8);
    const dark = Math.max(fadeIn, fadeOut);
    fade.visible = dark > 0.002;
    (fade.material as ENG.SpriteMaterial).opacity = dark;
    const kind: 'title' | 'end' | null =
      screenT < 2.6 ? 'title' : player.currentT > this.trailerEndT - 3.2 ? 'end' : null;
    if (kind !== this.trailerCardKind) {
      this.trailerCardKind = kind;
      if (kind) this.drawTrailerCard(kind);
    }
    card.visible = kind !== null;
    this.placeOverlay(fade);
    if (card.visible) this.placeOverlay(card);
  }

  // Fill the rendered frame (the letterbox band in cinema) with a sprite.
  private placeOverlay(sprite: ENG.Sprite): void {
    const cam = this.camera;
    // The camera was posed for this frame but not yet drawn: refresh its world
    // matrix or the sprite is parked where the last frame was looking.
    cam.updateMatrixWorld();
    cam.getWorldDirection(this.tmpDir);
    const dist = 0.6;
    sprite.position.copy(cam.position).addScaledVector(this.tmpDir, dist);
    const frameH = 2 * dist * Math.tan((cam.fov * Math.PI) / 360);
    const { w, h } = this.frameSize();
    const band = this.cinemaOn
      ? Math.max(1, h - 2 * Math.max(0, Math.round((h - w / CINEMA_ASPECT) / 2)))
      : h;
    sprite.scale.set(frameH * (w / Math.max(1, band)), frameH, 1);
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
    const a = new ENG.Vector3(origin.x, origin.y, origin.z);
    const b = new ENG.Vector3(end.x, end.y, end.z);
    const dir = new ENG.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 1e-3) return;
    const mesh = new ENG.Mesh(this.beamGeo, this.beamMat.clone());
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
        (beam.mesh.material as ENG.Material).dispose();
        this.beams.splice(i, 1);
        continue;
      }
      (beam.mesh.material as ENG.MeshBasicMaterial).opacity = Math.max(0, beam.life / BEAM_LIFE);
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

function clampUnit(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

// Recursively free a built map mesh's geometries + materials.
function disposeObject(obj: ENG.Object3D) {
  obj.traverse((node) => {
    const mesh = node as ENG.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = (mesh as ENG.Mesh).material;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else if (mat) (mat as ENG.Material).dispose();
  });
}
