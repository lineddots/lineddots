// The native client's state machine, independent of the platform layer so it
// can be driven by tests: native menu → arena sandbox → back to the menu.
//
// Stage 1 is a solo sandbox over the real arena geometry (walk, jump, slide,
// shoot, collision). Match rules, bots, multiplayer netcode and the full UI are
// ported in later stages — see native/README.md.
#pragma once

#include "arena.h"
#include "player.h"

namespace lined {

enum class Screen { Menu, Playing };

struct Tracer {
  Vec3 a;
  Vec3 b;
  float live = 0.0f; // seconds left on screen
  bool hit = false;
};

struct Game {
  static constexpr int kMaxTracers = 24;
  static constexpr float kTracerLife = 0.6f;
  static constexpr float kShotRange = 250.0f;

  Screen screen = Screen::Menu;
  int menuIndex = 0;
  const Arena* arena = nullptr;
  Player player;
  float yaw = 0.0f;
  float pitch = 0.0f;
  float sensitivity = 0.0022f; // radians per mouse pixel
  // The simulation runs at a fixed 64 Hz like the web client; `update` feeds
  // frame time into this accumulator and steps whole ticks from it.
  float tickAccumulator = 0.0f;
  InputState pending; // one-shot presses waiting for the next tick
  Tracer tracers[kMaxTracers];
  int tracerCursor = 0;
  int shots = 0;
  int hits = 0;
  bool quitRequested = false;

  void begin();              // select the first arena, show the menu
  void menuMove(int delta);  // -1 up, +1 down (wraps)
  void menuConfirm();        // start the highlighted arena
  void backToMenu();
  void look(float dxPixels, float dyPixels);
  void shoot();
  // Frame update: decays tracers by `dt`, then simulates whole 64 Hz ticks
  // (at most 5 per frame, dropping the rest, like the browser client).
  void update(float dt, const InputState& input);

  const Arena& currentArena() const; // the menu's preview arena while not playing
  bool playing() const { return screen == Screen::Playing; }
};

} // namespace lined
