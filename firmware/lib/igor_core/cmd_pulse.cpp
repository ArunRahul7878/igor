// Contract sections 8.4 (hx711_read), 8.5 (pulse_echo, count_pulses; section 9) and 8.6 (servo).
#include <math.h>

#include "core.h"
#include "devices.h"
#include "i2c_bus.h"
#include "params.h"

namespace igor {

static constexpr uint32_t kSettleUs = 100;
static constexpr uint32_t kHx711SampleWaitMs = 150;  // contract 8.4: samples x 150 ms

// ================================================================ hx711_read
static bool hxWaitReady(Core& c, int dout, uint32_t timeoutMs, uint64_t* tReady, bool* cancelled) {
  uint64_t t0 = c.hal().micros();
  for (;;) {
    if (c.gRead(dout) == 0) {
      *tReady = c.hal().micros();
      return true;
    }
    if (c.hal().micros() - t0 >= (uint64_t)timeoutMs * 1000) return false;
    if (!c.service()) {
      *cancelled = true;
      return false;
    }
  }
}

void cmdHx711Read(Core& c, JsonObjectConst q, Reply& r) {
  bool strap;
  int dout, sck;
  long samples, gain, readyTimeout;
  if (!argBool(r, q, "allow_strapping", false, &strap)) return;
  if (!c.argPin(r, q, "dout", USE_IN, strap, &dout)) return;
  if (!c.argPin(r, q, "sck", USE_OUT, strap, &sck)) return;
  if (!argInt(r, q, "samples", false, 1, 80, 10, &samples)) return;
  if (!argInt(r, q, "gain", false, 32, 128, 128, &gain)) return;
  if (gain != 128 && gain != 64 && gain != 32) {
    r.failParam("gain", "value");
    return;
  }
  if (!argInt(r, q, "ready_timeout_ms", false, 100, 3000, 1000, &readyTimeout)) return;
  if (!c.checkPins(r, strap)) return;
  int pulses = gain == 128 ? 25 : (gain == 32 ? 26 : 27);
  c.gOut(sck, 0);  // SCK idles low; high for > 60 us would power the HX711 down
  c.gIn(dout, Pull::None);
  c.hal().delayUs(kSettleUs);

  uint64_t t0 = c.hal().micros(), tReady = 0;
  bool cancelled = false;
  bool ready = hxWaitReady(c, dout, (uint32_t)readyTimeout, &tReady, &cancelled);
  std::vector<int32_t> vals;
  std::vector<uint64_t> times;
  if (ready) {
    hx711Shift(c, dout, sck, pulses);  // first conversion after a gain setting: discarded
    while ((long)vals.size() < samples && !cancelled) {
      uint64_t t;
      if (!hxWaitReady(c, dout, kHx711SampleWaitMs, &t, &cancelled)) break;
      vals.push_back(hx711Shift(c, dout, sck, pulses));
      times.push_back(t);
    }
  }
  JsonObject o = cancelled ? r.fail("E_CANCELLED", "cancelled") : r.res();
  o["ready"] = ready;
  if (ready) o["ready_ms"] = (long)((tReady - t0) / 1000);
  else o["ready_ms"] = nullptr;
  JsonArray a = o["samples"].to<JsonArray>();
  if (vals.empty()) {
    o["mean"] = 0;  // B-09: numbers, not null, so the host's shape check holds
    o["noise_pp"] = 0;
    o["saturated"] = false;
    o["stuck"] = false;
    o["samples_per_s"] = 0;
    return;
  }
  int32_t mn = vals[0], mx = vals[0];
  double sum = 0;
  bool sat = false;
  for (int32_t v : vals) {
    a.add(v);
    sum += v;
    if (v < mn) mn = v;
    if (v > mx) mx = v;
    if (v == 8388607 || v == -8388608) sat = true;
  }
  o["mean"] = round1(sum / (double)vals.size());
  o["noise_pp"] = (long)mx - (long)mn;
  o["saturated"] = sat;
  o["stuck"] = vals.size() >= 2 && mn == mx;
  if (vals.size() >= 2 && times.back() > times.front())
    o["samples_per_s"] = round1((double)(vals.size() - 1) * 1e6 / (double)(times.back() - times.front()));
  else
    o["samples_per_s"] = 0;
}

// ================================================================ pulse_echo
void cmdPulseEcho(Core& c, JsonObjectConst q, Reply& r) {
  bool strap;
  int trig, echo;
  long trigUs, timeout, repeats, gap;
  if (!argBool(r, q, "allow_strapping", false, &strap)) return;
  if (!c.argPin(r, q, "trig", USE_OUT, strap, &trig)) return;
  if (!c.argPin(r, q, "echo", USE_IN, strap, &echo)) return;
  if (!argInt(r, q, "trig_us", false, 5, 1000, 10, &trigUs)) return;
  if (!argInt(r, q, "timeout_ms", false, 10, 200, 60, &timeout)) return;
  if (!argInt(r, q, "repeats", false, 1, 20, 5, &repeats)) return;
  if (!argInt(r, q, "gap_ms", false, 20, 500, 60, &gap)) return;
  if (!c.checkPins(r, strap)) return;
  c.gOut(trig, 0);
  c.gIn(echo, Pull::None);
  c.hal().delayUs(kSettleUs);
  int idle = c.gRead(echo);
  c.hal().captureStart(0, (uint8_t)echo, EdgeMode::Both);
  std::vector<long> echoes;
  bool cancelled = false;
  CaptureEdge buf[16];
  bool overflow = false;
  for (long i = 0; i < repeats && !cancelled; i++) {
    while (c.hal().captureDrain(0, buf, 16, &overflow) > 0) {
    }
    c.gWrite(trig, 1);
    c.hal().delayUs((uint32_t)trigUs);
    c.gWrite(trig, 0);
    uint64_t t0 = c.hal().micros();
    uint64_t rise = 0;
    long high = -1;
    while (high < 0) {
      size_t k = c.hal().captureDrain(0, buf, 16, &overflow);
      for (size_t j = 0; j < k && high < 0; j++) {
        if (buf[j].t_us < t0) continue;
        if (buf[j].level == 1 && rise == 0) rise = buf[j].t_us;
        else if (buf[j].level == 0 && rise != 0) high = (long)(buf[j].t_us - rise);
      }
      if (high >= 0) break;
      if (c.hal().micros() - t0 >= (uint64_t)timeout * 1000) break;
      if (!c.service()) {
        cancelled = true;
        break;
      }
    }
    echoes.push_back(high);
    if (!cancelled && i + 1 < repeats && !waitMs(c, (uint32_t)gap)) cancelled = true;
  }
  c.hal().captureStop(0);
  JsonObject o = cancelled ? r.fail("E_CANCELLED", "cancelled") : r.res();
  JsonArray a = o["echoes_us"].to<JsonArray>();
  long valid = 0;
  for (long e : echoes) {
    if (e < 0) a.add(nullptr);
    else {
      a.add(e);
      valid++;
    }
  }
  o["valid"] = valid;
  o["echo_idle_level"] = idle;
}

// ================================================================ count_pulses (section 9)
void cmdCountPulses(Core& c, JsonObjectConst q, Reply& r) {
  static const char* const kPulls[] = {"none", "up", "down"};
  static const char* const kEdges[] = {"rising", "falling", "both"};
  bool strap;
  int pin, pull, edge;
  long window, glitch, progress, stopAfter;
  if (!argBool(r, q, "allow_strapping", false, &strap)) return;
  if (!argEnum(r, q, "pull", true, kPulls, 3, 0, &pull)) return;
  if (!c.argPin(r, q, "pin", pull == 0 ? USE_IN : (USE_IN | USE_PULL), strap, &pin)) return;
  if (!argEnum(r, q, "edge", false, kEdges, 3, 1, &edge)) return;
  if (!argInt(r, q, "window_ms", false, 10, 10000, 2000, &window)) return;
  if (!argInt(r, q, "glitch_us", false, 0, 10000, 100, &glitch)) return;
  if (!argInt(r, q, "progress_ms", false, 0, 1000, 0, &progress)) return;
  if (progress != 0 && progress < 100) {
    JsonObject d = r.failParam("progress_ms", "range");
    d["min"] = 100;
    d["max"] = 1000;
    return;
  }
  if (!argInt(r, q, "stop_after", false, 0, 1000000, 0, &stopAfter)) return;
  if (!c.checkPins(r, strap)) return;
  EdgeMode mode = edge == 0 ? EdgeMode::Rising : (edge == 1 ? EdgeMode::Falling : EdgeMode::Both);
  c.gIn(pin, pull == 1 ? Pull::Up : (pull == 2 ? Pull::Down : Pull::None));
  c.hal().delayUs(kSettleUs);
  int levelStart = c.gRead(pin);
  EdgeFilter f;
  f.mode = mode;
  f.glitchUs = (uint32_t)glitch;
  if (!c.hal().captureStart(0, (uint8_t)pin, mode)) {
    r.fail("E_INTERNAL", "edge capture failed to start")["reason"] = "capture";
    return;
  }
  uint64_t t0 = c.hal().micros();
  uint64_t windowUs = (uint64_t)window * 1000, endUs = 0;
  long count = 0;
  long long firstEdge = -1;
  uint64_t lastDir[2] = {0, 0};
  bool haveDir[2] = {false, false};
  uint64_t pMin = UINT64_MAX, pMax = 0, pSum = 0, pN = 0;
  bool overflow = false, cancelled = false, stopped = false;
  uint64_t nextProgress = progress > 0 ? t0 + (uint64_t)progress * 1000 : UINT64_MAX;
  CaptureEdge buf[64];
  while (!stopped) {
    size_t k = c.hal().captureDrain(0, buf, 64, &overflow);
    for (size_t i = 0; i < k && !stopped; i++) {
      const CaptureEdge& e = buf[i];
      if (e.t_us < t0 || e.t_us - t0 > windowUs) continue;
      if (!f.push(e)) continue;
      count++;
      if (firstEdge < 0) firstEdge = (long long)(e.t_us - t0);
      int dir = e.level ? 1 : 0;
      if (haveDir[dir]) {
        uint64_t p = e.t_us - lastDir[dir];
        if (p < pMin) pMin = p;
        if (p > pMax) pMax = p;
        pSum += p;
        pN++;
      }
      haveDir[dir] = true;
      lastDir[dir] = e.t_us;
      if (stopAfter > 0 && count >= stopAfter) {
        stopped = true;
        endUs = e.t_us - t0;
      }
    }
    if (stopped) break;
    uint64_t now = c.hal().micros();
    if (now - t0 >= windowUs) {
      // drain once more for edges inside the window that were still in flight
      size_t k2 = c.hal().captureDrain(0, buf, 64, &overflow);
      for (size_t i = 0; i < k2; i++) {
        const CaptureEdge& e = buf[i];
        if (e.t_us < t0 || e.t_us - t0 > windowUs || !f.push(e)) continue;
        count++;
        if (firstEdge < 0) firstEdge = (long long)(e.t_us - t0);
        int dir = e.level ? 1 : 0;
        if (haveDir[dir]) {
          uint64_t p = e.t_us - lastDir[dir];
          if (p < pMin) pMin = p;
          if (p > pMax) pMax = p;
          pSum += p;
          pN++;
        }
        haveDir[dir] = true;
        lastDir[dir] = e.t_us;
      }
      endUs = windowUs;
      break;
    }
    if (now >= nextProgress) {
      JsonDocument ev;
      ev["evt"] = "pulses";
      ev["id"] = c.runningId();
      ev["count"] = count;
      ev["t_ms"] = (long)((now - t0) / 1000);
      ev["level"] = c.gRead(pin);
      c.send(ev);
      nextProgress += (uint64_t)progress * 1000;
    }
    if (!c.service()) {
      cancelled = true;
      endUs = c.hal().micros() - t0;
      if (endUs > windowUs) endUs = windowUs;
      break;
    }
  }
  c.hal().captureStop(0);
  int levelEnd = c.gRead(pin);
  JsonObject o = cancelled ? r.fail("E_CANCELLED", "cancelled") : r.res();
  if (endUs == 0) endUs = 1;
  o["count"] = count;
  o["elapsed_ms"] = (long)((endUs + 500) / 1000);
  double hz = (double)count * 1e6 / (double)endUs;
  if (mode == EdgeMode::Both) hz /= 2;
  o["hz"] = round1(hz);
  if (pN == 0 || overflow) {
    o["period_us"] = nullptr;
  } else {
    JsonObject p = o["period_us"].to<JsonObject>();
    p["min"] = (long)pMin;
    p["avg"] = (long)((pSum + pN / 2) / pN);
    p["max"] = (long)pMax;
  }
  if (firstEdge >= 0) o["first_edge_ms"] = (long)(firstEdge / 1000);
  else o["first_edge_ms"] = nullptr;
  o["level_start"] = levelStart;
  o["level_end"] = levelEnd;
  o["rejected"] = (long)f.rejected;
  if (count == 0 && levelStart == levelEnd) o["stuck"] = levelStart ? "high" : "low";
  else o["stuck"] = nullptr;
  o["overflow"] = overflow;
}

// ================================================================ servo
void cmdServoWrite(Core& c, JsonObjectConst q, Reply& r) {
  bool strap;
  int pin;
  long us, hold;
  if (!argBool(r, q, "allow_strapping", false, &strap)) return;
  if (!c.argPin(r, q, "pin", USE_OUT, strap, &pin)) return;
  if (!argInt(r, q, "us", true, 500, 2500, 1500, &us)) return;
  if (!argInt(r, q, "hold_ms", false, 100, 5000, 1000, &hold)) return;
  if (!c.checkPins(r, strap)) return;
  c.dropHoldsOn(pin);
  if (!c.hal().servoStart((uint8_t)pin)) {
    r.fail("E_INTERNAL", "servo PWM failed to start")["reason"] = "pwm";
    return;
  }
  c.markPeripheral(pin);
  c.hal().servoWriteUs((uint8_t)pin, (uint32_t)us);
  c.addHold(pin, Core::HOLD_SERVO, (uint32_t)hold);
  r.res()["us"] = us;
}

void cmdServoSweep(Core& c, JsonObjectConst q, Reply& r) {
  bool strap;
  int pin;
  long from, to, stepUs, stepMs, endUs;
  if (!argBool(r, q, "allow_strapping", false, &strap)) return;
  if (!c.argPin(r, q, "pin", USE_OUT, strap, &pin)) return;
  if (!argInt(r, q, "from_us", true, 500, 2500, 0, &from)) return;
  if (!argInt(r, q, "to_us", true, 500, 2500, 0, &to)) return;
  if (!argInt(r, q, "step_us", false, 5, 200, 20, &stepUs)) return;
  if (!argInt(r, q, "step_ms", false, 5, 200, 20, &stepMs)) return;
  if (!argInt(r, q, "end_us", false, 500, 2500, 1500, &endUs)) return;
  const uint32_t kSettleMs = 300;  // time for the horn to reach end_us before the pin is released
  long span = to > from ? to - from : from - to;
  long stepsOneWay = (span + stepUs - 1) / stepUs;
  long totalSteps = 2 * stepsOneWay + 2;  // there, back, and end_us (plus the start position)
  if ((uint64_t)totalSteps * (uint64_t)stepMs + kSettleMs > 29000) {
    JsonObject d = r.failParam("step_ms", "too_long");
    d["max_ms"] = 30000;
    return;
  }
  if (!c.checkPins(r, strap)) return;
  c.dropHoldsOn(pin);
  if (!c.hal().servoStart((uint8_t)pin)) {
    r.fail("E_INTERNAL", "servo PWM failed to start")["reason"] = "pwm";
    return;
  }
  c.markPeripheral(pin);
  long steps = 0;
  bool cancelled = false;
  auto go = [&](long us, uint32_t waitFor) {
    if (cancelled) return;
    c.hal().servoWriteUs((uint8_t)pin, (uint32_t)us);
    steps++;
    if (!waitMs(c, waitFor)) cancelled = true;
  };
  long dir = to >= from ? 1 : -1;
  go(from, (uint32_t)stepMs);
  for (long i = 1; i <= stepsOneWay && !cancelled; i++) {
    long us = from + dir * i * stepUs;
    if ((dir > 0 && us > to) || (dir < 0 && us < to)) us = to;
    go(us, (uint32_t)stepMs);
  }
  for (long i = stepsOneWay - 1; i >= 0 && !cancelled; i--) go(from + dir * i * stepUs, (uint32_t)stepMs);
  go(endUs, kSettleMs);
  c.hal().servoStop((uint8_t)pin);
  JsonObject o = cancelled ? r.fail("E_CANCELLED", "cancelled") : r.res();
  o["steps"] = steps;
  o["done"] = !cancelled;
}

}  // namespace igor
