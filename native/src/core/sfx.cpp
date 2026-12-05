// The native client's procedural sound bank: a CPU port of the browser
// client's WebAudio synth (src/game/sfx/weapon-sfx.ts, movement-sfx.ts and
// engine.ts). Every effect is built from the same oscillators, filtered noise,
// envelopes and layer levels as the web version, so a shot, a footfall or a
// frag burst sounds like the one on the site — with no audio files at all.
#include "sfx.h"

#include <cmath>
#include <cstddef>
#include <vector>

namespace lined {
namespace {

constexpr float kTwoPi = 6.28318530718f;
constexpr int kMaxLayers = 24;

// ── random ──────────────────────────────────────────────────────────────────
// xorshift32, like the web bank's PRNG: no two bursts are identical, and the
// mixer stays deterministic enough to test.
struct Rng {
  unsigned int s = 0x9e3779b9u;
  float unit() {
    s ^= s << 13;
    s ^= s >> 17;
    s ^= s << 5;
    return static_cast<float>(s >> 8) * (1.0f / 16777216.0f);
  }
  float bipolar() { return unit() * 2.0f - 1.0f; }
  float range(float a, float b) { return a + (b - a) * unit(); }
  float vary(float x, float frac) { return x * (1.0f + (unit() * 2.0f - 1.0f) * frac); }
};

// ── biquad ──────────────────────────────────────────────────────────────────
enum class Filt : unsigned char { None, Low, Band, High };

struct Biquad {
  float b0 = 1.0f, b1 = 0.0f, b2 = 0.0f, a1 = 0.0f, a2 = 0.0f;
  float z1 = 0.0f, z2 = 0.0f;

  void set(Filt type, float hz, float q, float sr) {
    const float f = clampf(hz, 20.0f, sr * 0.45f);
    const float w = kTwoPi * f / sr;
    const float cs = std::cos(w);
    const float sn = std::sin(w);
    const float alpha = sn / (2.0f * std::fmax(0.1f, q));
    float B0 = 1.0f, B1 = 0.0f, B2 = 0.0f;
    const float A0 = 1.0f + alpha;
    const float A1 = -2.0f * cs;
    const float A2 = 1.0f - alpha;
    if (type == Filt::Low) {
      B0 = (1.0f - cs) * 0.5f;
      B1 = 1.0f - cs;
      B2 = B0;
    } else if (type == Filt::Band) {
      B0 = alpha;
      B1 = 0.0f;
      B2 = -alpha;
    } else { // high
      B0 = (1.0f + cs) * 0.5f;
      B1 = -(1.0f + cs);
      B2 = B0;
    }
    b0 = B0 / A0;
    b1 = B1 / A0;
    b2 = B2 / A0;
    a1 = A1 / A0;
    a2 = A2 / A0;
  }

  float process(float x) {
    const float y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    return y;
  }
};

// ── one synthesis layer ─────────────────────────────────────────────────────
enum class Wave : unsigned char { Sine, Triangle, Saw, Square, White, Pink, Brown };

struct Layer {
  Wave wave = Wave::Sine;
  Filt filt = Filt::None;
  float f0 = 440.0f;  // oscillator pitch, or the noise is unpitched
  float f1 = 440.0f;
  float glide = 0.0f; // seconds to slide f0 → f1
  float c0 = 1000.0f; // filter cutoff start
  float c1 = 1000.0f;
  float glideC = 0.0f;
  float q = 0.7071f;
  float peak = 1.0f;
  float attack = 0.001f;
  float decay = 0.1f;
  float delay = 0.0f;
  float pan = 0.0f;

  // Render state.
  float phase = 0.0f;
  Biquad bq;
  int coefTicks = 0;
  float pink[7] = {};
  float brown = 0.0f;
  float brownDc = 0.0f;

  float endTime() const { return delay + attack + decay; }

