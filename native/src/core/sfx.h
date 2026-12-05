// Procedural sound for the native client — a port of the browser client's
// WebAudio synth (src/game/sfx/*), so both clients play the same effects.
//
// Nothing is loaded from disk: every sound is synthesised on the CPU from
// oscillators and filtered noise exactly like the web engine's Voice graph, so
// the exe ships no audio assets and needs no downloads at runtime. This module
// is portable (no Win32); the platform layer feeds it to waveOut.
//
// Flow: the match pushes SfxEvent values into its SfxQueue as things happen
// (shots, footsteps, landings, frags); the host drains the queue into an
// SfxMixer, which renders stereo float samples the audio backend plays.
#pragma once

#include <memory>

#include "math3d.h"

namespace lined {

enum class SfxId : unsigned char {
  // Combat.
  RailShot,    // your own gun (centred, full detail)
  RailShotAt,  // another combatant's gun, positional
  HitTick,     // you landed a shot
  KillGib,     // your frag: the body bursting (centred)
  KillGibAt,   // someone else's frag, positional at the body
  Death,       // you were fragged
  Explosion,   // a frag grenade going off, positional
  // Your own movement (centred).
  Step,
  Jump,
  AirJump,
  WallJump,
  Land,
  Dash,
  Slide,
  Boost,
  // Other combatants' movement (positional at their feet).
  RemoteStep,
  RemoteJump,
  RemoteAirJump,
  RemoteLand,
  RemoteDash,
  RemoteBoost,
};

struct SfxEvent {
  SfxId id = SfxId::RailShot;
  Vec3 pos;              // world position for the positional ids
  float amount = 0.0f;   // impact speed (Land) / speed (Step) / lateral (Dash)
  float volume = 1.0f;   // per-event level on top of the sound's own mix
  bool headshot = false; // HitTick/KillGib variants
};

// Fixed-size FIFO so the portable core never allocates for audio.
struct SfxQueue {
  static constexpr int kMax = 128;
  SfxEvent events[kMax];
  int count = 0;
  int head = 0;

  void push(const SfxEvent& e) {
    if (count >= kMax) return; // a stalled frame drops, never blocks the match
    events[(head + count) % kMax] = e;
    ++count;
  }
  bool pop(SfxEvent& out) {
    if (count <= 0) return false;
    out = events[head];
    head = (head + 1) % kMax;
    --count;
    return true;
  }
  void clear() {
    count = 0;
    head = 0;
  }
};

// Renders the SFX voices to interleaved stereo float. One instance is owned by
// the host and driven on the game thread.
class SfxMixer {
 public:
  explicit SfxMixer(int sampleRate = 48000);
  ~SfxMixer();
  SfxMixer(const SfxMixer&) = delete;
  SfxMixer& operator=(const SfxMixer&) = delete;

  // Camera pose used for distance attenuation and panning of positional sounds.
  void setListener(Vec3 eye, float yaw);
  void play(const SfxEvent& event);

  // Writes `frames` stereo pairs (2 * frames floats). Advances every voice.
  void mix(float* stereo, int frames);

  int activeVoices() const;
  void stopAll();

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

} // namespace lined
