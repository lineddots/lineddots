#include "audio_win32.h"

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <mmsystem.h>

#include <cmath>

namespace lined {
namespace {

constexpr int kBuffers = 4;
constexpr int kFrames = 512; // ~11 ms per buffer at 48 kHz

} // namespace

struct AudioOutput::Impl {
  HWAVEOUT device = nullptr;
  SfxMixer* mixer = nullptr;
  int rate = 48000;
  float samples[kBuffers][kFrames * 2] = {};
  short pcm[kBuffers][kFrames * 2] = {};
  WAVEHDR headers[kBuffers] = {};
  bool submitted[kBuffers] = {};

  ~Impl() { close(); }

  bool open(SfxMixer* m, int sampleRate) {
    mixer = m;
    rate = sampleRate > 0 ? sampleRate : 48000;

    WAVEFORMATEX fmt = {};
    fmt.wFormatTag = WAVE_FORMAT_PCM;
    fmt.nChannels = 2;
    fmt.nSamplesPerSec = static_cast<DWORD>(rate);
    fmt.wBitsPerSample = 16;
    fmt.nBlockAlign = static_cast<WORD>((fmt.nChannels * fmt.wBitsPerSample) / 8);
    fmt.nAvgBytesPerSec = fmt.nSamplesPerSec * fmt.nBlockAlign;
    fmt.cbSize = 0;
    if (waveOutOpen(&device, WAVE_MAPPER, &fmt, 0, 0, CALLBACK_NULL) != MMSYSERR_NOERROR) {
      device = nullptr;
      return false;
    }
    for (int i = 0; i < kBuffers; ++i) fill(i);
    return true;
  }

  void fill(int i) {
    if (!device || !mixer) return;
    if (submitted[i]) {
      waveOutUnprepareHeader(device, &headers[i], sizeof(WAVEHDR));
      submitted[i] = false;
    }
    mixer->mix(samples[i], kFrames);
    for (int s = 0; s < kFrames * 2; ++s) {
      const float v = samples[i][s];
      const float c = v > 1.0f ? 1.0f : (v < -1.0f ? -1.0f : v);
      pcm[i][s] = static_cast<short>(std::lrintf(c * 32767.0f));
    }
    headers[i] = {};
    headers[i].lpData = reinterpret_cast<LPSTR>(pcm[i]);
    headers[i].dwBufferLength = static_cast<DWORD>(kFrames * 2 * sizeof(short));
    if (waveOutPrepareHeader(device, &headers[i], sizeof(WAVEHDR)) != MMSYSERR_NOERROR) return;
    if (waveOutWrite(device, &headers[i], sizeof(WAVEHDR)) != MMSYSERR_NOERROR) {
      waveOutUnprepareHeader(device, &headers[i], sizeof(WAVEHDR));
      return;
    }
    submitted[i] = true;
  }

  void pump() {
    if (!device) return;
    for (int i = 0; i < kBuffers; ++i) {
      if (!submitted[i] || (headers[i].dwFlags & WHDR_DONE) != 0) fill(i);
    }
  }

  void close() {
    if (!device) return;
    waveOutReset(device);
    for (int i = 0; i < kBuffers; ++i) {
      if (submitted[i]) {
        waveOutUnprepareHeader(device, &headers[i], sizeof(WAVEHDR));
        submitted[i] = false;
      }
    }
    waveOutClose(device);
    device = nullptr;
  }
};

AudioOutput::~AudioOutput() { shutdown(); }

bool AudioOutput::init(SfxMixer* mixer, int sampleRate) {
  shutdown();
  impl_ = new Impl();
  if (!impl_->open(mixer, sampleRate)) {
    delete impl_;
    impl_ = nullptr;
    return false;
  }
  return true;
}

void AudioOutput::update() {
  if (impl_) impl_->pump();
}

void AudioOutput::shutdown() {
  if (!impl_) return;
  impl_->close();
  delete impl_;
  impl_ = nullptr;
}

} // namespace lined