  float render(float sr, float t, Rng& rng) {
    if (t < delay) return 0.0f;
    const float el = t - delay;
    if (el > attack + decay) return 0.0f;

    float src = 0.0f;
    if (wave == Wave::White) {
      src = rng.bipolar();
    } else if (wave == Wave::Pink) {
      // Paul Kellet's refined pink filter (same as the web NoiseBank).
      const float w = rng.bipolar();
      pink[0] = 0.99886f * pink[0] + w * 0.0555179f;
      pink[1] = 0.99332f * pink[1] + w * 0.0750759f;
      pink[2] = 0.96900f * pink[2] + w * 0.1538520f;
      pink[3] = 0.86650f * pink[3] + w * 0.3104856f;
      pink[4] = 0.55000f * pink[4] + w * 0.5329522f;
      pink[5] = -0.7616f * pink[5] - w * 0.0168980f;
      src = pink[0] + pink[1] + pink[2] + pink[3] + pink[4] + pink[5] + pink[6] + w * 0.5362f;
      pink[6] = w * 0.115926f;
    } else if (wave == Wave::Brown) {
      brown = (brown + 0.02f * rng.bipolar()) / 1.02f;
      brownDc += (brown - brownDc) * 0.0005f;
      src = brown - brownDc;
    } else {
      float f = f0;
      if (glide > 0.0f) f = el < glide ? f0 * std::pow(f1 / f0, el / glide) : f1;
      phase += f / sr;
      if (phase >= 1.0f) phase -= std::floor(phase);
      switch (wave) {
        case Wave::Sine: src = std::sin(kTwoPi * phase); break;
        case Wave::Triangle:
          src = 2.0f * std::fabs(2.0f * (phase - std::floor(phase + 0.5f))) - 1.0f;
          break;
        case Wave::Saw: src = 2.0f * (phase - std::floor(phase + 0.5f)); break;
        default: src = phase < 0.5f ? 1.0f : -1.0f; break;
      }
    }

    if (filt != Filt::None) {
      // Recompute the coefficients every 16 samples, not every sample: a glide
      // still tracks smoothly and the sin()/cos() cost stays small.
      if (coefTicks <= 0) {
        float c = c0;
        if (glideC > 0.0f) c = el < glideC ? c0 * std::pow(c1 / c0, el / glideC) : c1;
        bq.set(filt, c, q, sr);
        coefTicks = 16;
      }
      --coefTicks;
      src = bq.process(src);
    }

    // Linear attack, then the web's exponential decay (-60 dB after `decay`).
    const float a = std::fmax(attack, 0.0005f);
    const float tau = std::fmax(decay, 0.001f) / 6.9f;
    const float env = el < a ? peak * (el / a) : peak * std::exp(-(el - a) / tau);
    return src * env;
  }
};

// ── a voice: one sound event, a handful of layers ───────────────────────────
struct Voice {
  Layer layers[kMaxLayers];
  int layerCount = 0;
  float layerGain[kMaxLayers][2] = {}; // equal-power pan per layer
  float gain = 1.0f;
  float pan = 0.0f;
  float send = 0.0f;
  float t = 0.0f;
  float end = 0.0f;
  float postF = 20000.0f; // distance air absorption (one-pole low-pass)
  float lpL = 0.0f;
  float lpR = 0.0f;
  float fade = 1.0f;
  bool killing = false;
  bool dead = false;
  float order = 0.0f;
  int cat = 0;

  Layer& add(Wave wave, float peak, float attack, float decay) {
    Layer& l = layers[layerCount < kMaxLayers ? layerCount : kMaxLayers - 1];
    if (layerCount < kMaxLayers) ++layerCount;
    l = Layer{};
    l.wave = wave;
    l.peak = peak;
    l.attack = attack;
    l.decay = decay;
    if (l.endTime() > end) end = l.endTime();
    return l;
  }

  // Freeze the per-layer pan gains and the voice's lifetime once every layer
  // exists (delays are set after add(), so this cannot be done there).
  void finishPan() {
    for (int i = 0; i < layerCount; ++i) {
      const float p = clampf(layers[i].pan + pan, -1.0f, 1.0f);
      const float ang = (p + 1.0f) * 0.25f * kTwoPi * 0.5f;
      layerGain[i][0] = std::cos(ang);
      layerGain[i][1] = std::sin(ang);
    }
    end = 0.0f;
    for (int i = 0; i < layerCount; ++i) end = std::fmax(end, layers[i].endTime());
    end += 0.03f;
  }
};

// ── reverb ──────────────────────────────────────────────────────────────────
// A light Schroeder room: four combs and two allpasses per ear. The web client
// generates an impulse response per map; one generic, fairly short room is the
// native equivalent and keeps the code asset-free.
struct Comb {
  std::vector<float> buf;
  size_t i = 0;
  float store = 0.0f;
  float process(float x) {
    const float y = buf[i];
    store = y * 0.72f + store * 0.28f;
    buf[i] = x + store * 0.80f;
    if (++i == buf.size()) i = 0;
    return y;
  }
};

struct Allpass {
  std::vector<float> buf;
  size_t i = 0;
  float process(float x) {
    const float y = buf[i];
    buf[i] = x + y * 0.5f;
    if (++i == buf.size()) i = 0;
    return y - x;
  }
};

struct Room {
  Comb comb[2][4];
  Allpass ap[2][2];

  Room() = default;
  void init(int sr) {
    static const int kComb[4] = {1116, 1188, 1277, 1356};
    static const int kAp[2] = {556, 441};
    const float scale = static_cast<float>(sr) / 44100.0f;
    for (int ch = 0; ch < 2; ++ch) {
      for (int i = 0; i < 4; ++i) {
        const int n = static_cast<int>(static_cast<float>(kComb[i] + ch * 23) * scale) + 1;
        comb[ch][i].buf.assign(static_cast<size_t>(n), 0.0f);
        comb[ch][i].i = 0;
      }
      for (int i = 0; i < 2; ++i) {
        const int n = static_cast<int>(static_cast<float>(kAp[i] + ch * 31) * scale) + 1;
        ap[ch][i].buf.assign(static_cast<size_t>(n), 0.0f);
        ap[ch][i].i = 0;
      }
    }
  }

