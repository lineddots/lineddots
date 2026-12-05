// ── Clip export: a canvas → video file recorder ──────────────────────────────
//
// Uses the browser's own encoder (MediaRecorder over canvas.captureStream), so
// there is no server work, no ffmpeg, and no dependency. The replay viewer uses
// it to turn a recorded run into a clip for store listings and social — the
// trailer the distribution kit asks for.
//
// Only the canvas is captured, so DOM chrome (the replay overlay's bars, HUD
// labels) never lands in the file: the result is the clean 3D frame at the
// canvas' backing-store resolution. Record in a 1920×1080 window (or
// fullscreen) for a 16:9 master; the canvas tracks the viewport.

export type ClipFormat = { mime: string; ext: string };

// Best quality first, then broadest reach. Chromium has VP9; Safari only does
// MP4 through MediaRecorder.
const FORMATS: ClipFormat[] = [
  { mime: 'video/webm;codecs=vp9', ext: 'webm' },
  { mime: 'video/webm;codecs=vp8', ext: 'webm' },
  { mime: 'video/webm', ext: 'webm' },
  { mime: 'video/mp4;codecs=avc1', ext: 'mp4' },
];

export function pickClipFormat(): ClipFormat | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const f of FORMATS) {
    if (MediaRecorder.isTypeSupported(f.mime)) return f;
  }
  return null;
}

// Both halves matter: captureStream on the element, and an encoder that
// supports at least one container.
export function clipSupported(): boolean {
  return (
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
    pickClipFormat() !== null
  );
}

export class CanvasClipRecorder {
  readonly format: ClipFormat;
  private readonly recorder: MediaRecorder;
  private readonly stream: MediaStream;
  private readonly chunks: Blob[] = [];
  private readonly finished: Promise<Blob>;
  private resolveFinished: (b: Blob) => void = () => {};

  constructor(canvas: HTMLCanvasElement, opts: { fps?: number; bitsPerSecond?: number } = {}) {
    const format = pickClipFormat();
    if (!format) throw new Error('no-clip-codec');
    this.format = format;
    const fps = Math.max(15, Math.min(120, Math.round(opts.fps ?? 60)));
    this.stream = canvas.captureStream(fps);
    // ~0.12 bits per pixel per frame: 1080p60 lands at ~15 Mbps and 4K60 pins
    // the 60 Mbps ceiling, so a fast railgun pan stays clean at any size.
    const w = canvas.width || 1280;
    const h = canvas.height || 720;
    const bits =
      opts.bitsPerSecond ?? Math.round(Math.max(6e6, Math.min(60e6, w * h * fps * 0.12)));
    this.recorder = new MediaRecorder(this.stream, {
      mimeType: format.mime,
      videoBitsPerSecond: bits,
    });
    this.finished = new Promise<Blob>((resolve) => {
      this.resolveFinished = resolve;
    });
    this.recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };
    this.recorder.onstop = () => {
      this.stopTracks();
      this.resolveFinished(new Blob(this.chunks, { type: format.mime.split(';')[0] }));
    };
    // Timeslice, not for streaming: it makes the encoder flush as it goes
    // instead of holding a long take in one buffer.
    this.recorder.start(500);
  }

  get recording(): boolean {
    return this.recorder.state === 'recording';
  }

  // Always settles: stopping an already-stopped recorder returns the same blob.
  stop(): Promise<Blob> {
    if (this.recorder.state !== 'inactive') this.recorder.stop();
    return this.finished;
  }

  // Teardown without waiting (overlay unmount). Also releases the canvas from
  // the capture stream, which otherwise keeps it pinned.
  dispose(): void {
    if (this.recorder.state !== 'inactive') this.recorder.stop();
    this.stopTracks();
  }

  private stopTracks(): void {
    for (const track of this.stream.getTracks()) track.stop();
  }
}

export function saveClip(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.click();
  // Revoking straight away cancels the write in some builds; the download has
  // the bytes by the time the click returns, but give it room.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function clipFileName(mapId: string, ext: string, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const stamp =
    `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}` +
    `-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const map = (mapId || 'arena').replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
  return `lined-${map}-${stamp}.${ext}`;
}
