// ── Lobby music ──────────────────────────────────────────────────────────────
// A driving synthwave loop for the menu at 108 BPM over eight bars:
//   • wide detuned saw pads through a slow-moving low-pass (Am7 → Fmaj7 → C → G → E),
//   • a pumping resonant bass, four-on-the-floor kick, clap-snare, hats and a
//     tom fill into the loop point,
//   • a stereo plucked arpeggio and a saw lead hook, both through a tempo echo,
//   • sidechain ducking on every beat so the pads and hooks breathe,
//   • a noise riser into the last bar and a crash on the downbeat.
// Fully procedural (no audio files), scheduled a little ahead on the
// AudioContext clock so the timing stays steady when the main thread jitters.
// It lives on the menu UI context (UiSoundBank in src/game/audio.ts): it only
// sounds once a user gesture unlocks audio, and its level follows the volume
// sliders (master × SFX).

type Ctx = AudioContext;

const BPM = 108;
const STEP_S = 60 / BPM / 4; // one 16th note
const BARS = 8;
const STEPS = BARS * 16;
const LOOKAHEAD_S = 0.5;

// One chord per bar, in MIDI notes: Am7 (2 bars) → Fmaj7 (2) → C (2) → G (1) →
// E (1), the last bar pulling back into the loop.
const CHORDS: readonly (readonly number[])[] = [
  [57, 60, 64, 67],
  [57, 60, 64, 67],
  [53, 57, 60, 64],
  [53, 57, 60, 64],
  [55, 60, 64, 67],
  [55, 60, 64, 67],
  [55, 59, 62, 67],
  [52, 56, 59, 64],
];
const BASS = [33, 33, 29, 29, 36, 36, 31, 28];
// Bass line per 16-step bar: semitone offset from the bar's root (-1 = rest).
const BASS_PAT: readonly number[] = [0, -1, 0, 0, -1, 0, 12, 0, 0, -1, 0, 0, 7, -1, 12, -1];
// One bar of arpeggio picks: an index into the bar's chord (-1 = rest).
const ARP: readonly number[] = [0, 2, 1, 3, 2, -1, 3, 1, 0, 2, 3, -1, 1, 3, 2, -1];
// Lead hook: four two-bar phrases, each as [step in the phrase, MIDI note,
// length in 16ths]. A minor pentatonic over the chord changes.
type LeadNote = readonly [number, number, number];
const LEAD: readonly (readonly LeadNote[])[] = [
  [[0, 69, 3], [4, 72, 2], [6, 76, 4], [12, 74, 2], [14, 72, 4], [20, 69, 3], [24, 67, 2], [26, 69, 5]],
  [[0, 72, 3], [4, 77, 3], [8, 76, 2], [10, 72, 4], [16, 69, 3], [20, 72, 2], [22, 74, 4], [26, 72, 4]],
  [[0, 76, 3], [4, 79, 3], [8, 76, 2], [10, 72, 4], [16, 74, 3], [20, 76, 2], [22, 72, 4], [26, 67, 4]],
  [[0, 79, 3], [4, 74, 3], [6, 71, 3], [10, 74, 4], [16, 76, 3], [20, 80, 3], [24, 78, 2], [26, 76, 5]],
];

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