  float process(int ch, float x) {
    float acc = 0.0f;
    for (int i = 0; i < 4; ++i) acc += comb[ch][i].process(x);
    acc *= 0.25f;
    acc = ap[ch][0].process(acc);
    acc = ap[ch][1].process(acc);
    return acc;
  }
};

// ── spatial profiles (engine.ts) ────────────────────────────────────────────
struct Spatial {
  float ref;
  float rolloff;
  float max;
  float send;
};
constexpr Spatial kRail3D = {6.0f, 0.85f, 140.0f, 0.38f};
constexpr Spatial kGib3D = {5.0f, 1.2f, 70.0f, 0.3f};
constexpr Spatial kStep3D = {2.5f, 1.5f, 30.0f, 0.08f};
constexpr Spatial kMove3D = {3.0f, 1.3f, 45.0f, 0.15f};

// Surfaces: the web picks a SurfaceProfile per map; the native arenas are all
// concrete/steel, so one mid profile drives the same footstep recipe.
struct Surface {
  float thump = 88.0f;
  float body = 950.0f;
  float click = 2400.0f;
  float grit = 0.55f;
};
constexpr Surface kSurface;

int capFor(int cat) {
  // self, local, hud, rail, impact, remote — engine.ts CAPS
  static const int kCaps[6] = {3, 7, 5, 5, 5, 8};
  return kCaps[cat < 0 || cat > 5 ? 1 : cat];
}

} // namespace

// ────────────────────────────────────────────────────────────────────────────
// Impl
// ────────────────────────────────────────────────────────────────────────────

struct SfxMixer::Impl {
  enum Cat { Self = 0, Local, Hud, Rail, Impact, Remote };

  float sr = 48000.0f;
  Vec3 listener;
  float yaw = 0.0f;
  std::vector<Voice> voices;
  Room room;
  Rng rng;
  float clock = 0.0f;
  float orderCounter = 0.0f;
  int stepSide = 1;
  float lastHup = -99.0f;
  float lastRemoteHup = -99.0f;

  explicit Impl(int rate) {
    sr = rate > 0 ? static_cast<float>(rate) : 48000.0f;
    voices.reserve(48);
    room.init(static_cast<int>(sr));
  }

  // ── voice bookkeeping ─────────────────────────────────────────────────────
  Voice* acquire(int cat) {
    int n = 0;
    Voice* oldest = nullptr;
    for (Voice& v : voices) {
      if (v.dead || v.killing) continue; // fading voices are on their way out
      if (v.cat != cat) continue;
      ++n;
      if (!oldest || v.order < oldest->order) oldest = &v;
    }
    if (n >= capFor(cat) && oldest) oldest->killing = true; // 12 ms fade, like the web pool

    Voice* slot = nullptr;
    for (Voice& v : voices) {
      if (v.dead || v.layerCount == 0) {
        slot = &v;
        break;
      }
    }
    if (!slot) { // reuse a slot that is already fading out
      for (Voice& v : voices) {
        if (v.killing) {
          slot = &v;
          break;
        }
      }
    }
    if (!slot && voices.size() < 48) {
      voices.emplace_back();
      slot = &voices.back();
    }
    if (!slot) {
      // Every slot is busy: steal the oldest in this category.
      float best = 1e30f;
      for (Voice& v : voices) {
        if (v.cat == cat && v.order < best) {
          best = v.order;
          slot = &v;
        }
      }
    }
    if (!slot) slot = &voices[0];
    *slot = Voice{};
    slot->cat = cat;
    slot->order = orderCounter++;
    return slot;
  }

  void spatial(Voice& v, Vec3 pos, const Spatial& s) {
    const Vec3 d = pos - listener;
    const float dist = length(d);
    if (!(dist <= s.max)) { // also culls NaN positions
      v.dead = true;
      return;
    }
    const float g = dist <= s.ref ? 1.0f : s.ref / (s.ref + s.rolloff * (dist - s.ref));
    v.gain *= g;
    v.postF = clampf(19000.0f * std::exp(-dist / 24.0f), 1100.0f, 19000.0f);
    if (dist > 0.05f) {
      const Vec3 right = {std::cos(yaw), 0.0f, -std::sin(yaw)};
      v.pan = clampf(dot(d, right) / dist, -1.0f, 1.0f) * 0.8f;
      v.finishPan(); // re-freeze the layer gains with the spatial pan
    }
    v.send = s.send;
  }

