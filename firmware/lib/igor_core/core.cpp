#include "core.h"

#include <stdio.h>
#include <string.h>

#include "params.h"
#include "runtime.h"

namespace igor {

using namespace igor_pins;

// ================================================================ Reply
Reply::Reply(long id) {
  if (id < 0) doc["id"] = nullptr;
  else doc["id"] = id;
}

JsonObject Reply::res() {
  if (!resMade_) {
    doc["ok"] = true;
    doc["res"].to<JsonObject>();
    resMade_ = true;
  }
  return doc["res"].as<JsonObject>();
}

JsonObject Reply::fail(const char* code, const char* msg) {
  doc.remove("res");
  doc.remove("err");
  resMade_ = true;  // a later res() must not resurrect a result
  failed = true;
  doc["ok"] = false;
  JsonObject err = doc["err"].to<JsonObject>();
  err["code"] = code;
  err["msg"] = msg;
  return err["detail"].to<JsonObject>();
}

JsonObject Reply::failParam(const char* param, const char* reason) {
  char msg[96];
  snprintf(msg, sizeof msg, "parameter %s: %s", param, reason);
  JsonObject d = fail("E_BAD_PARAM", msg);
  d["param"] = param;
  d["reason"] = reason;
  return d;
}

const char* Reply::errCode() const {
  if (!failed) return nullptr;
  return doc["err"]["code"].as<const char*>();
}

// ================================================================ LineReader
LineReader::Result LineReader::feed(uint8_t b) {
  if (ready_) {
    ready_ = false;
    len_ = 0;
  }
  if (b == '\n') {
    if (discarding_) {
      discarding_ = false;
      len_ = 0;
      return OVERLONG;
    }
    if (len_ > 0 && buf_[len_ - 1] == '\r') len_--;
    if (len_ > kMaxLineIn) {
      len_ = 0;
      return OVERLONG;
    }
    if (len_ == 0) return NONE;  // empty lines are ignored
    buf_[len_] = 0;
    ready_ = true;
    return LINE;
  }
  if (discarding_) return NONE;
  if (len_ >= kMaxLineIn) {  // one more byte is allowed only if it is the '\r' of "\r\n"
    if (b == '\r' && len_ == kMaxLineIn) {
      buf_[len_++] = '\r';
      return NONE;
    }
    discarding_ = true;
    len_ = 0;
    return NONE;
  }
  buf_[len_++] = (char)b;
  return NONE;
}

// ================================================================ pin policy
const char* pinPolicyError(int g, uint8_t use, bool allowStrapping) {
  if (g < 0 || g >= kGpioCount) return "E_PIN_FORBIDDEN";
  const PinInfo& p = kPins[g];
  if (p.cls == PIN_FORBIDDEN) return "E_PIN_FORBIDDEN";
  if (p.cls == PIN_INPUT_ONLY) {
    if (use & USE_OUT) return "E_PIN_INPUT_ONLY";
    if (use & USE_PULL) return "E_NO_INTERNAL_PULL";
  }
  if ((use & USE_PULL) && !p.internal_pull) return "E_NO_INTERNAL_PULL";
  if (p.cls == PIN_STRAPPING && !allowStrapping) return "E_PIN_STRAPPING";
  return nullptr;
}

bool pinHasAdc(int g) { return g >= 0 && g < kGpioCount && kPins[g].cls != PIN_FORBIDDEN && kPins[g].adc_unit != 0; }
bool pinIsInputOnly(int g) { return g >= 0 && g < kGpioCount && kPins[g].cls == PIN_INPUT_ONLY; }

static const char* policyMsg(const char* code) {
  if (strcmp(code, "E_PIN_FORBIDDEN") == 0) return "GPIO is never usable on this board";
  if (strcmp(code, "E_PIN_INPUT_ONLY") == 0) return "GPIO is input only";
  if (strcmp(code, "E_NO_INTERNAL_PULL") == 0) return "GPIO has no internal pull";
  return "strapping GPIO needs allow_strapping";
}

bool Core::argPin(Reply& r, JsonObjectConst q, const char* name, uint8_t use, bool, int* out) {
  JsonVariantConst v = q[name];
  if (v.isNull()) {
    r.failParam(name, "missing");
    return false;
  }
  if (!v.is<long long>() || v.is<bool>()) {
    r.failParam(name, "type");
    return false;
  }
  long long g = v.as<long long>();
  if (g < 0) {  // B-01: negative is a bad parameter; any other off-header number is forbidden
    r.failParam(name, "range");
    return false;
  }
  int gi = g > 255 ? 255 : (int)g;
  queuePin(name, gi, use);
  *out = gi;
  return true;
}

void Core::queuePin(const char* name, int gpio, uint8_t use) { pinArgs_.push_back(PinArg{name, gpio, use}); }

bool Core::checkPins(Reply& r, bool allowStrapping) {
  std::vector<PinArg> args;
  args.swap(pinArgs_);
  for (size_t i = 0; i < args.size(); i++)
    for (size_t j = 0; j < i; j++)
      if (args[i].gpio == args[j].gpio) {
        JsonObject d = r.failParam(args[i].name.c_str(), "same_pin");
        d["pin"] = args[i].gpio;
        return false;
      }
  const char* const stages[3][2] = {{"E_PIN_FORBIDDEN", nullptr}, {"E_PIN_INPUT_ONLY", "E_NO_INTERNAL_PULL"}, {"E_PIN_STRAPPING", nullptr}};
  for (const auto& stage : stages) {
    for (const PinArg& a : args) {
      const char* code = pinPolicyError(a.gpio, a.use, allowStrapping);
      if (code == nullptr) continue;
      if (strcmp(code, stage[0]) != 0 && (stage[1] == nullptr || strcmp(code, stage[1]) != 0)) continue;
      JsonObject d = r.fail(code, policyMsg(code));
      d["pin"] = a.gpio;
      d["param"] = a.name;
      return false;
    }
  }
  return true;
}

// ================================================================ commands table
static long qInt(JsonObjectConst q, const char* k, long def) {
  JsonVariantConst v = q[k];
  return v.is<long long>() ? (long)v.as<long long>() : def;
}

static const CmdDef kCommands[] = {
    {"hello", cmdHello, 0, [](JsonObjectConst) -> uint32_t { return 200; }},
    {"ping", cmdPing, 0, [](JsonObjectConst) -> uint32_t { return 100; }},
    {"cancel", cmdCancel, 0, [](JsonObjectConst) -> uint32_t { return 500; }},
    {"release_all", cmdReleaseAll, 0, [](JsonObjectConst) -> uint32_t { return 200; }},
    {"mode_set", cmdModeSet, 0, [](JsonObjectConst) -> uint32_t { return 1000; }},
    {"gpio_read", cmdGpioRead, F_TEST_ONLY | F_PINS, [](JsonObjectConst) -> uint32_t { return 100; }},
    {"gpio_write", cmdGpioWrite, F_TEST_ONLY | F_PINS, [](JsonObjectConst) -> uint32_t { return 100; }},
    {"gpio_pulse", cmdGpioPulse, F_TEST_ONLY | F_PINS,
     [](JsonObjectConst q) -> uint32_t { return (uint32_t)(qInt(q, "count", 3) * (qInt(q, "on_ms", 200) + qInt(q, "off_ms", 200)) + 200); }},
    {"line_probe", cmdLineProbe, F_TEST_ONLY | F_PINS, [](JsonObjectConst) -> uint32_t { return 100; }},
    {"short_scan", cmdShortScan, F_TEST_ONLY | F_PINS, [](JsonObjectConst) -> uint32_t { return 1000; }},
    {"adc_read", cmdAdcRead, F_TEST_ONLY | F_PINS, [](JsonObjectConst) -> uint32_t { return 500; }},
    {"wait_edge", cmdWaitEdge, F_TEST_ONLY | F_PINS, [](JsonObjectConst q) -> uint32_t { return (uint32_t)qInt(q, "timeout_ms", 10000) + 600; }},
    {"i2c_scan", cmdI2cScan, F_TEST_ONLY | F_PINS, [](JsonObjectConst) -> uint32_t { return 2000; }},
    {"i2c_id", cmdI2cId, F_TEST_ONLY | F_PINS, [](JsonObjectConst) -> uint32_t { return 1000; }},
    {"i2c_read", cmdI2cRead, F_TEST_ONLY | F_PINS, [](JsonObjectConst) -> uint32_t { return 500; }},
    {"oled_pattern", cmdOledPattern, F_TEST_ONLY | F_PINS, [](JsonObjectConst) -> uint32_t { return 1500; }},
    {"hx711_read", cmdHx711Read, F_TEST_ONLY | F_PINS,
     [](JsonObjectConst q) -> uint32_t { return (uint32_t)(qInt(q, "ready_timeout_ms", 1000) + qInt(q, "samples", 10) * 150); }},
    {"pulse_echo", cmdPulseEcho, F_TEST_ONLY | F_PINS,
     [](JsonObjectConst q) -> uint32_t { return (uint32_t)(qInt(q, "repeats", 5) * (qInt(q, "timeout_ms", 60) + qInt(q, "gap_ms", 60)) + 200); }},
    {"count_pulses", cmdCountPulses, F_TEST_ONLY | F_PINS, [](JsonObjectConst q) -> uint32_t { return (uint32_t)qInt(q, "window_ms", 2000) + 500; }},
    {"servo_write", cmdServoWrite, F_TEST_ONLY | F_PINS, [](JsonObjectConst) -> uint32_t { return 100; }},
    {"servo_sweep", cmdServoSweep, F_TEST_ONLY | F_PINS, [](JsonObjectConst) -> uint32_t { return 30000; }},
    {"config_set", cmdConfigSet, F_TEST_ONLY, [](JsonObjectConst) -> uint32_t { return 2000; }},
    {"config_get", cmdConfigGet, 0, [](JsonObjectConst) -> uint32_t { return 500; }},
    {"config_clear", cmdConfigClear, F_TEST_ONLY, [](JsonObjectConst) -> uint32_t { return 1000; }},
    {"read_now", cmdReadNow, F_PINS, [](JsonObjectConst) -> uint32_t { return 3000; }},
    {"cal_set", cmdCalSet, 0, [](JsonObjectConst) -> uint32_t { return 1000; }},
};

const CmdDef* commandTable(size_t* n) {
  *n = sizeof(kCommands) / sizeof(kCommands[0]);
  return kCommands;
}

const CmdDef* findCommand(const char* name) {
  for (const CmdDef& c : kCommands)
    if (strcmp(c.name, name) == 0) return &c;
  return nullptr;
}

// ================================================================ Core
Core::Core(Hal& hal) : hal_(hal), reader_(new LineReader()), store_(hal), runtime_(new Runtime(*this)) {}

Core::~Core() {
  delete runtime_;
  delete reader_;
}

void Core::begin() {
  for (int g = 0; g < kGpioCount; g++) {
    if (kPins[g].cls == PIN_FORBIDDEN) continue;
    hal_.pinReset((uint8_t)g);
    state_[g] = 0;
  }
  nHolds_ = 0;
  oled_.on = false;
  store_.load();
  mode_ = (store_.hasConfig() && store_.autostart()) ? Mode::Run : Mode::Test;
  lastLineMs_ = hal_.millis();
  sendBoot();
  if (mode_ == Mode::Run) runtime_->start(store_.config());
}

void Core::sendBoot() {
  JsonDocument ev;
  ev["evt"] = "boot";
  ev["fw"] = kFwName;
  ev["fw_version"] = kFwVersion;
  ev["proto"] = kProto;
  ev["proto_minor"] = kProtoMinor;
  ev["board"] = IGOR_BOARD_ID;
  ev["mode"] = mode_ == Mode::Run ? "run" : "test";
  ev["reset_reason"] = hal_.resetReason();
  send(ev);
}

bool Core::nextByte(uint8_t* b) {
  if (rxPos_ >= rxLen_) {
    rxLen_ = hal_.serialRead(rx_, sizeof rx_);
    rxPos_ = 0;
    if (rxLen_ == 0) return false;
  }
  *b = rx_[rxPos_++];
  return true;
}

bool Core::pumpSerial(bool busy) {
  bool handled = false;
  uint8_t b;
  while (nextByte(&b)) {
    LineReader::Result res = reader_->feed(b);
    if (res == LineReader::LINE) {
      handleLine(reader_->line(), reader_->len(), busy);
      handled = true;
      if (!busy) return true;  // one command per pass keeps loop() responsive
    } else if (res == LineReader::OVERLONG) {
      lastLineMs_ = hal_.millis();
      sendBadJson("line_too_long");
    }
  }
  return handled;
}

void Core::loop() {
  if (pumpSerial(false)) return;  // a command ran: holds, silence and run mode wait for the next pass
  tickHolds();
  if (mode_ == Mode::Test) {
    if (anyHeld() && hal_.millis() - lastLineMs_ >= kHostSilentMs) {
      releaseAll(false);
      JsonDocument ev;
      ev["evt"] = "released";
      ev["reason"] = "host_silent";
      send(ev);
    }
  } else {
    runtime_->loop();
  }
  hal_.idle();
}

bool Core::service() {
  pumpSerial(true);
  hal_.idle();
  return !cancelReq_;
}

void Core::send(JsonDocument& doc) {
  static char out[kMaxLineOut + 1];
  size_t n = measureJson(doc);
  if (n + 1 > kMaxLineOut) {
    JsonDocument e;
    e["id"] = doc["id"];
    e["ok"] = false;
    JsonObject err = e["err"].to<JsonObject>();
    err["code"] = "E_INTERNAL";
    err["msg"] = "response too large";
    err["detail"]["reason"] = "response_too_large";
    err["detail"]["bytes"] = n;
    n = serializeJson(e, out, sizeof out);
  } else {
    n = serializeJson(doc, out, sizeof out);
  }
  out[n++] = '\n';
  hal_.serialWrite(out, n);
}

void Core::sendBadJson(const char* reason) {
  Reply r(-1);
  JsonObject d = r.fail("E_BAD_JSON", "line is not a JSON object");
  d["reason"] = reason;
  send(r.doc);
}

void Core::handleLine(const char* line, size_t len, bool busy) {
  lastLineMs_ = hal_.millis();
  JsonDocument doc;
  DeserializationError e = deserializeJson(doc, line, len);
  if (e || !doc.is<JsonObject>()) {
    sendBadJson(e ? e.c_str() : "not_an_object");
    return;
  }
  JsonObjectConst q = doc.as<JsonObjectConst>();
  JsonVariantConst idv = q["id"];
  if (idv.isNull() || !idv.is<long long>() || idv.is<bool>() || idv.as<long long>() < 1 || idv.as<long long>() > kMaxId) {
    Reply r(-1);
    r.failParam("id", idv.isNull() ? "missing" : (idv.is<long long>() ? "range" : "type"));
    send(r.doc);
    return;
  }
  long id = (long)idv.as<long long>();
  JsonVariantConst cv = q["cmd"];
  if (!cv.is<const char*>()) {
    Reply r(id);
    r.failParam("cmd", cv.isNull() ? "missing" : "type");
    send(r.doc);
    return;
  }
  const char* name = cv.as<const char*>();
  const CmdDef* def = findCommand(name);
  if (def == nullptr) {
    Reply r(id);
    JsonObject d = r.fail("E_UNKNOWN_CMD", "unknown command");
    d["cmd"] = name;
    send(r.doc);
    return;
  }
  if (busy) {
    if (id == runningId_ || id == pendingCancelId_) {
      // The id is still in flight: answering with it would give that request two responses.
      Reply r(-1);
      JsonObject d = r.failParam("id", "in_flight");
      d["value"] = id;
      send(r.doc);
      return;
    }
    if (def->fn == cmdPing) {
      Reply r(id);
      cmdPing(*this, q, r);
      send(r.doc);
    } else if (def->fn == cmdCancel) {
      if (pendingCancelId_ < 0) {
        pendingCancelId_ = id;
        cancelReq_ = true;
      } else {
        Reply r(id);
        r.res()["cancelled"] = false;
        send(r.doc);
      }
    } else {
      Reply r(id);
      JsonObject d = r.fail("E_BUSY", "another command is running");
      d["running"] = runningId_;
      send(r.doc);
    }
    return;
  }
  rawLine_ = line;
  rawLen_ = len;
  dispatch(id, def, q);
  rawLine_ = nullptr;
  rawLen_ = 0;
}

void Core::dispatch(long id, const CmdDef* def, JsonObjectConst q) {
  Reply r(id);
  if ((def->flags & F_TEST_ONLY) && mode_ == Mode::Run) {
    JsonObject d = r.fail("E_WRONG_MODE", "command not allowed in run mode");
    d["mode"] = "run";
    send(r.doc);
    return;
  }
  running_ = true;
  runningId_ = id;
  cancelReq_ = false;
  pinArgs_.clear();
  def->fn(*this, q, r);
  pinArgs_.clear();
  if (!r.failed) r.res();
  // Safe state before the response (contract section 6; count_pulses requirement).
  if (mode_ == Mode::Test && (def->flags & F_PINS)) releaseAll(true);
  send(r.doc);
  running_ = false;
  runningId_ = -1;
  if (pendingCancelId_ >= 0) {
    const char* code = r.errCode();
    Reply c(pendingCancelId_);
    c.res()["cancelled"] = code != nullptr && strcmp(code, "E_CANCELLED") == 0;
    pendingCancelId_ = -1;
    send(c.doc);
  }
  cancelReq_ = false;
}

// ---------------------------------------------------------------- guarded GPIO
bool Core::gIn(int g, Pull pull) {
  if (pinPolicyError(g, pull == Pull::None ? USE_IN : (USE_IN | USE_PULL), true)) {
    violations_++;
    return false;
  }
  dropHoldsOn(g);
  hal_.pinInput((uint8_t)g, pull);
  state_[g] = pull == Pull::None ? 4 : 1;  // 4: plain input set by a command (reset afterwards anyway)
  return true;
}

bool Core::gOut(int g, int level) {
  if (pinPolicyError(g, USE_OUT, true)) {
    violations_++;
    return false;
  }
  dropHoldsOn(g);
  hal_.pinOutput((uint8_t)g, level ? 1 : 0);
  state_[g] = 2;
  return true;
}

void Core::gWrite(int g, int level) {
  if (g < 0 || g >= kGpioCount || state_[g] != 2) {
    violations_++;
    return;
  }
  hal_.pinWrite((uint8_t)g, level ? 1 : 0);
}

int Core::gRead(int g) {
  if (g < 0 || g >= kGpioCount || kPins[g].cls == PIN_FORBIDDEN) {
    violations_++;
    return 0;
  }
  return hal_.pinRead((uint8_t)g);
}

void Core::gReset(int g) {
  if (g < 0 || g >= kGpioCount || kPins[g].cls == PIN_FORBIDDEN) return;
  dropHoldsOn(g);
  hal_.pinReset((uint8_t)g);
  state_[g] = 0;
}

int Core::releaseAll(bool keepHolds) {
  int count = 0;
  bool servoHeld = false;
  for (int i = 0; i < nHolds_; i++)
    if (holds_[i].kind == HOLD_SERVO) servoHeld = true;
  for (int ch = 0; ch < kCaptureChannels; ch++) hal_.captureStop(ch);
  hal_.i2cEnd();
  if (!keepHolds) {
    for (int i = 0; i < nHolds_; i++)
      if (holds_[i].kind == HOLD_SERVO) hal_.servoStop((uint8_t)holds_[i].gpio);
    nHolds_ = 0;
    oled_.on = false;  // the display keeps its picture; its pins are already released
    servoHeld = false;
  }
  (void)servoHeld;
  for (int g = 0; g < kGpioCount; g++) {
    if (kPins[g].cls == PIN_FORBIDDEN || state_[g] == 0) continue;
    bool held = false;
    for (int i = 0; i < nHolds_; i++)
      if (holds_[i].gpio == g) held = true;
    if (held) continue;
    hal_.pinReset((uint8_t)g);
    state_[g] = 0;
    count++;
  }
  return count;
}

void Core::addHold(int g, HoldKind kind, uint32_t dur) {
  dropHoldsOn(g);
  if (nHolds_ >= kGpioCount) return;
  holds_[nHolds_++] = Hold{(int8_t)g, (uint8_t)kind, hal_.millis(), dur};
}

void Core::dropHoldsOn(int g) {
  for (int i = 0; i < nHolds_;) {
    if (holds_[i].gpio == g) {
      if (holds_[i].kind == HOLD_SERVO) hal_.servoStop((uint8_t)g);
      holds_[i] = holds_[--nHolds_];
    } else {
      i++;
    }
  }
  dropOledTimerOn(g);
}

bool Core::anyHeld() const { return nHolds_ > 0 || oled_.on; }

void Core::setOledTimer(int sda, int scl, uint8_t addr, uint32_t dur) {
  oled_ = OledTimer{true, (int8_t)sda, (int8_t)scl, addr, hal_.millis(), dur};
}

void Core::dropOledTimerOn(int g) {
  if (oled_.on && !oledFiring_ && (oled_.sda == g || oled_.scl == g)) oled_.on = false;
}

void Core::tickHolds() {
  uint32_t now = hal_.millis();
  for (int i = 0; i < nHolds_;) {
    Hold h = holds_[i];
    if (now - h.start >= h.dur) {
      holds_[i] = holds_[--nHolds_];
      if (h.kind == HOLD_SERVO) hal_.servoStop((uint8_t)h.gpio);
      hal_.pinReset((uint8_t)h.gpio);
      state_[h.gpio] = 0;
    } else {
      i++;
    }
  }
  if (oled_.on && now - oled_.start >= oled_.dur) {
    oledFiring_ = true;
    oledBlank(*this, oled_.sda, oled_.scl, oled_.addr);
    oledFiring_ = false;
    oled_.on = false;
    releaseAll(true);
  }
}

bool Core::setMode(Mode m, Reply& r) {
  if (m == Mode::Run) {
    if (!store_.hasConfig()) {
      r.fail("E_NO_CONFIG", "no valid config is stored");
      return false;
    }
    if (mode_ == Mode::Run) return true;
    releaseAll(false);
    mode_ = Mode::Run;
    runtime_->start(store_.config());
    return true;
  }
  if (mode_ == Mode::Run) runtime_->stop();
  mode_ = Mode::Test;
  releaseAll(false);
  return true;
}

// ================================================================ session commands
void cmdHello(Core& c, JsonObjectConst, Reply& r) {
  JsonObject o = r.res();
  o["fw"] = kFwName;
  o["fw_version"] = kFwVersion;
  o["proto"] = kProto;
  o["proto_minor"] = kProtoMinor;
  o["board"] = IGOR_BOARD_ID;
  o["chip"] = c.hal().chipModel();
  o["mac"] = c.hal().macAddress();
  o["mode"] = c.mode() == Mode::Run ? "run" : "test";
  o["reset_reason"] = c.hal().resetReason();
  o["uptime_ms"] = c.hal().millis();
  JsonArray caps = o["caps"].to<JsonArray>();
  size_t n;
  const CmdDef* t = commandTable(&n);
  for (size_t i = 0; i < n; i++) caps.add(t[i].name);
  if (c.hasConfig()) {
    JsonObject cfg = o["config"].to<JsonObject>();
    cfg["plan_hash"] = c.store().config().planHash;
    // B-12: an absent rev or title is null, not an empty string.
    if (c.store().config().rev.empty()) cfg["rev"] = nullptr;
    else cfg["rev"] = c.store().config().rev;
    if (c.store().config().title.empty()) cfg["title"] = nullptr;
    else cfg["title"] = c.store().config().title;
  } else {
    o["config"] = nullptr;
  }
}

void cmdPing(Core& c, JsonObjectConst, Reply& r) { r.res()["uptime_ms"] = c.hal().millis(); }

void cmdCancel(Core&, JsonObjectConst, Reply& r) { r.res()["cancelled"] = false; }

// Works in both modes (B-05). In run mode the rules would drive the outputs again, so release_all
// also stops run mode: the board is in test mode afterwards (firmware-protocol-questions.md F-04).
void cmdReleaseAll(Core& c, JsonObjectConst, Reply& r) {
  int n = 0;
  if (c.mode() == Mode::Run) {
    for (int g = 0; g < igor_pins::kGpioCount; g++)
      if (!c.pinIsSafe(g)) n++;
    c.setMode(Mode::Test, r);
    r.res()["released"] = n;
    r.res()["mode"] = "test";
    return;
  }
  r.res()["released"] = c.releaseAll(false);
}

void cmdModeSet(Core& c, JsonObjectConst q, Reply& r) {
  static const char* const kModes[] = {"test", "run"};
  int m;
  if (!argEnum(r, q, "mode", true, kModes, 2, 0, &m)) return;
  if (!c.setMode(m == 1 ? Mode::Run : Mode::Test, r)) return;
  r.res()["mode"] = kModes[m];
}

}  // namespace igor
