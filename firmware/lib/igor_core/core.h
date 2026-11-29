// IGOR firmware core: framing, dispatch, pin policy, modes, safe state, timeouts.
// Portable C++17. No Arduino includes. Contract: docs/contracts/firmware-serial-protocol.md
#pragma once
#include <ArduinoJson.h>
#include <stddef.h>
#include <stdint.h>

#include <string>
#include <vector>

#include "config.h"
#include "hal.h"
#include "pins_generated.h"

namespace igor {

constexpr const char* kFwName = "igor";
constexpr const char* kFwVersion = "0.2.0";
constexpr int kProto = 1;
constexpr int kProtoMinor = 1;  // 1: Clarifications to v1 (i2c-generic init/id/reads, config_get summary)

constexpr size_t kMaxLineIn = 12000;    // contract section 2
constexpr size_t kMaxLineOut = 4096;    // contract section 2, including the '\n'
constexpr size_t kUartRxBuffer = 16384; // contract section 2
constexpr uint32_t kHostSilentMs = 10000;  // contract section 6
constexpr long kMaxId = 2147483647L;

enum class Mode : uint8_t { Test, Run };

// Pin uses, for the policy check.
enum PinUse : uint8_t { USE_IN = 1, USE_OUT = 2, USE_PULL = 4 };

// ---------------------------------------------------------------- reply
class Reply {
 public:
  JsonDocument doc;
  bool failed = false;
  explicit Reply(long id);  // id < 0 -> null
  JsonObject res();
  // Clears any result. Returns err.detail for the caller to fill.
  JsonObject fail(const char* code, const char* msg);
  JsonObject failParam(const char* param, const char* reason);
  const char* errCode() const;
 private:
  bool resMade_ = false;
};

// ---------------------------------------------------------------- line framing
class LineReader {
 public:
  enum Result { NONE, LINE, OVERLONG };
  // Feeds one byte. LINE: a complete non-empty line is in line()/len(). OVERLONG: a line over the
  // limit ended (its bytes were dropped).
  Result feed(uint8_t b);
  const char* line() const { return buf_; }
  size_t len() const { return len_; }
 private:
  char buf_[kMaxLineIn + 1];
  size_t len_ = 0;
  bool discarding_ = false;
  bool ready_ = false;
};

// ---------------------------------------------------------------- pin policy
const char* pinPolicyError(int gpio, uint8_t use, bool allowStrapping);  // nullptr when allowed
bool pinHasAdc(int gpio);
bool pinIsInputOnly(int gpio);

class Runtime;
class Core;

using CmdFn = void (*)(Core&, JsonObjectConst, Reply&);
enum CmdFlags : uint8_t {
  F_TEST_ONLY = 1,  // E_WRONG_MODE in run mode
  F_PINS = 2,       // touches pins: safe state is restored after it (test mode)
};
struct CmdDef {
  const char* name;
  CmdFn fn;
  uint8_t flags;
  // Maximum duration in ms for a request, from contract section 8 (used by tests, CT-05).
  uint32_t (*maxMs)(JsonObjectConst);
};
const CmdDef* commandTable(size_t* n);
const CmdDef* findCommand(const char* name);

// ---------------------------------------------------------------- core
class Core {
 public:
  explicit Core(Hal& hal);
  ~Core();

  void begin();  // safe state, load config, choose mode, send boot
  void loop();   // one pass: serial, holds, host silence, run mode

  // ---- for commands ----
  Hal& hal() { return hal_; }
  Mode mode() const { return mode_; }
  // Serve the link while a command runs: ping answers, cancel is noted, anything else gets E_BUSY.
  // Returns false once cancel was requested.
  bool service();
  bool cancelRequested() const { return cancelReq_; }
  void send(JsonDocument& doc);  // one line, max kMaxLineOut
  long runningId() const { return runningId_; }

  // Pin argument: reads the GPIO `name` (a non-negative integer) from q and queues it for checkPins.
  // False = reply failed (E_BAD_PARAM). The pin policy is not applied yet.
  bool argPin(Reply& r, JsonObjectConst q, const char* name, uint8_t use, bool allowStrapping, int* out);
  void queuePin(const char* name, int gpio, uint8_t use);
  // Applies the pin policy to every queued pin, in the order of firmware-protocol-questions.md B-04:
  // the same GPIO twice (E_BAD_PARAM), then E_PIN_FORBIDDEN, then E_PIN_INPUT_ONLY / E_NO_INTERNAL_PULL,
  // then E_PIN_STRAPPING. Call after every other parameter has been validated.
  bool checkPins(Reply& r, bool allowStrapping);

  // Guarded GPIO access (second lock: refuses anything the policy forbids, counts the attempt).
  bool gIn(int gpio, Pull pull);
  bool gOut(int gpio, int level);
  void gWrite(int gpio, int level);
  int gRead(int gpio);
  void gReset(int gpio);
  int releaseAll(bool keepHolds);  // returns count of pins that were not in the safe state
  bool pinIsSafe(int gpio) const { return state_[gpio] == 0; }
  void markPeripheral(int gpio) { state_[gpio] = 3; }
  uint32_t policyViolations() const { return violations_; }