// One second of white noise per context, shared by hats, snare, crash and riser.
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
  private readonly padFilter: BiquadFilterNode;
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

    // Sidechained bus: pads, arpeggio and lead run through it; the kick pumps it.
    this.duck = ctx.createGain();
    this.duck.connect(this.out);

    // One shared low-pass keeps the saw pads soft; a slow LFO sweeps it open.
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 1100;
    this.padFilter.Q.value = 0.7;
    this.padFilter.connect(this.duck);

    // Tempo echo for the plucks and lead: one feedback delay, then left / right
    // wet pairs so the repeats spread across the stereo field.
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = STEP_S * 3;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.34;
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
      lfo.frequency.value = 0.14;
      const depth = this.ctx.createGain();
      depth.gain.value = 380;
      lfo.connect(depth).connect(this.padFilter.frequency);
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
    // Sidechain pump on every beat: pads, arp and lead dip and swell back.
    if (s % 4 === 0) {
      this.duck.gain.setValueAtTime(0.42, t);
      this.duck.gain.linearRampToValueAtTime(1, t + 0.3);
    }
    if (s === 0) {
      this.pad(t, CHORDS[bar], STEP_S * 16);
      if (bar === 0) this.crash(t);
      if (bar === BARS - 1) this.riser(t, STEP_S * 16);
      if (bar % 2 === 0) this.scheduleLead(bar / 2, t);
    }
    const bassOff = BASS_PAT[s];
    if (bassOff >= 0) this.bass(t, BASS[bar] + bassOff, STEP_S * 0.85);
    const pick = ARP[s];
    if (pick >= 0) this.pluck(t, CHORDS[bar][pick] + 12, s % 2 === 0 ? -0.45 : 0.45);
    // Drums: four-on-the-floor kick, clap-snare on 2 and 4, open / closed hats,
    // a ghost kick and a tom fill into the loop point.
    if (s % 4 === 0) this.kick(t, s === 0 ? 0.34 : 0.28);
    else if (s === 14 && bar % 2 === 1) this.kick(t, 0.2);
    if (s === 4 || s === 12) this.snare(t);
    if (s % 4 === 2) this.hat(t, 0.045, 0.11);
    else this.hat(t, s % 2 === 0 ? 0.03 : 0.017, 0.035);
    if (bar === BARS - 1 && s >= 12) this.tom(t, 165 - (s - 12) * 18);
  }

  private scheduleLead(phrase: number, t0: number) {
    for (const [at, midi, len] of LEAD[phrase]) {
      this.lead(t0 + at * STEP_S, midi, len * STEP_S);
    }
  }

  private pad(t: number, chord: readonly number[], dur: number) {
    const ctx = this.ctx;
    chord.forEach((m, i) => {
      const f = hz(m);
      for (const det of [-8, 8]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = det;
        const p = ctx.createStereoPanner();
        p.pan.value = det < 0 ? -0.4 : 0.4;
        const g = ctx.createGain();
        const peak = 0.016 + i * 0.001;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(peak, t + 0.5);
        g.gain.setValueAtTime(peak, t + dur - 0.3);
        g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.4);
        o.connect(g).connect(p).connect(this.padFilter);
        o.start(t);
        o.stop(t + dur + 0.5);
      }
    });
  }

  private bass(t: number, midi: number, dur: number) {
    const ctx = this.ctx;
    const f = hz(midi);
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.value = f;
    const sq = ctx.createOscillator();
    sq.type = 'square';
    sq.frequency.value = f;
    sq.detune.value = 5;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 5;
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(190, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    saw.connect(lp);
    sq.connect(lp);
    lp.connect(g).connect(this.out);
    saw.start(t);
    sq.start(t);
    saw.stop(t + dur + 0.02);
    sq.stop(t + dur + 0.02);
  }

  private pluck(t: number, midi: number, pan: number) {
    const ctx = this.ctx;
    const f = hz(midi);
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.value = f;
    const tri = ctx.createOscillator();
    tri.type = 'triangle';
    tri.frequency.value = f;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 2;
    lp.frequency.setValueAtTime(3200, t);
    lp.frequency.exponentialRampToValueAtTime(900, t + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.045, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    saw.connect(lp);
    tri.connect(lp);
    lp.connect(g);
    g.connect(p).connect(this.duck);
    g.connect(this.delay);
    saw.start(t);
    tri.start(t);
    saw.stop(t + 0.25);
    tri.stop(t + 0.25);
  }

  private lead(t: number, midi: number, dur: number) {
    const ctx = this.ctx;
    const f = hz(midi);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 1.4;
    lp.frequency.value = 2600;
    const mix = ctx.createGain();
    mix.gain.value = 1;
    for (const [det, pan] of [[-6, -0.25], [6, 0.25]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = det;
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      o.connect(p).connect(lp);
      o.start(t);
      o.stop(t + dur + 0.2);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 0.02);
    g.gain.setValueAtTime(0.06, Math.max(t + 0.03, t + dur - 0.04));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.12);
    lp.connect(g);
    g.connect(mix).connect(this.duck);
    g.connect(this.delay);
  }

  private kick(t: number, peak: number) {
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.14);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.24);
  }

  private snare(t: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1800;
    f.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.1, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.16);
    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(190, t);
    body.frequency.exponentialRampToValueAtTime(140, t + 0.08);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, t);
    bg.gain.exponentialRampToValueAtTime(0.08, t + 0.004);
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
    f.frequency.value = 6800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + decay + 0.02);
  }

  private tom(t: number, freq: number) {
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.55, t + 0.14);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.18);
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
    g.gain.exponentialRampToValueAtTime(0.075, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.4);
    src.stop(t + 1.55);
  }

  private riser(t: number, dur: number) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx);
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.6;
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(5500, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.055, t + dur);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.04);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.4);
    src.stop(t + dur + 0.06);
  }
}
