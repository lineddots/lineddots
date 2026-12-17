// ── Lobby music ──────────────────────────────────────────────────────────────
// A calm, looping synth bed for the menu: soft detuned saw pads under a
// triangle bass, a delayed plucked arpeggio and light kick / hat / snare
// percussion. Fully procedural (no audio files), scheduled a little ahead on
// the AudioContext clock so the timing stays steady even when the main thread
// jitters. It lives on the menu UI context (UiSoundBank in src/game/audio.ts):
// it only sounds once a user gesture unlocks audio, and its level follows the
// volume sliders (master × SFX).

type Ctx = AudioContext;

const BPM = 92;
const STEP_S = 60 / BPM / 4; // one 16th note
const STEPS = 64; // four bars of 16 steps
const LOOKAHEAD_S = 0.45;

// Am7 → Fmaj7 → Cmaj7 → G (MIDI notes, one chord per bar).
const CHORDS: readonly (readonly number[])[] = [
  [57, 60, 64, 67],
  [53, 57, 60, 64],
  [55, 60, 64, 67],
  [55, 59, 62, 67],
];
const BASS = [33, 29, 36, 31];
const BASS_STEPS: readonly number[] = [0, 3, 6, 8, 11, 14];
// One bar of arpeggio picks: an index into the bar's chord (-1 = rest).
const ARP: readonly number[] = [0, -1, 1, 2, -1, 3, 2, 1, 0, -1, 2, 3, -1, 2, 1, -1];

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

// One second of white noise per context, shared by the hats and the snare.
const noiseCache = new WeakMap<Ctx, AudioBuffer>();
function noiseBuffer(ctx: Ctx): AudioBuffer {
  let b = noiseCache.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noiseCache.set(ctx, b);
  }
  return b;
}

export class LobbyMusic {
  private readonly out: GainNode;
  private readonly padFilter: BiquadFilterNode;
  private readonly delay: DelayNode;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextT = 0;
  private step = 0;
  private vol = 0.3;
  private fade = 0;
  private wanted = false;

  constructor(
    private readonly ctx: Ctx,
    dest: AudioNode,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(dest);
    // One shared lowpass keeps the saw pads soft.
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 850;
    this.padFilter.Q.value = 0.6;
    this.padFilter.connect(this.out);
    // A dotted-8th echo gives the plucks their space.
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = STEP_S * 3;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.3;
    const wet = ctx.createGain();
    wet.gain.value = 0.45;
    this.delay.connect(feedback).connect(this.delay);
    this.delay.connect(wet).connect(this.out);
  }

  setVolume(v: number) {
    this.vol = Math.max(0, Math.min(1, v));
    this.applyGain();
  }

  private applyGain() {
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(this.vol * this.fade, t, 0.08);
  }

  start() {
    this.wanted = true;
    if (this.ctx.state !== 'running' || this.timer !== null) return;
    this.fade = 1;
    this.applyGain();
    this.step = 0;
    this.nextT = this.ctx.currentTime + 0.1;
    this.tick();
    this.timer = setInterval(() => this.tick(), 160);
  }

  stop() {
    this.wanted = false;
    this.fade = 0;
    this.applyGain();
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private tick() {
    if (!this.wanted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    // A long tab stall (or a suspend/resume) would leave nextT in the past:
    // jump forward instead of firing a burst of missed steps.
    if (this.nextT < now - 0.2) this.nextT = now + 0.05;
    while (this.nextT < now + LOOKAHEAD_S) {
      this.schedule(this.step, this.nextT);
      this.step = (this.step + 1) % STEPS;
      this.nextT += STEP_S;
    }
  }

  private schedule(step: number, t: number) {
    const bar = Math.floor(step / 16);
    const s = step % 16;
    if (s === 0) this.pad(t, CHORDS[bar], STEP_S * 16);
    if (BASS_STEPS.includes(s)) this.bass(t, BASS[bar] + (s === 11 ? 7 : 0), STEP_S * 2.4);
    const pick = ARP[s];
    if (pick >= 0) this.pluck(t, CHORDS[bar][pick] + 12);
    if (s === 0 || s === 8) this.kick(t);
    if (s % 4 === 2) this.hat(t, 0.03);
    else if (s % 4 === 3) this.hat(t, 0.016);
    if (s === 4 || s === 12) this.snare(t);
  }

  private pad(t: number, chord: readonly number[], dur: number) {
    const ctx = this.ctx;
    for (const m of chord) {
      const f = hz(m);
      for (const det of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = det;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.02, t + 0.9);
        g.gain.setValueAtTime(0.02, t + dur - 0.4);
        g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.6);
        o.connect(g).connect(this.padFilter);
        o.start(t);
        o.stop(t + dur + 0.7);
      }
    }
  }

  private bass(t: number, midi: number, dur: number) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = hz(midi);
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = hz(midi);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.17, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    sub.connect(g);
    g.connect(this.out);
    o.start(t);
    sub.start(t);
    o.stop(t + dur + 0.02);
    sub.stop(t + dur + 0.02);
  }

  private pluck(t: number, midi: number) {
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = hz(midi);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    o.connect(g);
    g.connect(this.out);
    g.connect(this.delay);
    o.start(t);
    o.stop(t + 0.3);
  }

  private kick(t: number) {
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.16);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.26);
  }

  private hat(t: number, peak: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 7000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.06);
  }

  private snare(t: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1900;
    f.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.15);
  }
}