  // Holds (test mode): a pin driven after its command ended, until `until_ms`.
  enum HoldKind : uint8_t { HOLD_GPIO = 1, HOLD_SERVO = 2 };
  void addHold(int gpio, HoldKind kind, uint32_t durationMs);
  void dropHoldsOn(int gpio);
  bool anyHeld() const;
  // OLED pattern timer: blank the display at expiry (hold_ms > 0).
  void setOledTimer(int sda, int scl, uint8_t addr, uint32_t durationMs);
  void dropOledTimerOn(int gpio);

  // ---- mode and config ----
  bool setMode(Mode m, Reply& r);
  const ConfigStore& store() const { return store_; }
  ConfigStore& store() { return store_; }
  Runtime& runtime() { return *runtime_; }
  bool hasConfig() const { return store_.hasConfig(); }

  // The raw text of the request being dispatched (valid until the command first calls service()).
  const char* rawLine() const { return rawLine_; }
  size_t rawLen() const { return rawLen_; }

  // Test support
  uint32_t lastLineMs() const { return lastLineMs_; }

 private:
  bool nextByte(uint8_t* b);
  bool pumpSerial(bool busy);
  void handleLine(const char* line, size_t len, bool busy);
  void dispatch(long id, const CmdDef* def, JsonObjectConst q);
  void tickHolds();
  void sendBadJson(const char* reason);
  void sendBoot();

  Hal& hal_;
  LineReader* reader_;
  uint8_t rx_[256];
  size_t rxLen_ = 0, rxPos_ = 0;
  bool oledFiring_ = false;
  const char* rawLine_ = nullptr;
  size_t rawLen_ = 0;
  struct PinArg { std::string name; int gpio; uint8_t use; };
  std::vector<PinArg> pinArgs_;
  Mode mode_ = Mode::Test;
  bool running_ = false;
  long runningId_ = -1;
  bool cancelReq_ = false;
  long pendingCancelId_ = -1;
  uint32_t lastLineMs_ = 0;
  uint8_t state_[igor_pins::kGpioCount] = {0};  // 0 safe, 1 input+pull, 2 output, 3 peripheral
  uint32_t violations_ = 0;
  struct Hold { int8_t gpio; uint8_t kind; uint32_t start; uint32_t dur; };
  Hold holds_[igor_pins::kGpioCount];
  int nHolds_ = 0;
  struct OledTimer { bool on; int8_t sda, scl; uint8_t addr; uint32_t start, dur; } oled_ = {false, 0, 0, 0, 0, 0};
  ConfigStore store_;
  Runtime* runtime_;
};

// Sends display-off to an SSD1306 (used when an oled_pattern hold ends).
void oledBlank(Core& c, int sda, int scl, uint8_t addr);

// Command handlers (one family per file).
void cmdHello(Core&, JsonObjectConst, Reply&);
void cmdPing(Core&, JsonObjectConst, Reply&);
void cmdCancel(Core&, JsonObjectConst, Reply&);
void cmdReleaseAll(Core&, JsonObjectConst, Reply&);
void cmdModeSet(Core&, JsonObjectConst, Reply&);
void cmdGpioRead(Core&, JsonObjectConst, Reply&);
void cmdGpioWrite(Core&, JsonObjectConst, Reply&);
void cmdGpioPulse(Core&, JsonObjectConst, Reply&);
void cmdLineProbe(Core&, JsonObjectConst, Reply&);
void cmdShortScan(Core&, JsonObjectConst, Reply&);
void cmdAdcRead(Core&, JsonObjectConst, Reply&);
void cmdWaitEdge(Core&, JsonObjectConst, Reply&);
void cmdI2cScan(Core&, JsonObjectConst, Reply&);
void cmdI2cId(Core&, JsonObjectConst, Reply&);
void cmdI2cRead(Core&, JsonObjectConst, Reply&);
void cmdOledPattern(Core&, JsonObjectConst, Reply&);
void cmdHx711Read(Core&, JsonObjectConst, Reply&);
void cmdPulseEcho(Core&, JsonObjectConst, Reply&);
void cmdCountPulses(Core&, JsonObjectConst, Reply&);
void cmdServoWrite(Core&, JsonObjectConst, Reply&);
void cmdServoSweep(Core&, JsonObjectConst, Reply&);
void cmdConfigSet(Core&, JsonObjectConst, Reply&);
void cmdConfigGet(Core&, JsonObjectConst, Reply&);
void cmdConfigClear(Core&, JsonObjectConst, Reply&);
void cmdReadNow(Core&, JsonObjectConst, Reply&);
void cmdCalSet(Core&, JsonObjectConst, Reply&);

}  // namespace igor
