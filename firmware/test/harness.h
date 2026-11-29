// Minimal test harness. Runs under PlatformIO's Unity runner (pio test -e native) and under plain
// g++ (scripts/firmware-test.sh). A failed CHECK throws; the runner reports it.
#pragma once
#include <ArduinoJson.h>
#include <stdio.h>

#include <functional>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

#include "core.h"
#include "runtime.h"
#include "fake_hal.h"

namespace igt {

struct TestCase {
  const char* name;
  void (*fn)();
};
inline std::vector<TestCase>& registry() {
  static std::vector<TestCase> r;
  return r;
}
struct Reg {
  Reg(const char* n, void (*f)()) { registry().push_back({n, f}); }
};
struct Failure : std::runtime_error {
  int line;
  Failure(const std::string& m, int l) : std::runtime_error(m), line(l) {}
};
inline void fail(const char* file, int line, const std::string& what) {
  throw Failure(std::string(file) + ":" + std::to_string(line) + ": " + what, line);
}

}  // namespace igt

#define TEST(name)                                     \
  static void name();                                  \
  static igt::Reg reg_##name(#name, name);             \
  static void name()

#define CHECK(cond)                                    \
  do {                                                 \
    if (!(cond)) igt::fail(__FILE__, __LINE__, #cond); \
  } while (0)

#define CHECK_EQ(a, b)                                                                           \
  do {                                                                                           \
    auto va_ = (a);                                                                              \
    auto vb_ = (b);                                                                              \
    if (!(va_ == vb_))                                                                           \
      igt::fail(__FILE__, __LINE__, std::string(#a " == " #b " (") + igt::show(va_) + " vs " + igt::show(vb_) + ")"); \
  } while (0)

#define CHECK_STR(a, b) CHECK_EQ(std::string((a) ? (a) : "(null)"), std::string(b))

namespace igt {
inline std::string show(long long v) { return std::to_string(v); }
inline std::string show(int v) { return std::to_string(v); }
inline std::string show(long v) { return std::to_string(v); }
inline std::string show(unsigned v) { return std::to_string(v); }
inline std::string show(unsigned long v) { return std::to_string(v); }
inline std::string show(unsigned long long v) { return std::to_string(v); }
inline std::string show(double v) { return std::to_string(v); }
inline std::string show(bool v) { return v ? "true" : "false"; }
inline std::string show(const std::string& v) { return "\"" + v + "\""; }

// A board with the IGOR core on a fake HAL.
struct Bench {
  igor::FakeHal hal;
  std::unique_ptr<igor::Core> core;
  explicit Bench(bool begin = true) {
    core.reset(new igor::Core(hal));
    if (begin) core->begin();
  }
  // Power cycle: a new core on the same pins and storage.
  void reboot(const char* reason = "poweron") {
    hal.reset = reason;
    for (int g = 0; g < 40; g++) {
      hal.pin[g].mode = 0;
      hal.pin[g].pull = igor::Pull::None;
    }
    hal.input.clear();
    hal.inBuf.clear();
    core.reset(new igor::Core(hal));
    core->begin();
  }
  size_t mark() const { return hal.out.size(); }
  JsonDocument line(size_t i) const {
    JsonDocument d;
    deserializeJson(d, hal.out[i].text);
    return d;
  }
  // All lines since `from` that parse as JSON objects.
  std::vector<JsonDocument> since(size_t from) const {
    std::vector<JsonDocument> v;
    for (size_t i = from; i < hal.out.size(); i++) v.push_back(line(i));
    return v;
  }
  // Index of the response to `id` at or after `from`, or -1.
  long findResponse(long id, size_t from) const {
    for (size_t i = from; i < hal.out.size(); i++) {
      JsonDocument d = line(i);
      if (d["id"].is<long>() && d["id"].as<long>() == id && !d["ok"].isNull()) return (long)i;
    }
    return -1;
  }
  // Sends one request line and runs the board until its response arrives (virtual time limit).
  JsonDocument call(const std::string& json, uint64_t limitUs = 120000000ull) {
    JsonDocument req;
    deserializeJson(req, json);
    long id = req["id"].is<long>() ? req["id"].as<long>() : -1;
    size_t m = mark();
    sentAt = hal.now;
    hal.send(json + "\n");
    uint64_t end = hal.now + limitUs;
    while (hal.now < end) {
      core->loop();
      if (id >= 0) {
        long i = findResponse(id, m);
        if (i >= 0) {
          respondedAt = hal.out[(size_t)i].t;
          return line((size_t)i);
        }
      } else if (hal.out.size() > m) {
        respondedAt = hal.out[m].t;
        return line(m);
      }
    }
    fail(__FILE__, __LINE__, "no response to " + json);
    return JsonDocument();
  }
  // Sends a line that has no id-bearing response we wait for, then runs `us` of time.
  void raw(const std::string& bytes) { hal.send(bytes); }
  void run(uint64_t us) {
    uint64_t end = hal.now + us;
    while (hal.now < end) core->loop();
  }
  uint64_t sentAt = 0, respondedAt = 0;
  bool allSafe() const {
    for (int g = 0; g < 40; g++)
      if (igor_pins::kPins[g].cls != igor_pins::PIN_FORBIDDEN && !hal.isSafe(g)) return false;
    return true;
  }
  std::string unsafePins() const {
    std::string s;
    for (int g = 0; g < 40; g++)
      if (igor_pins::kPins[g].cls != igor_pins::PIN_FORBIDDEN && !hal.isSafe(g)) s += std::to_string(g) + " ";
    return s;
  }
};

// Removes whitespace outside strings, keeping every number's digits as written.
inline std::string compact(const std::string& s) {
  std::string o;
  bool inStr = false;
  for (size_t i = 0; i < s.size(); i++) {
    char c = s[i];
    if (inStr) {
      o += c;
      if (c == '\\' && i + 1 < s.size()) o += s[++i];
      else if (c == '"') inStr = false;
    } else if (c == '"') {
      inStr = true;
      o += c;
    } else if (c != ' ' && c != '\n' && c != '\r' && c != '\t') {
      o += c;
    }
  }
  return o;
}

inline std::string code(const JsonDocument& d) { return d["err"]["code"] | std::string(""); }
inline bool ok(const JsonDocument& d) { return d["ok"] == true; }

}  // namespace igt