  // ── weapon synthesis (weapon-sfx.ts) ──────────────────────────────────────
  void buildRail(Voice& v, bool wide, bool full) {
    // 1. Thump + body.
    {
      Layer& o = v.add(Wave::Sine, full ? 0.7f : 0.3f, 0.002f, 0.3f);
      o.f0 = 120.0f;
      o.f1 = 36.0f;
      o.glide = 0.17f;
      Layer& t = v.add(Wave::Triangle, full ? 0.6f : 0.3f, 0.001f, 0.16f);
      t.f0 = 230.0f;
      t.f1 = 72.0f;
      t.glide = 0.09f;
      Layer& n = v.add(Wave::Pink, full ? 2.2f : 1.0f, 0.002f, 0.17f);
      n.filt = Filt::Band;
      n.c0 = n.c1 = 280.0f;
      n.q = 0.9f;
    }
    // 2. Crack + sizzle (one white source, two bands).
    {
      Layer& c = v.add(Wave::White, full ? 1.5f : 1.9f, 0.0008f, 0.085f);
      c.filt = Filt::High;
      c.c0 = c.c1 = 1900.0f;
      Layer& s = v.add(Wave::White, full ? 1.3f : 1.1f, 0.004f, full ? 0.6f : 0.3f);
      s.delay = 0.003f;
      s.filt = Filt::Band;
      s.c0 = s.c1 = 5400.0f;
      s.q = 1.2f;
      if (full) { // the mains-like square that chops the hiss
        Layer& buzz = v.add(Wave::Square, 0.35f, 0.004f, 0.52f);
        buzz.delay = 0.003f;
        buzz.f0 = buzz.f1 = 96.0f;
        buzz.filt = Filt::Band;
        buzz.c0 = buzz.c1 = 5400.0f;
        buzz.q = 1.2f;
      }
    }
    // 3. Zap.
    {
      Layer& z = v.add(Wave::Saw, 0.3f, 0.001f, 0.2f);
      z.f0 = 2700.0f;
      z.f1 = 170.0f;
      z.glide = 0.17f;
      z.filt = Filt::Low;
      z.c0 = z.c1 = 6500.0f;
      z.q = 0.9f;
    }
    // 4. Ring / whine tail.
    {
      const float base = rng.vary(1760.0f, 0.012f);
      struct Partial {
        float ratio, amp, decay;
      };
      static constexpr Partial kFull[5] = {
          {1.0f, 0.16f, 1.15f}, {1.0036f, 0.16f, 1.15f}, {2.76f, 0.07f, 0.5f},
          {5.4f, 0.03f, 0.26f}, {0.5f, 0.08f, 0.7f}};
      static constexpr Partial kThin[2] = {{1.0f, 0.17f, 0.85f}, {2.76f, 0.05f, 0.35f}};
      const Partial* list = full ? kFull : kThin;
      const int count = full ? 5 : 2;
      for (int i = 0; i < count; ++i) {
        const float f = base * list[i].ratio;
        Layer& r = v.add(Wave::Sine, list[i].amp, 0.012f, list[i].decay);
        r.delay = 0.004f;
        r.f0 = f;
        r.f1 = f * 0.955f;
        r.glide = list[i].decay;
        if (wide && i < 2) r.pan = (i == 0) ? -0.6f : 0.6f;
      }
    }
    // 5. Slug air (local only).
    if (full) {
      Layer& a = v.add(Wave::White, 0.35f, 0.02f, 0.36f);
      a.delay = 0.01f;
      a.filt = Filt::Band;
      a.c0 = 5000.0f;
      a.c1 = 650.0f;
      a.glideC = 0.34f;
      a.q = 1.1f;
    }
    v.finishPan();
  }

  void buildHitTick(Voice& v, bool headshot) {
    {
      Layer& c = v.add(Wave::White, 0.8f, 0.0003f, 0.012f);
      c.filt = Filt::High;
      c.c0 = c.c1 = 3500.0f;
    }
    auto tick = [&](float at, float f, float amp) {
      Layer& o = v.add(Wave::Square, amp, 0.0008f, 0.085f);
      o.delay = at;
      o.f0 = f;
      o.f1 = f * 0.97f;
      o.glide = 0.07f;
      o.filt = Filt::Low;
      o.c0 = o.c1 = 7500.0f;
      o.q = 0.7f;
      Layer& s = v.add(Wave::Sine, amp * 0.5f, 0.0005f, 0.05f);
      s.delay = at;
      s.f0 = s.f1 = f * 2.0f;
    };
    if (headshot) {
      tick(0.0f, 2350.0f, 0.6f);
      tick(0.052f, 3140.0f, 0.5f);
    } else {
      tick(0.0f, 1780.0f, 0.72f);
    }
    v.finishPan();
  }

