// ── Lobby music ──────────────────────────────────────────────────────────────
// A slow, half-time night-lounge groove at 86 BPM in D minor (8 bars):
//   • warm electric-piano stabs over Dm9 → Bbmaj7 → Gm7 → A7,
//   • a sparse bell hook through a dotted-8th stereo echo,
//   • a deep sub bass with a syncopated, two-bar pattern,
//   • a half-time beat: kick on 1 and 3-and, snare on 3, swung hats and soft
//     rim ticks,
//   • a quiet air pad with a slow filter sweep, plus looping vinyl hiss.
// Fully procedural (no audio files), scheduled a little ahead on the
// AudioContext clock so the timing stays steady when the main thread jitters.
// It lives on the menu UI context (UiSoundBank in src/game/audio.ts): it only
// sounds once a user gesture unlocks audio, and its level follows the volume
// sliders (master × SFX).

type Ctx = AudioContext;

const BPM = 86;
const STEP_S = 60 / BPM / 4; // one 16th note
const BARS = 8;
const STEPS = BARS * 16;
const LOOKAHEAD_S = 0.5;
const SWING_S = STEP_S * 0.3; // odd 16ths sit late: a lazy, swung feel

// One chord per bar, in MIDI notes (two bars each): Dm9 → Bbmaj7 → Gm7 → A7.
const CHORDS: readonly (readonly number[])[] = [
  [53, 57, 60, 64],
  [53, 57, 60, 64],
  [58, 62, 65, 69],
  [58, 62, 65, 69],
  [55, 58, 62, 65],
  [55, 58, 62, 65],
  [57, 61, 64, 67],
  [57, 61, 64, 67],
];
// Sub-bass root per bar: D2, Bb1, G1, A1.
const BASS = [38, 38, 34, 34, 31, 31, 33, 33];
// Two alternating bass rhythms, as semitone offsets from the bar's root.
const BASS_A: readonly number[] = [0, -1, -1, 0, -1, -1, 0, -1, -1, -1, 0, -1, -1, -1, 7, -1];
const BASS_B: readonly number[] = [0, -1, -1, 0, -1, -1, 0, -1, -1, -1, 0, -1, 12, -1, 7, -1];
// The bell hook over the whole loop: [step in the 128-step loop, MIDI note].
const BELL: readonly (readonly [number, number])[] = [
  [0, 74], [6, 77], [10, 81],
  [20, 79], [24, 77], [28, 74],
  [34, 74], [38, 77], [42, 81],
  [52, 82], [56, 81], [60, 77],
  [64, 79], [70, 82], [74, 86],
  [84, 84], [88, 81], [92, 79],
  [96, 76], [102, 81], [106, 85],
  [116, 81], [120, 79], [124, 76],
];

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

