// The native game client: window, renderer, menus, HUD, input mapping and the
// fixed-timestep loop. This is the sibling of src/LinedClient.tsx — same game,
// same arenas, same tuning — with all the UI built in C++ design code instead
// of HTML/CSS/JS.
#pragma once

#include <string>

namespace lined {

struct ClientOptions {
  std::string mapId = "causeway";
  std::string mode = "ffa";
  std::string difficulty = "medium";
  int bots = 4;
  float sensitivity = -1.0f;  // < 0 = the shared default from the export
  float fov = 0.0f;           // 0 = the shared default from the export
  bool startInMatch = false;  // the launcher jumps straight into a match
  std::string scriptPath;     // .luau loaded into the engine at startup
};

class Client {
 public:
  explicit Client(ClientOptions options);
  int run();

 private:
  ClientOptions options_;
};

}  // namespace lined