  void buildGib(Voice& v, bool headshot, bool full) {
    Layer& w = v.add(Wave::Pink, 0.8f, 0.002f, 0.4f);
    w.filt = Filt::Low;
    w.c0 = 2600.0f;
    w.c1 = 180.0f;
    w.glideC = 0.36f;
    w.q = 1.3f;
    if (full) {
      Layer& s = v.add(Wave::Pink, 1.3f, 0.004f, 0.26f);
      s.delay = 0.01f;
      s.filt = Filt::Band;
      s.c0 = s.c1 = 850.0f;
      s.q = 4.0f;
    }
    Layer& th = v.add(Wave::Sine, 0.35f, 0.002f, 0.26f);
    th.f0 = 104.0f;
    th.f1 = 40.0f;
    th.glide = 0.2f;
    const int chunks = full ? 3 : 1;
    for (int i = 0; i < chunks; ++i) {
      Layer& c = v.add(Wave::Pink, rng.range(1.5f, 2.2f), 0.001f, 0.05f);
      c.delay = rng.range(0.03f, 0.2f);
      c.filt = Filt::Band;
      c.c0 = c.c1 = rng.range(500.0f, 1600.0f);
      c.q = 5.0f;
    }
    if (headshot) {
      Layer& c = v.add(Wave::White, 0.7f, 0.0005f, 0.035f);
      c.filt = Filt::High;
      c.c0 = c.c1 = 4000.0f;
      Layer& p = v.add(Wave::Sine, 0.14f, 0.001f, 0.3f);
      p.delay = 0.002f;
      p.f0 = p.f1 = 2640.0f;
    }
    v.finishPan();
  }

  void buildDeath(Voice& v) {
    Layer& o = v.add(Wave::Sine, 0.42f, 0.003f, 0.6f);
    o.f0 = 74.0f;
    o.f1 = 28.0f;
    o.glide = 0.5f;
    Layer& n = v.add(Wave::Pink, 0.75f, 0.004f, 0.7f);
    n.filt = Filt::Low;
    n.c0 = 700.0f;
    n.c1 = 110.0f;
    n.glideC = 0.6f;
    n.q = 0.9f;
    Layer& b = v.add(Wave::Pink, 1.2f, 0.002f, 0.18f);
    b.filt = Filt::Band;
    b.c0 = b.c1 = 900.0f;
    Layer& s = v.add(Wave::Saw, 0.3f, 0.01f, 0.6f);
    s.f0 = 520.0f;
    s.f1 = 90.0f;
    s.glide = 0.55f;
    s.filt = Filt::Low;
    s.c0 = s.c1 = 1400.0f;
    v.finishPan();
  }

  void buildExplosion(Voice& v) {
    // The frag's body burst (the web's grenade plays the kill/gib sound) plus a
    // low blast layer so a grenade reads as an explosion, not a body.
    buildGib(v, false, true);
    Layer& boom = v.add(Wave::Sine, 0.9f, 0.003f, 0.7f);
    boom.f0 = 60.0f;
    boom.f1 = 28.0f;
    boom.glide = 0.5f;
    Layer& blast = v.add(Wave::Pink, 1.6f, 0.002f, 0.7f);
    blast.filt = Filt::Low;
    blast.c0 = 3000.0f;
    blast.c1 = 120.0f;
    blast.glideC = 0.5f;
    blast.q = 1.1f;
    Layer& crack = v.add(Wave::White, 0.9f, 0.002f, 0.25f);
    crack.filt = Filt::Band;
    crack.c0 = crack.c1 = 1200.0f;
    crack.q = 0.8f;
    v.finishPan();
  }

  // ── movement synthesis (movement-sfx.ts) ──────────────────────────────────
  void addStep(Voice& v, float speed01) {
    const float k = clampf(speed01, 0.0f, 1.0f);
    Layer& p = v.add(Wave::Pink, 1.0f + 0.35f * k, 0.003f, rng.vary(0.09f, 0.2f));
    p.delay = rng.range(0.0f, 0.006f);
    p.filt = Filt::Low;
    p.c0 = p.c1 = rng.vary(kSurface.body, 0.18f);
    p.q = 0.8f;
    Layer& c = v.add(Wave::White, 1.8f * kSurface.grit, 0.0006f, 0.025f);
    c.filt = Filt::Band;
    c.c0 = c.c1 = rng.vary(kSurface.click, 0.2f);
    c.q = 1.6f;
    const float f = rng.vary(kSurface.thump, 0.1f);
    Layer& t = v.add(Wave::Sine, 0.2f + 0.1f * k, 0.002f, 0.07f);
    t.f0 = f;
    t.f1 = f * 0.6f;
    t.glide = 0.06f;
    v.finishPan();
  }

