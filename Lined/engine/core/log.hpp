// Logging for the native engine: level-tagged, timestamped lines to stdout plus
// a bounded in-memory ring the in-game console and the editor's output window
// read. Deliberately tiny: the engine ships its own debugging surface instead of
// relying on a browser devtools console.
#pragma once

#include <deque>
#include <string>

namespace lined {

enum class LogLevel { Trace, Info, Warn, Error };

struct LogLine {
  LogLevel level = LogLevel::Info;
  std::string text;
  double time = 0.0;  // seconds since the process started
};

namespace log {

// Installs the stdout sink (idempotent).
void init();

// Formatted (printf-style) log entry. Truncated to a sane line length.
void write(LogLevel level, const char* fmt, ...);

// Most recent lines, oldest first (bounded to `kRingSize`).
const std::deque<LogLine>& recent();

// Number of errors since startup — the headless harness exits non-zero on these.
int errorCount();

const char* levelName(LogLevel level);

}  // namespace log
}  // namespace lined

#define LINED_TRACE(...) ::lined::log::write(::lined::LogLevel::Trace, __VA_ARGS__)
#define LINED_INFO(...) ::lined::log::write(::lined::LogLevel::Info, __VA_ARGS__)
#define LINED_WARN(...) ::lined::log::write(::lined::LogLevel::Warn, __VA_ARGS__)
#define LINED_ERROR(...) ::lined::log::write(::lined::LogLevel::Error, __VA_ARGS__)
