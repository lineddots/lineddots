// WaveOut backend for the native client's procedural SFX. The mixer renders
// straight into a small ring of waveOut buffers; there is no audio thread and
// no decoded file anywhere — the exe stays asset-free.
#pragma once

#include "../core/sfx.h"

namespace lined {

class AudioOutput {
 public:
  AudioOutput() = default;
  ~AudioOutput();
  AudioOutput(const AudioOutput&) = delete;
  AudioOutput& operator=(const AudioOutput&) = delete;

  // Opens the default playback device as 16-bit stereo at `sampleRate`.
  bool init(SfxMixer* mixer, int sampleRate = 48000);
  // Refills every buffer the device has finished with. Call once per frame.
  void update();
  void shutdown();
  bool ready() const { return impl_ != nullptr; }

 private:
  struct Impl;
  Impl* impl_ = nullptr;
};

} // namespace lined