  void addJump(Voice& v, bool hup) {
    Layer& p = v.add(Wave::Pink, 0.8f, 0.002f, 0.06f);
    p.filt = Filt::Low;
    p.c0 = p.c1 = kSurface.body * 1.2f;
    p.q = 0.8f;
    Layer& w = v.add(Wave::Pink, 0.6f, 0.03f, 0.2f);
    w.delay = 0.01f;
    w.filt = Filt::Band;
    w.c0 = 500.0f;
    w.c1 = 1700.0f;
    w.glideC = 0.18f;
    w.q = 0.9f;
    if (!hup) return;
    // The Q3 "hup": a glottal saw through three vowel formants.
    const float f0 = rng.vary(132.0f, 0.08f);
    struct Formant {
      float hz, q, amp;
    };
    static constexpr Formant kFormants[3] = {{640.0f, 6.0f, 0.5f}, {1150.0f, 8.0f, 0.32f}, {2450.0f, 9.0f, 0.13f}};
    for (const Formant& fmt : kFormants) {
      Layer& f = v.add(Wave::Saw, fmt.amp * 0.55f, 0.014f, 0.115f);
      f.delay = 0.015f;
      f.f0 = f0;
      f.f1 = f0 * 0.9f;
      f.glide = 0.13f;
      f.filt = Filt::Band;
      f.c0 = f.c1 = rng.vary(fmt.hz, 0.05f);
      f.q = fmt.q;
    }
    // Aspiration (the "h") through the same vowel colour.
    Layer& asp = v.add(Wave::White, 0.06f, 0.006f, 0.05f);
    asp.filt = Filt::Band;
    asp.c0 = asp.c1 = 1150.0f;
    asp.q = 8.0f;
    v.finishPan();
  }

  void addAirJump(Voice& v) {
    Layer& n = v.add(Wave::Pink, 1.1f, 0.01f, 0.22f);
    n.filt = Filt::Band;
    n.c0 = 300.0f;
    n.c1 = 2400.0f;
    n.glideC = 0.22f;
    n.q = 1.4f;
    Layer& o = v.add(Wave::Sine, 0.12f, 0.005f, 0.15f);
    o.f0 = 220.0f;
    o.f1 = 540.0f;
    o.glide = 0.14f;
    Layer& p = v.add(Wave::Sine, 0.25f, 0.003f, 0.08f);
    p.f0 = 92.0f;
    p.f1 = 58.0f;
    p.glide = 0.07f;
    v.finishPan();
  }

  void addLand(Voice& v, float impact) {
    const float k = clampf((impact - 3.0f) / 17.0f, 0.0f, 1.0f);
    const float f = 78.0f - 22.0f * k;
    Layer& o = v.add(Wave::Sine, 0.3f + 0.3f * k, 0.002f, 0.08f + 0.14f * k);
    o.f0 = f;
    o.f1 = 38.0f;
    o.glide = 0.1f + 0.1f * k;
    Layer& p = v.add(Wave::Pink, 1.0f + 0.8f * k, 0.002f, 0.07f + 0.13f * k);
    p.filt = Filt::Low;
    p.c0 = p.c1 = kSurface.body * (0.6f + 1.0f * k);
    p.q = 0.9f;
    Layer& c = v.add(Wave::White, 1.2f * kSurface.grit * (0.5f + 0.5f * k), 0.0006f, 0.03f);
    c.filt = Filt::Band;
    c.c0 = c.c1 = rng.vary(kSurface.click, 0.15f);
    c.q = 1.6f;
    if (k > 0.3f) { // armour plates settling after the slam
      Layer& r = v.add(Wave::White, 1.4f * k, 0.001f, 0.07f);
      r.delay = 0.022f;
      r.filt = Filt::Band;
      r.c0 = r.c1 = 2300.0f;
      r.q = 3.0f;
    }
    v.finishPan();
  }

  void addDash(Voice& v, float lateral) {
    Layer& a = v.add(Wave::Pink, 1.2f, 0.02f, 0.1f);
    a.filt = Filt::Band;
    a.c0 = 700.0f;
    a.c1 = 3200.0f;
    a.glideC = 0.09f;
    a.q = 1.3f;
    Layer& b = v.add(Wave::Pink, 1.0f, 0.01f, 0.23f);
    b.delay = 0.09f;
    b.filt = Filt::Band;
    b.c0 = 3200.0f;
    b.c1 = 850.0f;
    b.glideC = 0.23f;
    b.q = 1.3f;
    Layer& o = v.add(Wave::Sine, 0.35f, 0.004f, 0.13f);
    o.f0 = 115.0f;
    o.f1 = 62.0f;
    o.glide = 0.12f;
    Layer& s = v.add(Wave::Saw, 0.08f, 0.005f, 0.22f);
    s.f0 = 180.0f;
    s.f1 = 88.0f;
    s.glide = 0.22f;
    s.filt = Filt::Low;
    s.c0 = s.c1 = 900.0f;
    v.pan = clampf(lateral * 0.25f, -0.5f, 0.5f);
    v.finishPan();
  }

  void addWallJump(Voice& v) {
    Layer& n = v.add(Wave::Pink, 2.2f, 0.0008f, 0.05f);
    n.filt = Filt::Band;
    n.c0 = n.c1 = rng.vary(650.0f, 0.08f);
    n.q = 2.5f;
    Layer& o = v.add(Wave::Sine, 0.45f, 0.001f, 0.08f);
    o.f0 = 165.0f;
    o.f1 = 88.0f;
    o.glide = 0.07f;
    Layer& w = v.add(Wave::Pink, 0.45f, 0.03f, 0.18f);
    w.delay = 0.02f;
    w.filt = Filt::Band;
    w.c0 = 600.0f;
    w.c1 = 1800.0f;
    w.glideC = 0.16f;
    w.q = 1.0f;
    v.finishPan();
  }