// One second of white noise per context, shared by the drums and the beds.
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
  private lfo: OscillatorNode | null = null;
  private bedStarted = false;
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

    // Shared low-pass for the air pad; a slow LFO drifts it open and closed.
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 760;
    this.padFilter.Q.value = 0.6;
    this.padFilter.connect(this.out);

    // Dotted-8th echo for the bell and the piano stabs, spread left / right.
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = STEP_S * 6;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.36;
    this.delay.connect(feedback).connect(this.delay);
    for (const [pan, level] of [[-0.55, 0.5], [0.55, 0.4]] as const) {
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
    if (!this.bedStarted) {
      this.bedStarted = true;
      // Slow filter sweep on the air pad.
      const lfo = this.ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.1;
      const depth = this.ctx.createGain();
      depth.gain.value = 260;
      lfo.connect(depth).connect(this.padFilter.frequency);
      lfo.start();
      this.lfo = lfo;
      // Vinyl hiss + a soft airy room tone, looping quietly under everything.
      this.loopNoise('highpass', 2400, 0.012);
      this.loopNoise('lowpass', 420, 0.022);
    }
    this.fade = 1;
    this.applyGain();
    this.step = 0;
    this.nextT = this.ctx.currentTime + 0.1;
    this.tick();
    this.timer = setInterval(() => this.tick(), 160);
  }

  // A quiet looping noise bed (crackle or air tone) started once per context.
  private loopNoise(type: BiquadFilterType, freq: number, level: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.value = level;
    src.connect(f).connect(g).connect(this.out);
    src.start(0, Math.random() * 0.8);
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

  private schedule(step: number, gridT: number) {
    const bar = Math.floor(step / 16);
    const s = step % 16;
    // Swung 16ths: odd steps are late by a third of a step.
    const t = gridT + (s % 2 === 1 ? SWING_S : 0);
    if (s === 0) this.pad(t, CHORDS[bar], STEP_S * 16);
    // Sub bass: two alternating patterns, one note at a time.
    const pat = bar % 2 === 0 ? BASS_A : BASS_B;
    const off = pat[s];
    if (off >= 0) this.bass(t, BASS[bar] + off, STEP_S * 1.8);
    // Electric-piano stabs: full chord, answer, full chord, top note.
    if (s === 0) this.chordStab(t, CHORDS[bar], 0.034, 2.2);
    else if (s === 6) this.chordStab(t, CHORDS[bar].slice(1, 3), 0.02, 1.4);
    else if (s === 10) this.chordStab(t, CHORDS[bar], 0.028, 1.8);
    else if (s === 13) this.keys(t, CHORDS[bar][3], 1.2, 0.018, 0);
    // Bell hook, one note at a time.
    for (const [at, midi] of BELL) {
      if (at === step) this.bell(t, midi);
    }
    // Half-time drums: kick, snare, swung hats, soft rim ticks.
    if (s === 0 || s === 10) this.kick(t, s === 0 ? 0.36 : 0.28);
    else if (s === 14 && bar % 2 === 1) this.kick(t, 0.18);
    if (s === 8) this.snare(t);
    if (s === 4 || s === 12) this.rim(t);
    if (s === 14 && bar % 2 === 1) this.hat(t, 0.04, 0.13);
    else this.hat(t, s % 2 === 0 ? 0.026 : 0.014, 0.04);
  }

  private chordStab(t: number, chord: readonly number[], peak: number, durSteps: number) {
    chord.forEach((m, i) => this.keys(t + i * 0.004, m, durSteps, peak, i));
  }

  // Electric piano: a detuned sine pair + a quiet octave partial, soft attack.
  private keys(t: number, midi: number, durSteps: number, peak: number, idx: number) {
    const ctx = this.ctx;
    const f = hz(midi);
    const dur = STEP_S * durSteps;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2100;
    for (const det of [-4, 4]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      o.detune.value = det;
      o.connect(lp);
      o.start(t);
      o.stop(t + dur + 0.7);
    }
    const oct = ctx.createOscillator();
    oct.type = 'sine';
    oct.frequency.value = f * 2;
    const octGain = ctx.createGain();
    octGain.gain.value = 0.22;
    oct.connect(octGain).connect(lp);
    oct.start(t);
    oct.stop(t + dur + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.6);
    const p = ctx.createStereoPanner();
    p.pan.value = idx % 2 === 0 ? -0.22 : 0.22;
    lp.connect(g).connect(p);
    p.connect(this.out);
    g.connect(this.delay);
  }

  // Bell: a bright fundamental with two inharmonic partials and a long tail.
  private bell(t: number, midi: number) {
    const ctx = this.ctx;
    const f = hz(midi);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 5200;
    const mix = ctx.createGain();
    mix.gain.value = 1;
    const partials: readonly (readonly [number, number, number])[] = [
      [1, 0.05, 1.1],
      [2.01, 0.018, 0.6],
      [3.03, 0.009, 0.4],
    ];
    for (const [ratio, peak, decay] of partials) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f * ratio;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      o.connect(g).connect(mix);
      o.start(t);
      o.stop(t + decay + 0.05);
    }
    mix.connect(lp).connect(this.out);
    lp.connect(this.delay);
  }

  // Deep sub bass: a sine fundamental with a warm triangle body.
  private bass(t: number, midi: number, durSteps: number) {
    const ctx = this.ctx;
    const f = hz(midi);
    const dur = STEP_S * durSteps;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = f;
    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.value = f;
    body.detune.value = 4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
    g.gain.setValueAtTime(0.22, Math.max(t + 0.03, t + dur - 0.12));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.06);
    sub.connect(lp);
    body.connect(lp);
    lp.connect(g).connect(this.out);
    sub.start(t);
    body.start(t);
    sub.stop(t + dur + 0.08);
    body.stop(t + dur + 0.08);
  }

  // Air pad: quiet triangle + sine voices, slow swell and release.
  private pad(t: number, chord: readonly number[], dur: number) {
    const ctx = this.ctx;
    chord.forEach((m) => {
      const f = hz(m);
      for (const [type, gainVal, pan] of [
        ['triangle', 0.009, -0.4],
        ['sine', 0.011, 0.4],
      ] as const) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = f;
        const p = ctx.createStereoPanner();
        p.pan.value = pan;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(gainVal, t + 1.3);
        g.gain.setValueAtTime(gainVal, t + dur - 0.3);
        g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.9);
        o.connect(g).connect(p).connect(this.padFilter);
        o.start(t);
        o.stop(t + dur + 1);
      }
    });
  }

  private kick(t: number, peak: number) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.26);
    // A tiny click on top so the soft sub still reads on small speakers.
    const click = ctx.createBufferSource();
    click.buffer = noiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2200;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.0001, t);
    cg.gain.exponentialRampToValueAtTime(0.05, t + 0.002);
    cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.02);
    click.connect(hp).connect(cg).connect(this.out);
    click.start(t, Math.random() * 0.5);
    click.stop(t + 0.03);
  }

  private snare(t: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1600;
    f.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.1, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.21);
    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(185, t);
    body.frequency.exponentialRampToValueAtTime(120, t + 0.09);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, t);
    bg.gain.exponentialRampToValueAtTime(0.085, t + 0.004);
    bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
    body.connect(bg).connect(this.out);
    body.start(t);
    body.stop(t + 0.13);
  }

  private hat(t: number, peak: number, decay: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 7500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + decay + 0.02);
  }

  // Soft rim / ghost tick that keeps the swung groove moving.
  private rim(t: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 2400;
    f.Q.value = 2.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.024, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.05);
  }
}
