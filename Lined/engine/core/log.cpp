#include "log.hpp"

#include <chrono>
#include <cstdarg>
#include <cstdio>
#include <mutex>
#include <vector>

namespace lined::log {
namespace {

constexpr size_t kRingSize = 512;
constexpr size_t kMaxLine = 900;

std::mutex g_mutex;
std::deque<LogLine> g_lines;
int g_errors = 0;
bool g_init = false;
std::chrono::steady_clock::time_point g_start;

double nowSeconds() {
  return std::chrono::duration<double>(std::chrono::steady_clock::now() - g_start).count();
}

}  // namespace

void init() {
  std::lock_guard<std::mutex> lock(g_mutex);
  if (g_init) return;
  g_start = std::chrono::steady_clock::now();
  g_init = true;
}

const char* levelName(LogLevel level) {
  switch (level) {
    case LogLevel::Trace: return "TRACE";
    case LogLevel::Info: return "INFO ";
    case LogLevel::Warn: return "WARN ";
    case LogLevel::Error: return "ERROR";
  }
  return "?????";
}

void write(LogLevel level, const char* fmt, ...) {
  char buffer[kMaxLine];
  va_list args;
  va_start(args, fmt);
  std::vsnprintf(buffer, sizeof(buffer), fmt, args);
  va_end(args);

  std::lock_guard<std::mutex> lock(g_mutex);
  if (!g_init) {
    g_start = std::chrono::steady_clock::now();
    g_init = true;
  }
  LogLine line;
  line.level = level;
  line.text = buffer;
  line.time = nowSeconds();
  if (level == LogLevel::Error) ++g_errors;
  g_lines.push_back(std::move(line));
  while (g_lines.size() > kRingSize) g_lines.pop_front();

  std::fprintf(stderr, "[%8.3f] %s %s\n", g_lines.back().time, levelName(level), buffer);
}

const std::deque<LogLine>& recent() {
  std::lock_guard<std::mutex> lock(g_mutex);
  return g_lines;
}

int errorCount() {
  std::lock_guard<std::mutex> lock(g_mutex);
  return g_errors;
}

}  // namespace lined::log
