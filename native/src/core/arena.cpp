#include "arena.h"

#include <cstring>

namespace lined {

int arenaCount() { return kArenaCount; }

const Arena& arenaAt(int index) {
  if (index < 0 || index >= kArenaCount) return kArenas[0];
  return kArenas[index];
}

const Arena* findArena(const char* id) {
  if (!id) return nullptr;
  for (int i = 0; i < kArenaCount; ++i) {
    if (std::strcmp(kArenas[i].id, id) == 0) return &kArenas[i];
  }
  return nullptr;
}

} // namespace lined
