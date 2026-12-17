// ── Lobby music ──────────────────────────────────────────────────────────────
// A dark, minimal acid-techno loop at 134 BPM in A minor (8 bars):
//   • a hard four-on-the-floor kick, clap on 2 and 4, crisp 16th hats and an
//     open hat on every offbeat,
//   • a 303-style acid bass line (saw + square through a squelchy resonant
//     low-pass, with accents and slides),
//   • one dub-techno chord stab on A minor, sent through a dotted-8th echo and
//     a slowly swept low-pass,
//   • metallic rim ticks, low tom fills at phrase ends and a sonar ping in the
//     second half,
//   • a downlifter, crash and riser at the loop seam.
// Fully procedural (no audio files), scheduled a little ahead on the
// AudioContext clock so the timing stays steady when the main thread jitters.
// It lives on the menu UI context (UiSoundBank in src/game/audio.ts): it only
// sounds once a user gesture unlocks audio, and its level follows the volume
// sliders (master × SFX).

type Ctx = AudioContext;

const BPM = 134;
const STEP_S = 60 / BPM / 4; // one 16th note
const BARS = 8;
const STEPS = BARS * 16;
const LOOKAHEAD_S = 0.5;

const ROOT = 45; // A2 — acid line root
const STAB: readonly number[] = [57, 60, 64]; // A minor triad (A3, C4, E4)
// Acid line per 16-step bar: semitone offset from ROOT.
const ACID: readonly number[] = [0, 0, 12, 0, 0, 12, 0, 3, 0, 12, 0, 0, 10, 0, 12, 7];
// Steps that get an accent (louder, filter wider open) or a slide into the note.
const ACCENT = new Set<number>([0, 3, 6, 10, 14]);
const SLIDE = new Set<number>([8, 14]);
// Sonar ping: offset above A4 (-1 = rest).
const PING: readonly number[] = [-1, -1, 0, -1, -1, 7, -1, -1, 12, -1, -1, 7, -1, 3, -1, -1];

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

