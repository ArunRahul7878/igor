#include "runtime.h"

#include <math.h>
#include <stdio.h>

#include "core.h"
#include "i2c_bus.h"
#include "params.h"

namespace igor {

static constexpr uint32_t kHxReadyWaitMs = 150;
static constexpr uint32_t kHxSilentMs = 1000;
static constexpr uint32_t kOneShotCountMs = 1000;  // read_now window for pulse-count in test mode

Runtime::~Runtime() {
  for (Dev& d : dev_) delete d.oled;
}

static bool hasSuffix(const std::string& s, const char* suf) {
  size_t n = strlen(suf);
  return s.size() >= n && s.compare(s.size() - n, n, suf) == 0;
}

void Runtime::start(const RunConfig& cfg) {
  stop();
  cfg_ = cfg;
  dev_.assign(cfg_.devices.size(), Dev());
  for (size_t i = 0; i < dev_.size(); i++) {
    dev_[i].val.assign(cfg_.devices[i].readings.size(), 0);
    dev_[i].ok.assign(cfg_.devices[i].readings.size(), false);
  }
  // Outputs inactive before anything else (contract 10, CT-21).
  for (size_t i = 0; i < dev_.size(); i++) driveInactive((int)i);
  setupInputs(true);
  ruleState_.assign(cfg_.rules.size(), -2);
  condSince_.assign(cfg_.conds.size(), 0);
  active_ = true;
  haveSample_ = false;
  nextSample_ = c_.hal().millis();
}

void Runtime::stop() {
  if (!active_) {
    for (Dev& d : dev_) {
      delete d.oled;
      d.oled = nullptr;
    }
    return;
  }
  for (size_t i = 0; i < dev_.size(); i++) {
    if (dev_[i].ch >= 0) c_.hal().captureStop(dev_[i].ch);
    if (dev_[i].servoOn) c_.hal().servoStop((uint8_t)cfg_.devices[i].pin("signal"));
    delete dev_[i].oled;
    dev_[i].oled = nullptr;
  }
  c_.hal().i2cEnd();
  busSda_ = busScl_ = -1;
  active_ = false;
}

void Runtime::driveInactive(int i) {
  const Device& d = cfg_.devices[(size_t)i];
  Dev& s = dev_[(size_t)i];
  if (d.driver == Driver::DigitalOut) {
    s.out.logicalOn = false;
    s.out.pattern = false;
    int inactive = d.activeHigh ? 0 : 1;
    if (s.out.applied < 0) c_.gOut(d.pin("signal"), inactive);
    else c_.gWrite(d.pin("signal"), inactive);
    s.out.applied = 0;
  } else if (d.driver == Driver::PwmServo) {
    if (s.servoOn) c_.hal().servoStop((uint8_t)d.pin("signal"));
    s.servoOn = false;
    c_.gReset(d.pin("signal"));
  } else if (d.driver == Driver::PulseEcho) {
    c_.gOut(d.pin("trig"), 0);
  } else if (d.driver == Driver::Hx711) {
    c_.gOut(d.pin("sck"), 0);
  }
}

void Runtime::setupInputs(bool withCapture) {
  int nextCh = 1;  // channel 0 is kept for pulse-echo
  for (size_t i = 0; i < dev_.size(); i++) {
    const Device& d = cfg_.devices[i];
    Dev& s = dev_[i];
    switch (d.driver) {
      case Driver::Adc:
        c_.gIn(d.pin("signal"), Pull::None);
        c_.markPeripheral(d.pin("signal"));
        break;
      case Driver::DigitalIn:
        c_.gIn(d.pin("signal"), d.pull);
        break;
      case Driver::PulseEcho:
        c_.gOut(d.pin("trig"), 0);
        c_.gIn(d.pin("echo"), Pull::None);
        break;
      case Driver::Hx711:
        c_.gOut(d.pin("sck"), 0);
        c_.gIn(d.pin("dout"), Pull::None);
        s.hxLastOk = c_.hal().millis();
        break;
      case Driver::PulseCount:
        c_.gIn(d.pin("signal"), d.pull);
        if (withCapture && nextCh < kCaptureChannels) {
          s.ch = nextCh++;
          s.filter.mode = d.edge;
          s.filter.glitchUs = d.glitchUs;
          c_.hal().captureStart(s.ch, (uint8_t)d.pin("signal"), d.edge);
          s.pcSince = c_.hal().micros();
        }
        break;
      default:
        break;
    }
  }
}

void Runtime::setReading(size_t i, const std::string& id, double v, bool valid) {
  const Device& d = cfg_.devices[i];
  for (size_t k = 0; k < d.readings.size(); k++)
    if (d.readings[k] == id) {
      dev_[i].val[k] = v;
      dev_[i].ok[k] = valid;
    }
}

double Runtime::calibrated(size_t i, double raw, bool* valid) {
  const Calibration* cal = c_.store().calibration(cfg_.devices[i].ref);
  const Dev& s = dev_[i];
  if (cfg_.devices[i].driver == Driver::Hx711) {
    if (cal == nullptr || cal->kind != Calibration::TareScale) {
      *valid = false;
      return 0;
    }
    *valid = true;
    return (raw - (s.haveTare ? s.tare : cal->offset)) * cal->scale;  // B-11: scale is units per count
  }
  if (cal == nullptr || cal->kind != Calibration::TwoPoint) {
    *valid = false;
    return 0;
  }
  *valid = true;
  return cal->outLo + (raw - cal->rawLo) * (cal->outHi - cal->outLo) / (cal->rawHi - cal->rawLo);
}

bool Runtime::i2cSelect(const Device& d) {
  int sda = d.pin("sda"), scl = d.pin("scl");
  if (sda == busSda_ && scl == busScl_ && d.khz == busKhz_) return true;
  c_.hal().i2cEnd();
  busSda_ = busScl_ = -1;
  if (!i2cOpen(c_, sda, scl, d.khz, "ok")) return false;
  busSda_ = sda;
  busScl_ = scl;
  busKhz_ = d.khz;
  return true;
}

// Returns false when the device did not answer (E_DEVICE_SILENT).
bool Runtime::sampleDevice(size_t i, bool runMode) {
  const Device& d = cfg_.devices[i];
  Dev& s = dev_[i];
  Hal& h = c_.hal();
  for (size_t k = 0; k < s.ok.size(); k++) s.ok[k] = false;
  switch (d.driver) {
    case Driver::Adc: {
      long sum = 0;
      for (int k = 0; k < d.samples; k++) {
        int raw, mv;
        if (!h.adcRead((uint8_t)d.pin("signal"), d.attenTenths, &raw, &mv)) return true;
        sum += mv;
      }
      double mv = (double)sum / d.samples;
      for (const std::string& id : d.readings) {
        if (hasSuffix(id, "_mv")) setReading(i, id, round(mv), true);
        else {
          bool ok;
          double v = calibrated(i, mv, &ok);
          setReading(i, id, round1(v), ok);
        }
      }
      return true;
    }
    case Driver::DigitalIn: {
      int lvl = s.stable >= 0 ? s.stable : c_.gRead(d.pin("signal"));
      int activeNow = (lvl == (d.activeHigh ? 1 : 0)) ? 1 : 0;
      for (const std::string& id : d.readings) setReading(i, id, activeNow, true);
      return true;
    }
    case Driver::PulseEcho: {
      int trig = d.pin("trig"), echo = d.pin("echo");
      h.captureStart(0, (uint8_t)echo, EdgeMode::Both);
      CaptureEdge buf[8];
      bool of;
      c_.gWrite(trig, 1);
      h.delayUs((uint32_t)d.samples);
      c_.gWrite(trig, 0);
      uint64_t t0 = h.micros(), rise = 0;
      long high = -1;
      while (high < 0 && h.micros() - t0 < (uint64_t)d.echoTimeoutMs * 1000) {
        size_t k = h.captureDrain(0, buf, 8, &of);
        for (size_t j = 0; j < k && high < 0; j++) {
          if (buf[j].t_us < t0) continue;
          if (buf[j].level == 1 && rise == 0) rise = buf[j].t_us;
          else if (buf[j].level == 0 && rise != 0) high = (long)(buf[j].t_us - rise);
        }
        h.idle();
      }
      h.captureStop(0);
      for (const std::string& id : d.readings) {
        if (high < 0) setReading(i, id, 0, false);  // no echo: out of range, not a fault
        else if (hasSuffix(id, "_us")) setReading(i, id, (double)high, true);
        else setReading(i, id, round1((double)high / d.usPerUnit), true);
      }
      return true;
    }
    case Driver::PulseCount: {
      if (s.ch < 0) {  // one-shot (test-mode read_now)
        s.ch = 1;
        s.filter = EdgeFilter();
        s.filter.mode = d.edge;
        s.filter.glitchUs = d.glitchUs;
        h.captureStart(s.ch, (uint8_t)d.pin("signal"), d.edge);
        s.pcSince = h.micros();
        s.pcCount = 0;
        uint64_t end = s.pcSince + (uint64_t)kOneShotCountMs * 1000;
        CaptureEdge buf[32];
        bool of;
        while (h.micros() < end) {
          size_t k = h.captureDrain(s.ch, buf, 32, &of);
          for (size_t j = 0; j < k; j++)
            if (buf[j].t_us >= s.pcSince && buf[j].t_us <= end && s.filter.push(buf[j])) s.pcCount++;
          h.idle();
        }
        h.captureStop(s.ch);
        s.ch = -1;
        uint64_t dt = end - s.pcSince;
        double hz = (double)s.pcCount * 1e6 / (double)dt / (d.edge == EdgeMode::Both ? 2 : 1);
        for (const std::string& id : d.readings) setReading(i, id, hasSuffix(id, "_hz") ? round1(hz) : (double)s.pcCount, true);
        return true;
      }
      uint64_t now = h.micros();
      uint64_t dt = now - s.pcSince;
      if (dt == 0) dt = 1;
      double hz = (double)s.pcCount * 1e6 / (double)dt / (d.edge == EdgeMode::Both ? 2 : 1);
      for (const std::string& id : d.readings) setReading(i, id, hasSuffix(id, "_hz") ? round1(hz) : (double)s.pcCount, true);
      s.pcCount = 0;
      s.pcSince = now;
      return true;
    }
    case Driver::Hx711: {
      int dout = d.pin("dout"), sck = d.pin("sck");
      int pulses = d.gain == 128 ? 25 : (d.gain == 32 ? 26 : 27);
      uint32_t t0 = h.millis();
      int reads = s.ready ? 1 : 2;  // the first conversion after setting the gain is discarded
      bool got = false;
      for (int k = 0; k < reads; k++) {
        while (c_.gRead(dout) != 0) {
          if (h.millis() - t0 >= kHxReadyWaitMs * (uint32_t)reads) break;
          h.idle();
        }
        if (c_.gRead(dout) != 0) break;
        int32_t v = hx711Shift(c_, dout, sck, pulses);
        if (k == reads - 1) {
          got = true;
          s.ready = true;
          s.hxRaw = v;
          s.hxHaveRaw = true;
          s.hxLastOk = h.millis();
        }
      }
      if (!got) {
        if (!runMode) return true;  // read_now in test mode: not ready gives null, not a fault
        if (h.millis() - s.hxLastOk > kHxSilentMs) return false;
        if (!s.hxHaveRaw) return true;
      }
      for (const std::string& id : d.readings) {
        if (id == "raw") setReading(i, id, s.hxRaw, true);
        else {
          bool ok;
          double w = calibrated(i, s.hxRaw, &ok);
          setReading(i, id, round1(w), ok);
        }
      }
      return true;
    }
    case Driver::Bme280: {
      if (!i2cSelect(d)) return false;
      uint8_t a = d.address;
      if (!s.ready) {
        uint8_t reg = 0xD0, id = 0;
        if (h.i2cTransfer(a, &reg, 1, &id, 1) != 0) return false;
        s.bmeHum = id == 0x60;
        uint8_t c1[26], c2[7];
        reg = 0x88;
        if (h.i2cTransfer(a, &reg, 1, c1, 26) != 0) return false;
        reg = 0xE1;
        if (s.bmeHum && h.i2cTransfer(a, &reg, 1, c2, 7) != 0) return false;
        if (!s.bmeHum)
          for (uint8_t& b : c2) b = 0;
        bme280DecodeCal(c1, c2, &s.bme);
        s.ready = true;
      }
      uint8_t hum[2] = {0xF2, 0x01}, meas[2] = {0xF4, 0x25};  // humidity x1, then T x1, P x1, forced mode
      if (h.i2cTransfer(a, hum, 2, nullptr, 0) != 0 || h.i2cTransfer(a, meas, 2, nullptr, 0) != 0) {
        s.ready = false;
        return false;
      }
      h.delayUs(10000);
      uint8_t reg = 0xF7, raw[8];
      if (h.i2cTransfer(a, &reg, 1, raw, 8) != 0) {
        s.ready = false;
        return false;
      }
      int32_t adcP = (int32_t)(((uint32_t)raw[0] << 12) | ((uint32_t)raw[1] << 4) | (raw[2] >> 4));
      int32_t adcT = (int32_t)(((uint32_t)raw[3] << 12) | ((uint32_t)raw[4] << 4) | (raw[5] >> 4));
      int32_t adcH = (int32_t)(((uint32_t)raw[6] << 8) | raw[7]);
      int32_t tFine;
      double t = bme280Temp(s.bme, adcT, &tFine) / 100.0;
      double p = bme280Press(s.bme, adcP, tFine) / 256.0 / 100.0;
      double hu = bme280Hum(s.bme, adcH, tFine) / 1024.0;
      setReading(i, "temperature_c", round(t * 100) / 100, true);
      setReading(i, "pressure_hpa", round(p * 100) / 100, true);
      setReading(i, "humidity_pct", round(hu * 10) / 10, s.bmeHum);
      return true;
    }
    case Driver::I2cGeneric: {
      if (!i2cSelect(d)) return false;
      uint8_t a = d.address;
      if (!s.ready) {
        for (const I2cInitStep& st : d.init) {
          uint8_t w[2] = {st.reg, st.value};
          if (h.i2cTransfer(a, w, 2, nullptr, 0) != 0) return false;
        }
        for (uint32_t ms = 0; ms < d.initDelayMs; ms += 10) h.delayUs(10000);
        if (d.hasId) {  // C-01: the chip must say who it is before any reading is trusted
          uint8_t reg = d.idReg, v = 0;
          s.wrongId = false;
          if (h.i2cTransfer(a, &reg, 1, &v, 1) != 0) return false;
          bool match = false;
          for (uint8_t e : d.idExpect) match = match || e == v;
          if (!match) {
            s.wrongId = true;
            return false;
          }
        }
        s.wrongId = false;
        s.ready = true;
      }
      if (d.reads.empty() && h.i2cProbe(a) != 0) {
        s.ready = false;
        return false;
      }
      for (const I2cReadSpec& r : d.reads) {
        uint8_t reg = r.reg, b[4];
        if (h.i2cTransfer(a, &reg, 1, b, r.len) != 0) {
          s.ready = false;
          return false;
        }
        uint32_t u = 0;
        for (int k = 0; k < r.len; k++) u = r.bigEndian ? (u << 8) | b[k] : u | ((uint32_t)b[k] << (8 * k));
        double raw;
        if (r.isSigned) {
          int bits = r.len * 8;
          int64_t sv = (int64_t)u;
          if (u & (1u << (bits - 1))) sv -= ((int64_t)1 << bits);
          raw = (double)sv;
        } else {
          raw = (double)u;
        }
        setReading(i, r.reading, round((raw * r.scale + r.offset) * 1000) / 1000, true);
      }
      return true;
    }
    case Driver::Ssd1306: {
      if (!runMode) return true;
      if (!i2cSelect(d)) return false;
      if (h.i2cProbe(d.address) != 0) {
        s.ready = false;
        return false;
      }
      return true;
    }
    default:
      return true;
  }
}

void Runtime::sampleAll(bool runMode) {
  for (size_t i = 0; i < dev_.size(); i++) {
    bool alive = sampleDevice(i, runMode);
    Dev& s = dev_[i];
    if (!alive) {
      for (size_t k = 0; k < s.ok.size(); k++) s.ok[k] = false;
      if (runMode && !s.faulted) {
        s.faulted = true;
        JsonDocument ev;
        ev["evt"] = "fault";
        ev["t_ms"] = c_.hal().millis();
        ev["ref"] = cfg_.devices[i].ref;
        ev["code"] = s.wrongId ? "E_DEVICE_ID" : "E_DEVICE_SILENT";
        c_.send(ev);
      }
    } else {
      s.faulted = false;
    }
  }
  samples_++;
  haveSample_ = true;
}

// 1 true, 0 false, -1 unknown (a reading is null)
int Runtime::evalCond(int ci, uint32_t now) {
  const Cond& cd = cfg_.conds[(size_t)ci];
  if (cd.kind == CondKind::Leaf) {
    const Device& d = cfg_.devices[(size_t)cd.dev];
    std::string id = cd.reading.substr(cd.reading.find('.') + 1);
    int k = -1;
    for (size_t j = 0; j < d.readings.size(); j++)
      if (d.readings[j] == id) k = (int)j;
    if (k < 0 || !dev_[(size_t)cd.dev].ok[(size_t)k]) {
      condSince_[(size_t)ci] = 0;
      return -1;
    }
    double v = dev_[(size_t)cd.dev].val[(size_t)k];
    bool t = false;
    switch (cd.op) {
      case Op::Lt: t = v < cd.value; break;
      case Op::Le: t = v <= cd.value; break;
      case Op::Gt: t = v > cd.value; break;
      case Op::Ge: t = v >= cd.value; break;
      case Op::Eq: t = v == cd.value; break;
      case Op::Ne: t = v != cd.value; break;
    }
    if (!t) {
      condSince_[(size_t)ci] = 0;
      return 0;
    }
    if (cd.forMs == 0) return 1;
    if (condSince_[(size_t)ci] == 0) condSince_[(size_t)ci] = now == 0 ? 1 : now;
    return now - condSince_[(size_t)ci] >= cd.forMs ? 1 : 0;
  }
  bool anyUnknown = false;
  int result = cd.kind == CondKind::All ? 1 : 0;
  for (int ch : cd.children) {
    int v = evalCond(ch, now);  // evaluate every child so for_ms timers stay current
    if (v < 0) anyUnknown = true;
    else if (cd.kind == CondKind::All && v == 0) result = 0;
    else if (cd.kind == CondKind::Any && v == 1) result = 2;
  }
  if (cd.kind == CondKind::All) return result == 0 ? 0 : (anyUnknown ? -1 : 1);
  return result == 2 ? 1 : (anyUnknown ? -1 : 0);
}

void Runtime::applyAction(const Action& a) {
  const Device& d = cfg_.devices[(size_t)a.dev];
  Dev& s = dev_[(size_t)a.dev];
  uint32_t now = c_.hal().millis();
  switch (a.act) {
    case Act::On:
      s.out.logicalOn = true;
      s.out.pattern = false;
      break;
    case Act::Off:
      s.out.logicalOn = false;
      s.out.pattern = false;
      break;
    case Act::Beep:
      s.out.pattern = true;
      s.out.onMs = a.onMs;
      s.out.offMs = a.offMs;
      s.out.remaining = a.count;
      s.out.phaseOn = true;
      s.out.phaseStart = now;
      s.out.logicalOn = true;
      break;
    case Act::Mute:
      s.out.muted = true;
      s.out.mutedUntil = now + a.forS * 1000;
      break;
    case Act::SetAngle: {
      int pin = d.pin("signal");
      if (!s.servoOn) {
        if (!c_.hal().servoStart((uint8_t)pin)) return;
        c_.markPeripheral(pin);
        s.servoOn = true;
      }
      c_.hal().servoWriteUs((uint8_t)pin, (uint32_t)lround(d.minUs + (d.maxUs - d.minUs) * a.deg / 180.0));
      break;
    }
    case Act::Release: driveInactive(a.dev); break;
    case Act::Show: s.shown = true; break;
    case Act::Clear: s.shown = false; break;
    case Act::Tare:
      if (s.hxHaveRaw) {
        s.tare = s.hxRaw;
        s.haveTare = true;
      }
      break;
  }
  driveOutputs(now);
}

void Runtime::driveOutputs(uint32_t now) {
  for (size_t i = 0; i < dev_.size(); i++) {
    const Device& d = cfg_.devices[i];
    if (d.driver != Driver::DigitalOut) continue;
    Out& o = dev_[i].out;
    if (o.muted && (int32_t)(now - o.mutedUntil) >= 0) o.muted = false;
    if (o.pattern) {
      uint32_t len = o.phaseOn ? o.onMs : o.offMs;
      if (now - o.phaseStart >= len) {
        o.phaseStart += len;
        if (o.phaseOn) {
          o.phaseOn = false;
          if (o.remaining > 0 && --o.remaining == 0) {
            o.pattern = false;
            o.logicalOn = false;
          }
        } else {
          o.phaseOn = true;
        }
      }
    }
    bool on = !o.muted && (o.pattern ? o.phaseOn : o.logicalOn);
    int level = on == d.activeHigh ? 1 : 0;
    if (o.applied != level) {
      c_.gWrite(d.pin("signal"), level);
      o.applied = level;
    }
  }
}

void Runtime::evaluateRules() {
  uint32_t now = c_.hal().millis();
  for (size_t r = 0; r < cfg_.rules.size(); r++) {
    const Rule& rule = cfg_.rules[r];
    int st = evalCond(rule.cond, now);
    if (st == ruleState_[r]) continue;
    ruleState_[r] = st;
    if (st == 1)
      for (const Action& a : rule.then_) applyAction(a);
    else if (st == 0)
      for (const Action& a : rule.otherwise) applyAction(a);
    else {
      // A reading is null (device silent): every output this rule drives goes inactive.
      for (const Action& a : rule.then_) driveInactive(a.dev);
      for (const Action& a : rule.otherwise) driveInactive(a.dev);
    }
    JsonDocument ev;
    ev["evt"] = "rule";
    ev["t_ms"] = now;
    ev["index"] = (int)r;
    ev["state"] = st == 1;  // the host's shape check wants a bool
    if (st < 0) ev["unknown"] = true;  // a reading in the condition is null
    c_.send(ev);
  }
}

static void formatValue(char* out, size_t n, double v, int dec) {
  if (dec < 0) dec = (v == floor(v)) ? 0 : 1;
  snprintf(out, n, "%.*f", dec, v);
}

void Runtime::renderDisplays() {
  for (const Display& dp : cfg_.displays) {
    const Device& d = cfg_.devices[(size_t)dp.dev];
    Dev& s = dev_[(size_t)dp.dev];
    if (s.faulted || !i2cSelect(d)) continue;
    if (s.oled == nullptr) {
      s.oled = new Ssd1306(c_.hal(), d.address, d.width, d.height);
      if (!s.oled->init()) continue;
    }
    s.oled->clear();
    int pitch = d.height >= 64 ? 16 : 16;
    int maxLines = d.height / pitch;
    if (s.shown) {
      for (size_t li = 0; li < dp.lines.size() && (int)li < maxLines; li++) {
        const std::string& src = dp.lines[li];
        std::string line;
        for (size_t i = 0; i < src.size();) {
          if (src[i] != '{') {
            line += src[i++];
            continue;
          }
          size_t j = src.find('}', i);
          std::string ph = src.substr(i + 1, j - i - 1);
          int dec = -1;
          size_t colon = ph.find(':');
          if (colon != std::string::npos) {
            dec = ph[colon + 1] - '0';
            ph = ph.substr(0, colon);
          }
          std::string ref = ph.substr(0, ph.find('.')), id = ph.substr(ph.find('.') + 1);
          int di = cfg_.findDevice(ref);
          char buf[24] = "--";
          if (di >= 0)
            for (size_t k = 0; k < cfg_.devices[(size_t)di].readings.size(); k++)
              if (cfg_.devices[(size_t)di].readings[k] == id && dev_[(size_t)di].ok[k]) formatValue(buf, sizeof buf, dev_[(size_t)di].val[k], dec);
          line += buf;
          i = j + 1;
        }
        if (line.size() > 21) line.resize(21);
        s.oled->text(0, (int)li * pitch + 2, line.c_str(), 1);
      }
    }
    if (!s.oled->flush()) {
      delete s.oled;
      s.oled = nullptr;
    }
  }
}

void Runtime::sendReadings() {
  JsonDocument ev;
  ev["evt"] = "reading";
  ev["t_ms"] = c_.hal().millis();
  JsonObject v = ev["values"].to<JsonObject>();
  for (size_t i = 0; i < dev_.size(); i++)
    for (size_t k = 0; k < cfg_.devices[i].readings.size(); k++) {
      std::string key = cfg_.devices[i].ref + "." + cfg_.devices[i].readings[k];
      if (dev_[i].ok[k]) v[key] = dev_[i].val[k];
      else v[key] = nullptr;
    }
  c_.send(ev);
}

void Runtime::loop() {
  if (!active_) return;
  Hal& h = c_.hal();
  uint32_t now = h.millis();
  // debounce digital inputs, drain pulse counters
  for (size_t i = 0; i < dev_.size(); i++) {
    const Device& d = cfg_.devices[i];
    Dev& s = dev_[i];
    if (d.driver == Driver::DigitalIn) {
      int raw = c_.gRead(d.pin("signal"));
      if (raw != s.lastRaw) {
        s.lastRaw = raw;
        s.lastChange = now;
      }
      if (s.stable < 0 || (raw != s.stable && now - s.lastChange >= d.debounceMs)) s.stable = raw;
    } else if (d.driver == Driver::PulseCount && s.ch >= 0) {
      CaptureEdge buf[32];
      bool of;
      size_t k;
      while ((k = h.captureDrain(s.ch, buf, 32, &of)) > 0)
        for (size_t j = 0; j < k; j++)
          if (buf[j].t_us >= s.pcSince && s.filter.push(buf[j])) s.pcCount++;
    }
  }
  driveOutputs(now);
  if ((int32_t)(now - nextSample_) >= 0) {
    nextSample_ += cfg_.sampleMs;
    if ((int32_t)(now - nextSample_) >= 0) nextSample_ = now + cfg_.sampleMs;  // fell behind: no burst
    sampleAll(true);
    evaluateRules();
    sendReadings();
    renderDisplays();
  }
}

void Runtime::readNow(const RunConfig& cfg, const std::vector<std::string>& refs, JsonObject values) {
  bool runMode = active_;
  if (!runMode) {
    cfg_ = cfg;
    dev_.assign(cfg_.devices.size(), Dev());
    for (size_t i = 0; i < dev_.size(); i++) {
      dev_[i].val.assign(cfg_.devices[i].readings.size(), 0);
      dev_[i].ok.assign(cfg_.devices[i].readings.size(), false);
    }
    setupInputs(false);
    for (size_t i = 0; i < dev_.size(); i++) {
      bool wanted = refs.empty();
      for (const std::string& r : refs)
        if (r == cfg_.devices[i].ref) wanted = true;
      if (wanted) sampleDevice(i, false);
    }
    c_.hal().i2cEnd();
    busSda_ = busScl_ = -1;
  } else if (!haveSample_) {
    sampleAll(true);
  }
  for (size_t i = 0; i < dev_.size(); i++) {
    bool wanted = refs.empty();
    for (const std::string& r : refs)
      if (r == cfg_.devices[i].ref) wanted = true;
    if (!wanted) continue;
    for (size_t k = 0; k < cfg_.devices[i].readings.size(); k++) {
      std::string key = cfg_.devices[i].ref + "." + cfg_.devices[i].readings[k];
      if (dev_[i].ok[k]) values[key] = dev_[i].val[k];
      else values[key] = nullptr;
    }
  }
  if (!runMode) {
    for (Dev& d : dev_) {
      delete d.oled;
      d.oled = nullptr;
    }
    dev_.clear();
  }
}

}  // namespace igor
