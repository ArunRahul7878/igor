// Contract section 8.2: gpio_read, gpio_write, gpio_pulse, line_probe, short_scan, adc_read, wait_edge.
#include <math.h>

#include "core.h"
#include "devices.h"
#include "params.h"

namespace igor {

using namespace igor_pins;

static const char* const kPulls[] = {"none", "up", "down"};
static const char* const kEdges[] = {"rising", "falling", "both"};
static Pull toPull(int i) { return i == 1 ? Pull::Up : (i == 2 ? Pull::Down : Pull::None); }
static EdgeMode toEdge(int i) { return i == 0 ? EdgeMode::Rising : (i == 1 ? EdgeMode::Falling : EdgeMode::Both); }

static constexpr uint32_t kSettleUs = 100;  // let an internal pull charge the line before reading

// Waits `ms` while serving the link. False if cancelled.
bool waitMs(Core& c, uint32_t ms) {
  uint64_t end = c.hal().micros() + (uint64_t)ms * 1000;
  while (c.hal().micros() < end)
    if (!c.service()) return false;
  return true;
}

void cmdGpioRead(Core& c, JsonObjectConst q, Reply& r) {
  bool strap;
  int pull, pin;
  if (!argBool(r, q, "allow_strapping", false, &strap)) return;
  if (!argEnum(r, q, "pull", false, kPulls, 3, 0, &pull)) return;
  if (!c.argPin(r, q, "pin", pull == 0 ? USE_IN : (USE_IN | USE_PULL), strap, &pin)) return;
  if (!c.checkPins(r, strap)) return;
  c.gIn(pin, toPull(pull));
  c.hal().delayUs(kSettleUs);
  r.res()["level"] = c.gRead(pin);
}

void cmdGpioWrite(Core& c, JsonObjectConst q, Reply& r) {
  bool strap;
  int pin;
  long level, hold;
  if (!argBool(r, q, "allow_strapping", false, &strap)) return;
  if (!c.argPin(r, q, "pin", USE_OUT, strap, &pin)) return;
  if (!argInt(r, q, "level", true, 0, 1, 0, &level)) return;
  if (!argInt(r, q, "hold_ms", false, 1, 5000, 1000, &hold)) return;
  if (!c.checkPins(r, strap)) return;
  c.gOut(pin, (int)level);
  c.addHold(pin, Core::HOLD_GPIO, (uint32_t)hold);
  r.res()["level"] = level;
}

void cmdGpioPulse(Core& c, JsonObjectConst q, Reply& r) {
  static const char* const kActive[] = {"high", "low"};
  bool strap;
  int pin, active;
  long onMs, offMs, count;
  if (!argBool(r, q, "allow_strapping", false, &strap)) return;
  if (!c.argPin(r, q, "pin", USE_OUT, strap, &pin)) return;
  if (!argEnum(r, q, "active", false, kActive, 2, 0, &active)) return;
  if (!argInt(r, q, "on_ms", false, 1, 2000, 200, &onMs)) return;
  if (!argInt(r, q, "off_ms", false, 1, 2000, 200, &offMs)) return;
  if (!argInt(r, q, "count", false, 1, 20, 3, &count)) return;
  if (!c.checkPins(r, strap)) return;
  int on = active == 0 ? 1 : 0;
  c.gOut(pin, !on);
  long done = 0;
  for (; done < count; done++) {
    c.gWrite(pin, on);
    bool ok = waitMs(c, (uint32_t)onMs);
    c.gWrite(pin, !on);
    if (!ok || !waitMs(c, (uint32_t)offMs)) {
      JsonObject d = r.fail("E_CANCELLED", "cancelled");
      d["count"] = done + (ok ? 1 : 0);
      return;
    }
  }
  r.res()["count"] = done;
}

void cmdLineProbe(Core& c, JsonObjectConst q, Reply& r) {
  bool strap;
  int pin;
  if (!argBool(r, q, "allow_strapping", false, &strap)) return;
  if (!c.argPin(r, q, "pin", USE_IN | USE_PULL, strap, &pin)) return;
  if (!c.checkPins(r, strap)) return;
  c.gIn(pin, Pull::Up);
  c.hal().delayUs(kSettleUs);
  int up = c.gRead(pin);
  c.gIn(pin, Pull::Down);
  c.hal().delayUs(kSettleUs);
  int down = c.gRead(pin);
  JsonObject o = r.res();
  o["with_pullup"] = up;
  o["with_pulldown"] = down;
  // Different readings: nothing external holds the line (contract 8.2).
  o["state"] = up != down ? "floating" : (up ? "pulled_or_driven_high" : "pulled_or_driven_low");
}

void cmdShortScan(Core& c, JsonObjectConst q, Reply& r) {
  bool strap;
  if (!argBool(r, q, "allow_strapping", false, &strap)) return;
  JsonVariantConst pv = q["pins"];
  if (pv.isNull()) {
    r.failParam("pins", "missing");
    return;
  }
  if (!pv.is<JsonArrayConst>()) {
    r.failParam("pins", "type");
    return;
  }
  JsonArrayConst arr = pv.as<JsonArrayConst>();
  if (arr.size() < 2 || arr.size() > 16) {
    JsonObject d = r.failParam("pins", "range");
    d["min"] = 2;
    d["max"] = 16;
    return;
  }
  int pins[16];
  int n = 0;
  for (JsonVariantConst e : arr) {
    if (!e.is<long long>() || e.is<bool>()) {
      r.failParam("pins", "type");
      return;
    }
    long long g = e.as<long long>();
    if (g < 0) {
      r.failParam("pins", "range");
      return;
    }
    pins[n] = g > 255 ? 255 : (int)g;
    c.queuePin("pins", pins[n], USE_IN);
    n++;
  }
  if (!c.checkPins(r, strap)) return;
  auto pullFor = [](int g, Pull p) { return pinIsInputOnly(g) ? Pull::None : p; };
  // stuck lines
  int withUp[16], withDown[16];
  for (int i = 0; i < n; i++) c.gIn(pins[i], pullFor(pins[i], Pull::Up));
  c.hal().delayUs(kSettleUs);
  for (int i = 0; i < n; i++) withUp[i] = c.gRead(pins[i]);
  for (int i = 0; i < n; i++) c.gIn(pins[i], pullFor(pins[i], Pull::Down));
  c.hal().delayUs(kSettleUs);
  for (int i = 0; i < n; i++) withDown[i] = c.gRead(pins[i]);
  JsonObject o = r.res();
  JsonArray shorts = o["shorts"].to<JsonArray>();
  JsonArray sl = o["stuck_low"].to<JsonArray>();
  JsonArray sh = o["stuck_high"].to<JsonArray>();
  for (int i = 0; i < n; i++) {
    if (pinIsInputOnly(pins[i])) continue;  // no internal pull: cannot be judged stuck
    if (withUp[i] == 0) sl.add(pins[i]);
    if (withDown[i] == 1) sh.add(pins[i]);
  }
  // shorts: drive one pin low at a time, the others are inputs with pull-ups
  bool pair[16][16] = {};
  for (int i = 0; i < n; i++) c.gIn(pins[i], pullFor(pins[i], Pull::Up));
  c.hal().delayUs(kSettleUs);
  for (int i = 0; i < n; i++) withUp[i] = c.gRead(pins[i]);
  for (int d = 0; d < n; d++) {
    if (pinIsInputOnly(pins[d])) continue;  // never a driver
    c.gOut(pins[d], 0);
    c.hal().delayUs(kSettleUs);
    for (int i = 0; i < n; i++) {
      if (i == d || withUp[i] == 0) continue;
      if (c.gRead(pins[i]) == 0) pair[d < i ? d : i][d < i ? i : d] = true;
    }
    c.gIn(pins[d], Pull::Up);
    c.hal().delayUs(kSettleUs);
    if (!c.service()) {
      r.fail("E_CANCELLED", "cancelled");
      return;
    }
  }
  for (int i = 0; i < n; i++)
    for (int j = i + 1; j < n; j++)
      if (pair[i][j]) {
        JsonArray p = shorts.add<JsonArray>();
        p.add(pins[i]);
        p.add(pins[j]);
      }
}

void cmdAdcRead(Core& c, JsonObjectConst q, Reply& r) {
  bool strap;
  int pin;
  long samples;
  if (!argBool(r, q, "allow_strapping", false, &strap)) return;
  if (!c.argPin(r, q, "pin", USE_IN, strap, &pin)) return;
  if (!argInt(r, q, "samples", false, 1, 256, 32, &samples)) return;
  int atten = 110;
  JsonVariantConst av = q["atten_db"];
  if (!av.isNull()) {
    if (!(av.is<double>() || av.is<long long>()) || av.is<bool>()) {
      r.failParam("atten_db", "type");
      return;
    }
    double a = av.as<double>();
    int t = (int)lround(a * 10);
    if (fabs(a * 10 - t) > 1e-6 || (t != 0 && t != 25 && t != 60 && t != 110)) {
      r.failParam("atten_db", "value");
      return;
    }
    atten = t;
  }
  if (!c.checkPins(r, strap)) return;
  if (!pinHasAdc(pin)) {
    JsonObject d = r.failParam("pin", "no_adc");
    d["pin"] = pin;
    return;
  }
  c.gIn(pin, Pull::None);
  c.markPeripheral(pin);
  long sumMv = 0, sumRaw = 0;
  int mvMin = 1 << 30, mvMax = -(1 << 30), rawMin = 1 << 30, rawMax = -1;
  for (long i = 0; i < samples; i++) {
    int raw, mv;
    if (!c.hal().adcRead((uint8_t)pin, atten, &raw, &mv)) {
      JsonObject d = r.fail("E_INTERNAL", "ADC read failed");
      d["reason"] = "adc";
      return;
    }
    sumMv += mv;
    sumRaw += raw;
    if (mv < mvMin) mvMin = mv;
    if (mv > mvMax) mvMax = mv;
    if (raw < rawMin) rawMin = raw;
    if (raw > rawMax) rawMax = raw;
    if ((i & 15) == 15 && !c.service()) {
      r.fail("E_CANCELLED", "cancelled");
      return;
    }
  }
  JsonObject o = r.res();
  o["mv"] = (long)lround((double)sumMv / samples);
  o["mv_min"] = mvMin;
  o["mv_max"] = mvMax;
  o["raw"] = (long)lround((double)sumRaw / samples);
  // Usable range for this attenuation from the board profile (gpio_electrical.adc.attenuations,
  // contract Clarifications to v1 C-03). No row for it: report saturation only.
  const AdcRange* range = nullptr;
  for (int k = 0; k < kAdcRangeCount; k++)
    if (kAdcRanges[k].atten_tenths_db == atten) range = &kAdcRanges[k];
  if (range == nullptr && atten == kAdcProfileAttenTenthsDb) {
    static const AdcRange kDefault = {kAdcProfileAttenTenthsDb, kAdcUsableMinMv, kAdcUsableMaxMv, 0};
    range = &kDefault;
  }
  bool clipped;
  if (range != nullptr) clipped = mvMin < range->usable_min_mv || mvMax > range->usable_max_mv;
  else clipped = rawMin <= 0 || rawMax >= 4095;
  o["clipped"] = clipped;
}

void cmdWaitEdge(Core& c, JsonObjectConst q, Reply& r) {
  bool strap;
  int pin, pull, edge;
  long timeout, glitch;
  if (!argBool(r, q, "allow_strapping", false, &strap)) return;
  if (!argEnum(r, q, "pull", true, kPulls, 3, 0, &pull)) return;
  if (!c.argPin(r, q, "pin", pull == 0 ? USE_IN : (USE_IN | USE_PULL), strap, &pin)) return;
  if (!argEnum(r, q, "edge", true, kEdges, 3, 0, &edge)) return;
  if (!argInt(r, q, "timeout_ms", false, 100, 30000, 10000, &timeout)) return;
  if (!argInt(r, q, "glitch_us", false, 0, 10000, 2000, &glitch)) return;
  if (!c.checkPins(r, strap)) return;
  c.gIn(pin, toPull(pull));
  c.hal().delayUs(kSettleUs);
  int idle = c.gRead(pin);
  EdgeFilter f;
  f.mode = toEdge(edge);
  f.glitchUs = (uint32_t)glitch;
  c.hal().captureStart(0, (uint8_t)pin, EdgeMode::Both);
  uint64_t t0 = c.hal().micros();
  bool seen = false;
  uint64_t first = 0;
  long count = 0;
  CaptureEdge buf[32];
  bool overflow = false;
  bool cancelled = false;
  for (;;) {
    size_t k = c.hal().captureDrain(0, buf, 32, &overflow);
    for (size_t i = 0; i < k; i++) {
      if (buf[i].t_us < t0) continue;
      if (seen && buf[i].t_us > first + 500000) continue;
      if (!seen && buf[i].t_us > t0 + (uint64_t)timeout * 1000) continue;
      if (f.push(buf[i])) {
        if (!seen) {
          seen = true;
          first = buf[i].t_us;
        }
        count++;
      }
    }
    uint64_t now = c.hal().micros();
    if (seen && now > first + 500000) break;
    if (!seen && now > t0 + (uint64_t)timeout * 1000) break;
    if (!c.service()) {
      cancelled = true;
      break;
    }
  }
  c.hal().captureStop(0);
  JsonObject o = cancelled ? r.fail("E_CANCELLED", "cancelled") : r.res();
  o["idle_level"] = idle;
  o["edge_seen"] = seen;
  if (seen) o["t_ms"] = (long)((first - t0) / 1000);
  else o["t_ms"] = nullptr;
  o["edge_count"] = count;
}

}  // namespace igor
