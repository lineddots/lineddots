// `lined` — the native game client.
//
// The same game the browser client runs, packaged as a desktop executable with
// its own OpenGL renderer and its own UI code (no HTML, CSS or JavaScript).
//
//   lined                         # main menu
//   lined --map reactor --mode ffa --bots 4 --difficulty medium
//   lined --play                  # skip the menu and drop straight in
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#include "../engine/app/client.hpp"
#include "../engine/core/log.hpp"

namespace {

const char* argValue(int argc, char** argv, const char* name) {
  for (int i = 1; i + 1 < argc; ++i) {
    if (std::strcmp(argv[i], name) == 0) return argv[i + 1];
  }
  return nullptr;
}

bool hasFlag(int argc, char** argv, const char* name) {
  for (int i = 1; i < argc; ++i) {
    if (std::strcmp(argv[i], name) == 0) return true;
  }
  return false;
}

void printUsage() {
  std::printf("lined — native Lined client\n\n");
  std::printf("  --map <id>            arena to start on (default causeway)\n");
  std::printf("  --mode ffa|duel|tdm   game mode (default ffa)\n");
  std::printf("  --bots <n>            bots in the match (default 4)\n");
  std::printf("  --difficulty easy|medium|hard\n");
  std::printf("  --sensitivity <n>     mouse sensitivity (default 2.5)\n");
  std::printf("  --fov <degrees>       field of view (default 90)\n");
  std::printf("  --play                start in a match instead of the menu\n");
  std::printf("  --script <file.luau>  load a gameplay script into the engine at startup\n");
  std::printf("\nData: Lined/data/linengine.txt (regenerate with\n");
  std::printf("  npx tsx scripts/export-native-data.ts)\n");
}

}  // namespace

int main(int argc, char** argv) {
  if (hasFlag(argc, argv, "--help") || hasFlag(argc, argv, "-h")) {
    printUsage();
    return 0;
  }
  lined::ClientOptions options;
  if (const char* value = argValue(argc, argv, "--map")) options.mapId = value;
  if (const char* value = argValue(argc, argv, "--mode")) options.mode = value;
  if (const char* value = argValue(argc, argv, "--difficulty")) options.difficulty = value;
  if (const char* value = argValue(argc, argv, "--bots")) options.bots = std::atoi(value);
  if (const char* value = argValue(argc, argv, "--sensitivity")) options.sensitivity = std::strtof(value, nullptr);
  if (const char* value = argValue(argc, argv, "--fov")) options.fov = std::strtof(value, nullptr);
  options.startInMatch = hasFlag(argc, argv, "--play");
  if (const char* value = argValue(argc, argv, "--script")) options.scriptPath = value;

  lined::Client client(options);
  return client.run();
}
