// Script discovery, shared by both runtime builds (with Luau and the stub), so
// the client's SCRIPTS screen lists files even in a scripting-disabled build.
#include "script_runtime.hpp"

#include <algorithm>
#include <cstdlib>
#include <filesystem>
#include <system_error>

namespace lined {
namespace {

bool isDirectory(const std::string& path) {
  std::error_code ec;
  return std::filesystem::is_directory(path, ec);
}

}  // namespace

std::string ScriptRuntime::defaultScriptDir() {
  if (const char* env = std::getenv("LINED_SCRIPT_DIR")) {
    if (*env) return env;
  }
  // `lined` runs from the build tree (build/ or Lined/build/), so the repo's
  // example folder is one or two levels up. Installed builds ship data/scripts.
  const char* candidates[] = {"scripts/examples/lined", "../scripts/examples/lined",
                              "../../scripts/examples/lined", "data/scripts"};
  for (const char* candidate : candidates) {
    if (isDirectory(candidate)) return candidate;
  }
  return "scripts/examples/lined";
}

std::vector<std::string> ScriptRuntime::listScripts(const std::string& dir) {
  std::vector<std::string> out;
  std::error_code ec;
  std::filesystem::directory_iterator it(dir, ec);
  const std::filesystem::directory_iterator end;
  while (!ec && it != end) {
    if (it->is_regular_file(ec) && it->path().extension() == ".luau") {
      out.push_back(it->path().string());
    }
    it.increment(ec);
  }
  std::sort(out.begin(), out.end());
  return out;
}

}  // namespace lined
