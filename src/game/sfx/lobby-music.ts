// ── Lobby music ──────────────────────────────────────────────────────────────
// A straight, tech-house / techno loop at 126 BPM in F minor (8 bars):
//   • a tight four-on-the-floor kick, clap on 2 and 4, crisp 16th hats and
//     offbeat open hats,
//   • a rolling 16th bass line through a resonant low-pass envelope,
//   • offbeat filtered chord stabs over Fm → Db → Ab → Eb,
//   • a machine pluck sequence and rim ticks that enter in the second half,
//   • a low sidechain drone, a noise riser into the loop, a crash and a
//     couple of synth zaps.
// Fully procedural (no audio files), scheduled a little ahead on the
// AudioContext clock so the timing stays steady when the main thread jitters.
// It lives on the menu UI context (UiSoundBank in src/game/audio.ts): it only
// sounds once a user gesture unlocks audio, and its level follows the volume
// sliders (master × SFX).

type Ctx = AudioContext;

const BPM = 126;
const STEP_S = 60 / BPM / 4; // one 16th note
const BARS = 8;
const STEPS = BARS * 16;
const LOOKAHEAD_S = 0.5;

// One chord per bar, in MIDI notes (two bars each): Fm7 → Dbmaj7 → Abmaj7 → Eb.
const CHORDS: readonly (readonly number[])[] = [
  [53, 56, 60, 63],
  [53, 56, 60, 63],
  [49, 53, 56, 60],
  [49, 53, 56, 60],
  [56, 60, 63, 68],
  [56, 60, 63, 68],
  [51, 55, 58, 63],
  [51, 55, 58, 63],
];
// Bass roots (F2, Db2, Ab2, Eb2) — the same chord roots, one octave down.
const BASS = [41, 41, 37, 37, 44, 44, 39, 39];
// Rolling bass line per 16-step bar: semitone offset from the bar's root.
const BASS_PAT: readonly number[] = [0, 0, 12, 0, 0, 12, 0, 0, 7, 0, 12, 0, 0, 12, 0, 7];
// Offbeat chord-stab steps in a bar.
const STAB_STEPS: readonly number[] = [3, 6, 11, 14];
// Machine pluck sequence: an index into the bar's chord (-1 = rest).
const ARP: readonly number[] = [0, -1, 2, -1, 3, -1, 2, 1, -1, 2, -1, 3, 1, -1, 2, 3];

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
  private readonly droneFilter: BiquadFilterNode;
  private readonly delay: DelayNode;
  private lfo: OscillatorNode | null = null;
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

    // Sidechain bus: bass, stabs, plucks and the drone duck under each kick.
    this.duck = ctx.createGain();
    this.duck.connect(this.out);

    // Low-pass for the drone; a slow LFO keeps it moving.
    this.droneFilter = ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = 520;
    this.droneFilter.Q.value = 1.2;
    this.droneFilter.connect(this.duck);

    // Dotted-8th echo for the stabs and plucks, spread left / right.
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = STEP_S * 3;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.32;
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
      lfo.frequency.value = 0.16;
      const depth = this.ctx.createGain();
      depth.gain.value = 220;
      lfo.connect(depth).connect(this.droneFilter.frequency);
      lfo.start();
      this.lfo = lfo;
    }
    this.fade = 1;
    this.applyGain();
    this.step = 0;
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
    // Sidechain pump on every kick: bass, stabs, plucks and drone dip.
    if (s % 4 === 0) {
      this.duck.gain.setValueAtTime(0.38, t);
      this.duck.gain.linearRampToValueAtTime(1, t + 0.22);
    }
    // Kick on every beat, clap on 2 and 4.
    if (s % 4 === 0) this.kick(t);
    if (s === 4 || s === 12) this.clap(t);
    // Crisp hats: 16ths, open hat on every offbeat 8th.
    if (s % 4 === 2) this.hat(t, 0.048, 0.09);
    else this.hat(t, s % 2 === 0 ? 0.026 : 0.013, 0.032);
    // Rims keep the off-grid ticking in the second half.
    if (secondHalf && (s === 7 || s === 15)) this.rim(t);
    // Rolling bass.
    this.bass(t, BASS[bar] + BASS_PAT[s], STEP_S * 0.62);
    // Offbeat chord stabs.
    if (STAB_STEPS.includes(s)) this.stab(t, CHORDS[bar]);
    // Machine pluck sequence enters in the second half.
    if (secondHalf) {
      const pick = ARP[s];
      if (pick >= 0) this.pluck(t, CHORDS[bar][pick] + 12, s % 2 === 0 ? -0.35 : 0.35);
    }
    // Loop furniture: drone every bar, FX at the edges, synth zaps at phrase ends.
    if (s === 0) {
      this.drone(t, CHORDS[bar][0], STEP_S * 16);
      if (bar === 0) this.crash(t);
      if (bar === BARS - 1) this.riser(t, STEP_S * 16);
    }
    if (s === 14 && (bar === 3 || bar === 7)) this.zap(t, bar === 7 ? 0.4 : -0.4);
  }

  // Tight tech-house kick: fast pitch drop, short body, bright click.
  private kick(t: number) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(165, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.1);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.4, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.24);
    const click = ctx.createBufferSource();
    click.buffer = noiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3000;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.0001, t);
    cg.gain.exponentialRampToValueAtTime(0.075, t + 0.002);
    cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.016);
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
      f.frequency.value = 1650;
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

  private hat(t: number, peak: number, decay: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 8000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + decay + 0.02);
  }

  // Metallic off-grid rim tick.
  private rim(t: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 3200;
    f.Q.value = 4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.035, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.032);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.05);
  }

  // Rolling bass: saw + square through a resonant low-pass envelope.
  private bass(t: number, midi: number, dur: number) {
    const ctx = this.ctx;
    const f = hz(midi);
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.value = f;
    const sq = ctx.createOscillator();
    sq.type = 'square';
    sq.frequency.value = f;
    sq.detune.value = 4;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 7;
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(170, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    saw.connect(lp);
    sq.connect(lp);
    lp.connect(g).connect(this.duck);
    saw.start(t);
    sq.start(t);
    saw.stop(t + dur + 0.02);
    sq.stop(t + dur + 0.02);
  }

  // Short filtered chord stab, spread across the stereo field.
  private stab(t: number, chord: readonly number[]) {
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 4;
    lp.frequency.setValueAtTime(1800, t);
    lp.frequency.exponentialRampToValueAtTime(480, t + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.032, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
    chord.forEach((m, i) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz(m);
      o.detune.value = i % 2 === 0 ? -5 : 5;
      const p = ctx.createStereoPanner();
      p.pan.value = i % 2 === 0 ? -0.3 : 0.3;
      o.connect(p).connect(lp);
      o.start(t);
      o.stop(t + 0.2);
    });
    lp.connect(g);
    g.connect(this.duck);
    g.connect(this.delay);
  }

  // Short square pluck for the 16th machine sequence.
  private pluck(t: number, midi: number, pan: number) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = hz(midi);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3600, t);
    lp.frequency.exponentialRampToValueAtTime(1100, t + 0.08);
    lp.Q.value = 2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.04, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    o.connect(lp).connect(g);
    g.connect(p).connect(this.duck);
    g.connect(this.delay);
    o.start(t);
    o.stop(t + 0.12);
  }

  // Low drone under the groove: two detuned saws through a slow filter.
  private drone(t: number, midi: number, dur: number) {
    const ctx = this.ctx;
    const f = hz(midi);
    for (const [det, pan] of [[-6, -0.3], [6, 0.3]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = det;
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.016, t + 0.4);
      g.gain.setValueAtTime(0.016, t + dur - 0.3);
      g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.35);
      o.connect(g).connect(p).connect(this.droneFilter);
      o.start(t);
      o.stop(t + dur + 0.4);
    }
  }

  // Tech "zap": a fast falling sine blip at a phrase edge.
  private zap(t: number, pan: number) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(2600, t);
    o.frequency.exponentialRampToValueAtTime(600, t + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.04, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    o.connect(g).connect(p).connect(this.out);
    o.start(t);
    o.stop(t + 0.17);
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