  void addBoost(Voice& v, bool full) {
    Layer& o = v.add(Wave::Sine, 0.6f, 0.002f, 0.36f);
    o.f0 = 96.0f;
    o.f1 = 32.0f;
    o.glide = 0.3f;
    Layer& n = v.add(Wave::Pink, 1.1f, 0.002f, 0.3f);
    n.filt = Filt::Low;
    n.c0 = 2600.0f;
    n.c1 = 380.0f;
    n.glideC = 0.3f;
    n.q = 0.9f;
    Layer& w = v.add(Wave::Pink, 0.8f, 0.04f, 0.34f);
    w.delay = 0.02f;
    w.filt = Filt::Band;
    w.c0 = 300.0f;
    w.c1 = 2600.0f;
    w.glideC = 0.34f;
    w.q = 1.2f;
    if (full) {
      Layer& s = v.add(Wave::Saw, 0.13f, 0.005f, 0.26f);
      s.f0 = s.f1 = 70.0f;
      s.filt = Filt::Low;
      s.c0 = 800.0f;
      s.c1 = 3000.0f;
      s.glideC = 0.25f;
      s.q = 3.0f;
    }
    v.finishPan();
  }

  // ── dispatch ──────────────────────────────────────────────────────────────
  void play(const SfxEvent& e) {
    const float vol = std::fmax(0.0f, e.volume);
    if (vol <= 0.0f) return;

    switch (e.id) {
      case SfxId::RailShot: {
        Voice* v = acquire(Self);
        buildRail(*v, true, true);
        v->gain = vol;
        v->send = 0.2f;
        return;
      }
      case SfxId::RailShotAt: {
        Voice* v = acquire(Rail);
        buildRail(*v, false, false);
        v->gain = 0.5f * vol;
        spatial(*v, e.pos, kRail3D);
        return;
      }
      case SfxId::HitTick: {
        Voice* v = acquire(Hud);
        buildHitTick(*v, e.headshot);
        v->gain = vol;
        return;
      }
      case SfxId::KillGib: {
        Voice* v = acquire(Self);
        buildGib(*v, e.headshot, true);
        v->gain = vol;
        v->send = 0.08f;
        return;
      }
      case SfxId::KillGibAt: {
        Voice* v = acquire(Impact);
        buildGib(*v, false, false);
        v->gain = vol;
        spatial(*v, e.pos, kGib3D);
        return;
      }
      case SfxId::Death: {
        Voice* v = acquire(Self);
        buildDeath(*v);
        v->gain = vol;
        v->send = 0.08f;
        return;
      }
      case SfxId::Explosion: {
        Voice* v = acquire(Impact);
        buildExplosion(*v);
        v->gain = vol;
        spatial(*v, e.pos, kGib3D);
        return;
      }
      case SfxId::Step: {
        Voice* v = acquire(Local);
        const float k = clampf(e.amount / 10.0f, 0.0f, 1.0f);
        addStep(*v, k);
        stepSide = -stepSide;
        v->pan = 0.12f * static_cast<float>(stepSide);
        v->finishPan();
        v->gain = 0.16f * (0.75f + 0.25f * k) * vol;
        v->send = 0.08f;
        return;
      }
      case SfxId::Jump: {
        Voice* v = acquire(Local);
        const bool hup = clock - lastHup >= 1.6f;
        if (hup) lastHup = clock;
        addJump(*v, hup);
        v->gain = 0.42f * vol;
        v->send = 0.08f;
        return;
      }
      case SfxId::AirJump: {
        Voice* v = acquire(Local);
        addAirJump(*v);
        v->gain = 0.36f * vol;
        v->send = 0.08f;
        return;
      }
      case SfxId::WallJump: {
        Voice* v = acquire(Local);
        addWallJump(*v);
        v->gain = 0.4f * vol;
        v->send = 0.08f;
        return;
      }
      case SfxId::Land: {
        if (e.amount < 2.5f) return; // stepping off a kerb
        const float k = clampf((e.amount - 3.0f) / 17.0f, 0.0f, 1.0f);
        Voice* v = acquire(Local);
        addLand(*v, e.amount);
        v->gain = (0.28f + 0.22f * k) * vol;
        v->send = k > 0.5f ? 0.2f : 0.08f;
        return;
      }
      case SfxId::Dash:
      case SfxId::Slide: {
        Voice* v = acquire(Local);
        addDash(*v, e.id == SfxId::Dash ? clampf(e.amount, -1.0f, 1.0f) : 0.0f);
        v->gain = 0.4f * vol;
        v->send = 0.08f;
        return;
      }
      case SfxId::Boost: {
        Voice* v = acquire(Local);
        addBoost(*v, true);
        v->gain = 0.42f * vol;
        v->send = 0.2f;
        return;
      }
      case SfxId::RemoteStep: {
        Voice* v = acquire(Remote);
        const float k = clampf(e.amount / 10.0f, 0.0f, 1.0f);
        addStep(*v, k);
        v->gain = 0.13f * (0.75f + 0.25f * k) * vol;
        spatial(*v, e.pos, kStep3D);
        return;
      }
      case SfxId::RemoteJump: {
        Voice* v = acquire(Remote);
        const bool hup = clock - lastRemoteHup >= 0.6f;
        if (hup) lastRemoteHup = clock;
        addJump(*v, hup);
        v->gain = 0.36f * vol;
        spatial(*v, e.pos, kMove3D);
        return;
      }
      case SfxId::RemoteAirJump: {
        Voice* v = acquire(Remote);
        addAirJump(*v);
        v->gain = 0.32f * vol;
        spatial(*v, e.pos, kMove3D);
        return;
      }
      case SfxId::RemoteLand: {
        if (e.amount < 3.0f) return;
        const float k = clampf((e.amount - 3.0f) / 17.0f, 0.0f, 1.0f);
        Voice* v = acquire(Remote);
        addLand(*v, e.amount);
        v->gain = (0.2f + 0.16f * k) * vol;
        spatial(*v, e.pos, kMove3D);
        return;
      }
      case SfxId::RemoteDash: {
        Voice* v = acquire(Remote);
        addDash(*v, 0.0f);
        v->gain = 0.34f * vol;
        spatial(*v, e.pos, kMove3D);
        return;
      }
      case SfxId::RemoteBoost: {
        Voice* v = acquire(Remote);
        addBoost(*v, false);
        v->gain = 0.45f * vol;
        spatial(*v, e.pos, kMove3D);
        return;
      }
    }
  }
};

// ────────────────────────────────────────────────────────────────────────────
// public surface
// ────────────────────────────────────────────────────────────────────────────

SfxMixer::SfxMixer(int sampleRate) : impl_(new Impl(sampleRate)) {}
SfxMixer::~SfxMixer() = default;

void SfxMixer::setListener(Vec3 eye, float yaw) {
  impl_->listener = eye;
  impl_->yaw = yaw;
}

void SfxMixer::play(const SfxEvent& event) { impl_->play(event); }

int SfxMixer::activeVoices() const {
  int n = 0;
  for (const Voice& v : impl_->voices) {
    if (!v.dead && !v.killing && v.layerCount > 0) ++n;
  }
  return n;
}

void SfxMixer::stopAll() {
  for (Voice& v : impl_->voices) {
    v = Voice{};
    v.dead = true;
  }
}

void SfxMixer::mix(float* stereo, int frames) {
  Impl& m = *impl_;
  const float sr = m.sr;
  const float invSr = 1.0f / sr;

  for (int f = 0; f < frames; ++f) {
    float dryL = 0.0f;
    float dryR = 0.0f;
    float send = 0.0f;

    for (Voice& v : m.voices) {
      if (v.dead) continue;
      if (v.layerCount == 0) continue;
      float l = 0.0f;
      float r = 0.0f;
      for (int i = 0; i < v.layerCount; ++i) {
        const float s = v.layers[i].render(sr, v.t, m.rng);
        if (s == 0.0f) continue;
        l += s * v.layerGain[i][0];
        r += s * v.layerGain[i][1];
      }
      l *= v.gain * v.fade;
      r *= v.gain * v.fade;
      if (v.postF < 19000.0f) {
        const float k = 1.0f - std::exp(-kTwoPi * v.postF * invSr);
        v.lpL += (l - v.lpL) * k;
        v.lpR += (r - v.lpR) * k;
        l = v.lpL;
        r = v.lpR;
      }
      dryL += l;
      dryR += r;
      if (v.send > 0.0f) send += v.send * 0.5f * (l + r);
    }

    const float wetL = m.room.process(0, send);
    const float wetR = m.room.process(1, send);
    const float outL = dryL + wetL * 0.25f;
    const float outR = dryR + wetR * 0.25f;
    // Master: a soft clip at -1 dBFS, like the web mixer's limiter/safety curve.
    stereo[f * 2] = std::tanh(outL) * 0.89f * 0.7f;
    stereo[f * 2 + 1] = std::tanh(outR) * 0.89f * 0.7f;
    m.clock += invSr;

    for (Voice& v : m.voices) {
      if (v.dead) continue;
      v.t += invSr;
      if (v.killing) {
        v.fade -= invSr / 0.012f;
        if (v.fade <= 0.0f) {
          v.dead = true;
          v.layerCount = 0;
        }
      } else if (v.t > v.end) {
        v.dead = true;
        v.layerCount = 0;
      }
    }
  }
}

} // namespace lined