// One second of white noise per context, shared by the drums and FX.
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
  private readonly duck: GainNode;
  private readonly stabLP: BiquadFilterNode;
  private readonly delay: DelayNode;
  private lfo: OscillatorNode | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextT = 0;
  private step = 0;
  private acidPrev = ROOT;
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

    // Sidechain bus: acid bass, stabs, pings and toms duck under each kick.
    this.duck = ctx.createGain();
    this.duck.connect(this.out);

    // Dub chord filter: a slow LFO sweeps it open and shut.
    this.stabLP = ctx.createBiquadFilter();
    this.stabLP.type = 'lowpass';
    this.stabLP.frequency.value = 1100;
    this.stabLP.Q.value = 3;
    this.stabLP.connect(this.duck);

    // Dotted-8th echo for the stabs and pings, spread left / right.
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = STEP_S * 3;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.4;
    this.delay.connect(feedback).connect(this.delay);
    for (const [pan, level] of [[-0.55, 0.5], [0.55, 0.42]] as const) {
      const wet = ctx.createGain();
      wet.gain.value = level;
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      this.delay.connect(wet).connect(p).connect(this.out);
    }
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
    if (!this.lfo) {
      const lfo = this.ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.11;
      const depth = this.ctx.createGain();
      depth.gain.value = 620;
      lfo.connect(depth).connect(this.stabLP.frequency);
      lfo.start();
      this.lfo = lfo;
    }
    this.fade = 1;
    this.applyGain();
    this.step = 0;
    this.acidPrev = ROOT;
    this.nextT = this.ctx.currentTime + 0.1;
    this.duck.gain.cancelScheduledValues(this.ctx.currentTime);
    this.duck.gain.setValueAtTime(1, this.ctx.currentTime);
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
    const secondHalf = bar >= 4;
    // Sidechain pump on every kick: bass, stabs, pings and toms dip.
    if (s % 4 === 0) {
      this.duck.gain.setValueAtTime(0.3, t);
      this.duck.gain.linearRampToValueAtTime(1, t + 0.24);
    }
    // Kick on every beat, clap on 2 and 4.
    if (s % 4 === 0) this.kick(t);
    if (s === 4 || s === 12) this.clap(t);
    // Crisp hats: 16ths, open hat on every offbeat 8th; the last 16th before
    // the phrase ends is left open for a breath.
    if (s % 4 === 2) this.hat(t, 0.07, 0.13, true);
    else if (!(bar % 4 === 3 && s === 15)) this.hat(t, s % 2 === 0 ? 0.032 : 0.018, 0.03, false);
    // 303-style acid bass.
    const accent = ACCENT.has(s);
    const target = ROOT + ACID[s];
    const dur = STEP_S * (accent ? 0.82 : 0.55);
    this.bass(t, target, dur, accent, SLIDE.has(s) ? this.acidPrev : undefined);
    this.acidPrev = target;
    // Dub chord stabs on the offbeat 8ths; denser in the second half.
    if (s === 6 || s === 14 || (secondHalf && (s === 2 || s === 10))) this.stab(t, STAB);
    // Metallic rim ticks keep the off-grid ticking.
    if (s === 5 || s === 11 || (bar >= 2 && s === 13)) this.rim(t, s === 5 ? -0.5 : 0.5);
    // Low tom fill at the end of bars 4 and 8.
    if ((bar === 3 || bar === 7) && s >= 12) this.tom(t, 170 - (s - 12) * 22, (s - 12) * 0.05);
    // Sonar ping enters in the second half.
    if (secondHalf) {
      const pick = PING[s];
      if (pick >= 0) this.ping(t, 69 + pick, s % 4 === 0 ? -0.4 : 0.4);
    }
    // Loop furniture: crash + downlifter at the start, riser into the loop.
    if (s === 0) {
      if (bar === 0) {
        this.crash(t);
        this.downlifter(t);
      }
      if (bar === BARS - 1) this.riser(t, STEP_S * 16);
    }
  }

  // Hard techno kick: fast pitch drop, short body, bright click.
  private kick(t: number) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(195, t);
    o.frequency.exponentialRampToValueAtTime(47, t + 0.085);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.48, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.28);
    const click = ctx.createBufferSource();
    click.buffer = noiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3400;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.0001, t);
    cg.gain.exponentialRampToValueAtTime(0.085, t + 0.002);
    cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.014);
    click.connect(hp).connect(cg).connect(this.out);
    click.start(t, Math.random() * 0.5);
    click.stop(t + 0.03);
  }

  // Layered noise clap + a short body thump on beats 2 and 4.
  private clap(t: number) {
    const ctx = this.ctx;
    for (const [at, peak] of [[0, 0.05], [0.011, 0.07], [0.023, 0.095]] as const) {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(ctx);
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1500;
      f.Q.value = 1.3;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + at);
      g.gain.exponentialRampToValueAtTime(peak, t + at + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + (at === 0.023 ? 0.14 : 0.035));
      src.connect(f).connect(g).connect(this.out);
      src.start(t + at, Math.random() * 0.5);
      src.stop(t + at + 0.16);
    }
    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(200, t);
    body.frequency.exponentialRampToValueAtTime(130, t + 0.08);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, t);
    bg.gain.exponentialRampToValueAtTime(0.075, t + 0.004);
    bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    body.connect(bg).connect(this.out);
    body.start(t);
    body.stop(t + 0.12);
  }

  private hat(t: number, peak: number, decay: number, open: boolean) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = open ? 6500 : 8500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + decay + 0.02);
  }

  // Metallic off-grid rim tick.
  private rim(t: number, pan: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 3400;
    f.Q.value = 5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.04, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.028);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    src.connect(f).connect(g).connect(p).connect(this.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.05);
  }

  // Low tom for the phrase-end fill.
  private tom(t: number, f0: number, pan: number) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.55, t + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.13, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    o.connect(g).connect(p).connect(this.duck);
    o.start(t);
    o.stop(t + 0.18);
  }

  // 303 acid note: saw + square through a resonant low-pass envelope,
  // optional accent (louder, wider open) and slide from the last pitch.
  private bass(t: number, midi: number, dur: number, accent: boolean, slideFrom?: number) {
    const ctx = this.ctx;
    const f = hz(midi);
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    if (slideFrom !== undefined) {
      saw.frequency.setValueAtTime(hz(slideFrom), t);
      saw.frequency.exponentialRampToValueAtTime(f, t + 0.055);
    } else {
      saw.frequency.value = f;
    }
    const sq = ctx.createOscillator();
    sq.type = 'square';
    sq.frequency.value = f;
    sq.detune.value = -7;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = accent ? 13 : 9;
    if (accent) {
      lp.frequency.setValueAtTime(2800, t);
      lp.frequency.exponentialRampToValueAtTime(240, t + dur * 1.15);
    } else {
      lp.frequency.setValueAtTime(1000, t);
      lp.frequency.exponentialRampToValueAtTime(170, t + dur);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(accent ? 0.2 : 0.125, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    saw.connect(lp);
    sq.connect(lp);
    lp.connect(g).connect(this.duck);
    saw.start(t);
    sq.start(t);
    saw.stop(t + dur + 0.02);
    sq.stop(t + dur + 0.02);
  }

  // Dub-techno chord stab: detuned saws through the slowly swept filter,
  // also fed into the dotted-8th echo.
  private stab(t: number, chord: readonly number[]) {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    chord.forEach((m, i) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz(m);
      o.detune.value = i % 2 === 0 ? -6 : 6;
      o.connect(g);
      o.start(t);
      o.stop(t + 0.26);
    });
    g.connect(this.stabLP);
    g.connect(this.delay);
  }

  // Sonar ping: a short sine blip with a fast pitch drop and echo.
  private ping(t: number, midi: number, pan: number) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(hz(midi) * 1.5, t);
    o.frequency.exponentialRampToValueAtTime(hz(midi), t + 0.03);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    o.connect(g);
    g.connect(p).connect(this.duck);
    g.connect(this.delay);
    o.start(t);
    o.stop(t + 0.32);
  }

  private crash(t: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 5200;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.0);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.4);
    src.stop(t + 1.05);
  }

  private downlifter(t: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.4;
    f.frequency.setValueAtTime(5200, t);
    f.frequency.exponentialRampToValueAtTime(220, t + 1.8);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.055, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.3);
    src.stop(t + 1.95);
  }

  private riser(t: number, dur: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 2.2;
    f.frequency.setValueAtTime(400, t);
    f.frequency.exponentialRampToValueAtTime(6500, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + dur);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.04);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.4);
    src.stop(t + dur + 0.06);
  }
}
