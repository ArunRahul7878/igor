// Fake board for native tests: a virtual clock, pins with external signals, shorts between pins,
// scripted waveforms, I2C devices, an HX711, ADC values, two storage slots and a serial link.
#pragma once
#include <ArduinoJson.h>

#include <algorithm>
#include <map>
#include <string>
#include <vector>

#include "hal.h"
#include "pins_generated.h"

namespace igor {

struct FakeI2cDev {
  uint8_t addr = 0;
  int sda = 21, scl = 22;
  uint8_t mem[256] = {0};
  bool silent = false;
  // MPU6050-style: data registers read 0 while (mem[sleepReg] & sleepMask) != 0
  int sleepReg = -1;
  uint8_t sleepMask = 0;
  int dataFrom = 0, dataTo = -1;
  std::vector<std::vector<uint8_t>> writes;
};

struct FakeHx711 {
  int dout = -1, sck = -1;
  bool present = false;
  uint64_t period = 100000;  // 10 samples per second
  uint64_t readyAt = 0;
  std::vector<int32_t> values;
  size_t next = 0;
  int bit = -1;  // -1 idle, 0..23 shifting
  uint32_t cur = 0;
  int pulses = 0;
  uint64_t highStart = 0;
  uint64_t maxHighUs = 0;
  bool sckHigh = false;
  int lastPulses = 0;
};

class FakeHal : public Hal {
 public:
  uint64_t now = 1000;  // microseconds
  // ---- time ----
  uint32_t millis() override {
    now += 1;
    return (uint32_t)(now / 1000);
  }
  uint64_t micros() override {
    now += 1;
    return now;
  }
  void delayUs(uint32_t us) override {
    if (us > maxDelayUs) maxDelayUs = us;
    now += us;
  }
  void idle() override { now += idleStepUs; }
  uint64_t idleStepUs = 20;
  uint32_t maxDelayUs = 0;

  // ---- serial ----
  struct Pending {
    uint64_t t;
    std::string bytes;
  };
  std::vector<Pending> input;
  std::string inBuf;
  void sendAt(uint64_t t, const std::string& s) { input.push_back({t, s}); }
  void send(const std::string& s) { sendAt(now, s); }
  size_t serialRead(uint8_t* buf, size_t max) override {
    for (size_t i = 0; i < input.size();) {
      if (input[i].t <= now) {
        inBuf += input[i].bytes;
        input.erase(input.begin() + (long)i);
      } else {
        i++;
      }
    }
    size_t n = std::min(max, inBuf.size());
    for (size_t i = 0; i < n; i++) buf[i] = (uint8_t)inBuf[i];
    inBuf.erase(0, n);
    return n;
  }
  struct OutLine {
    uint64_t t;
    std::string text;
  };
  std::vector<OutLine> out;
  std::string outPartial;
  size_t maxOutLine = 0;
  void serialWrite(const char* d, size_t n) override {
    for (size_t i = 0; i < n; i++) {
      if (d[i] == '\n') {
        maxOutLine = std::max(maxOutLine, outPartial.size() + 1);
        out.push_back({now, outPartial});
        outPartial.clear();
      } else {
        outPartial += d[i];
      }
    }
  }

  // ---- pins ----
  struct PinSim {
    int mode = 0;  // 0 input, 1 output, 2 peripheral
    Pull pull = Pull::None;
    int outLevel = 0;
    int ext = -1;     // external level that wins over internal pulls (-1 none)
    int net = -1;     // pins with the same net id are shorted together
    int floating = 0; // reading of a floating input
    std::vector<std::pair<uint64_t, int>> wave;  // transitions (t_us, level)
    int waveInitial = -1;
    uint32_t calls = 0;  // every HAL call that names this pin
    uint32_t outputs = 0, pulls = 0;
  };
  PinSim pin[40];

  int waveLevel(int g, uint64_t t) const {
    const PinSim& p = pin[g];
    if (p.waveInitial < 0) return -1;
    int lvl = p.waveInitial;
    for (const auto& e : p.wave) {
      if (e.first > t) break;
      lvl = e.second;
    }
    return lvl;
  }
  int externalLevel(int g) const {
    int w = waveLevel(g, now);
    if (w >= 0) return w;
    if (hx.present && g == hx.dout) return hxDout();
    return pin[g].ext;
  }
  int levelOf(int g) const {
    const PinSim& p = pin[g];
    if (p.mode == 1) return p.outLevel;
    if (p.net >= 0)
      for (int o = 0; o < 40; o++)
        if (o != g && pin[o].net == p.net && pin[o].mode == 1) return pin[o].outLevel;
    int e = externalLevel(g);
    if (e >= 0) return e;
    if (p.net >= 0)
      for (int o = 0; o < 40; o++)
        if (o != g && pin[o].net == p.net) {
          int e2 = externalLevel(o);
          if (e2 >= 0) return e2;
          if (pin[o].pull == Pull::Up) return 1;
          if (pin[o].pull == Pull::Down) return 0;
        }
    if (p.pull == Pull::Up) return 1;
    if (p.pull == Pull::Down) return 0;
    return p.floating;
  }

  void pinInput(uint8_t g, Pull pull) override {
    pin[g].calls++;
    if (pull != Pull::None) pin[g].pulls++;
    pin[g].mode = 0;
    pin[g].pull = pull;
  }
  void pinOutput(uint8_t g, int level) override {
    pin[g].calls++;
    pin[g].outputs++;
    pin[g].mode = 1;
    pin[g].pull = Pull::None;
    setOut(g, level);
  }
  void pinWrite(uint8_t g, int level) override {
    pin[g].calls++;
    setOut(g, level);
  }
  int pinRead(uint8_t g) override {
    pin[g].calls++;
    return levelOf(g);
  }
  void pinReset(uint8_t g) override {
    pin[g].calls++;
    pin[g].mode = 0;
    pin[g].pull = Pull::None;
  }
  bool isSafe(int g) const { return pin[g].mode == 0 && pin[g].pull == Pull::None; }

  int critical = 0;
  void criticalEnter() override { critical++; }
  void criticalExit() override { critical--; }

  // ---- ADC ----
  int adcMv[40] = {0};
  // The pin voltage, saturating at the profile's full scale for that attenuation (pins_generated.h).
  bool adcRead(uint8_t g, AttenTenthsDb atten, int* raw, int* mv) override {
    pin[g].calls++;
    int fs = 0;
    for (int k = 0; k < igor_pins::kAdcRangeCount; k++)
      if (igor_pins::kAdcRanges[k].atten_tenths_db == atten) fs = igor_pins::kAdcRanges[k].full_scale_mv;
    int v = adcMv[g] < 0 ? 0 : adcMv[g];
    if (fs > 0 && v > fs) v = fs;
    *mv = v;
    int r = fs > 0 ? (int)((long)v * 4095 / fs) : v * 4095 / 3900;
    *raw = r > 4095 ? 4095 : (r < 0 ? 0 : r);
    return true;
  }

  // ---- I2C ----
  std::vector<FakeI2cDev> i2c;
  int busSda = -1, busScl = -1;
  uint32_t busHz = 0;
  bool i2cBegin(uint8_t sda, uint8_t scl, uint32_t hz) override {
    pin[sda].calls++;
    pin[scl].calls++;
    pin[sda].mode = 2;
    pin[scl].mode = 2;
    busSda = sda;
    busScl = scl;
    busHz = hz;
    return true;
  }
  FakeI2cDev* dev(uint8_t addr) {
    for (FakeI2cDev& d : i2c)
      if (d.addr == addr && d.sda == busSda && d.scl == busScl && !d.silent) return &d;
    return nullptr;
  }
  int i2cProbe(uint8_t addr) override {
    if (busSda < 0) return 2;
    return dev(addr) ? 0 : 1;
  }
  int i2cTransfer(uint8_t addr, const uint8_t* w, size_t wl, uint8_t* r, size_t rl) override {
    if (busSda < 0) return 2;
    FakeI2cDev* d = dev(addr);
    if (!d) return 1;
    now += 100 * (wl + rl + 1);  // about 100 kHz
    if (wl >= 2) {
      d->writes.push_back(std::vector<uint8_t>(w, w + wl));
      if (d->sleepReg >= 0 || wl == 2) d->mem[w[0]] = w[1];
    }
    if (rl > 0 && wl >= 1) {
      bool asleep = d->sleepReg >= 0 && (d->mem[d->sleepReg] & d->sleepMask);
      for (size_t i = 0; i < rl; i++) {
        int reg = (w[0] + (int)i) & 0xFF;
        r[i] = (asleep && reg >= d->dataFrom && reg <= d->dataTo) ? 0 : d->mem[reg];
      }
    }
    return 0;
  }
  void i2cEnd() override { busSda = busScl = -1; }

  // ---- capture ----
  struct Cap {
    bool on = false;
    int pin = -1;
    EdgeMode mode = EdgeMode::Both;
    uint64_t since = 0;
    bool overflow = false;
  } cap[kCaptureChannels];
  size_t ringSize = 1024;
  bool captureStart(int ch, uint8_t g, EdgeMode m) override {
    pin[g].calls++;
    cap[ch] = Cap{true, g, m, now, false};
    return true;
  }
  size_t captureDrain(int ch, CaptureEdge* outE, size_t max, bool* overflow) override {
    Cap& c = cap[ch];
    if (!c.on) return 0;
    std::vector<CaptureEdge> pend;
    const PinSim& p = pin[c.pin];
    int prev = waveLevel(c.pin, c.since);
    for (const auto& e : p.wave) {
      if (e.first <= c.since) continue;
      if (e.first > now) break;
      if (e.second == prev) continue;
      prev = e.second;
      if (c.mode == EdgeMode::Rising && e.second != 1) continue;
      if (c.mode == EdgeMode::Falling && e.second != 0) continue;
      pend.push_back(CaptureEdge{e.first, (uint8_t)e.second});
    }
    if (pend.size() > ringSize) {  // the ISR ring would have filled
      c.overflow = true;
      pend.resize(ringSize);
    }
    size_t n = std::min(max, pend.size());
    for (size_t i = 0; i < n; i++) outE[i] = pend[i];
    if (n > 0) c.since = pend[n - 1].t_us;
    else if (pend.empty()) c.since = now;
    *overflow = c.overflow;
    return n;
  }
  void captureStop(int ch) override { cap[ch].on = false; }

  // ---- servo ----
  std::map<int, std::vector<uint32_t>> servoUs;
  bool servoActive[40] = {false};
  bool servoStart(uint8_t g) override {
    pin[g].calls++;
    pin[g].outputs++;
    pin[g].mode = 2;
    servoActive[g] = true;
    return true;
  }
  void servoWriteUs(uint8_t g, uint32_t us) override { servoUs[g].push_back(us); }
  void servoStop(uint8_t g) override { servoActive[g] = false; }

  // ---- storage ----
  std::map<int, std::vector<uint8_t>> slot;
  long tornWriteBytes = -1;  // >= 0: the next write stops after this many bytes (power loss)
  bool storeWrite(int s, const uint8_t* d, size_t n) override {
    if (tornWriteBytes >= 0) {
      size_t k = std::min((size_t)tornWriteBytes, n);
      slot[s] = std::vector<uint8_t>(d, d + k);
      tornWriteBytes = -1;
      powerLost = true;
      return false;
    }
    slot[s] = std::vector<uint8_t>(d, d + n);
    return true;
  }
  bool powerLost = false;
  long storeRead(int s, uint8_t* buf, size_t cap) override {
    auto it = slot.find(s);
    if (it == slot.end() || it->second.size() > cap) return -1;
    std::copy(it->second.begin(), it->second.end(), buf);
    return (long)it->second.size();
  }

  // ---- system ----
  std::string reset = "poweron";
  const char* resetReason() override { return reset.c_str(); }
  const char* chipModel() override { return "ESP32-D0WD (fake)"; }
  const char* macAddress() override { return "00:00:00:00:00:00"; }

  // ---- HX711 sim ----
  FakeHx711 hx;
  int hxDout() const {
    if (hx.bit >= 0) return (int)((hx.cur >> (23 - hx.bit)) & 1);
    return now >= hx.readyAt ? 0 : 1;
  }
  void setOut(int g, int level) {
    int before = pin[g].outLevel;
    pin[g].outLevel = level;
    if (hx.present && g == hx.sck) hxClock(before, level);
    if (g == echoTrig && echoPin >= 0 && before == 1 && level == 0 && echoHighUs > 0) {
      if (pin[echoPin].waveInitial < 0) pin[echoPin].waveInitial = 0;
      pin[echoPin].wave.push_back({now + echoDelayUs, 1});
      pin[echoPin].wave.push_back({now + echoDelayUs + echoHighUs, 0});
    }
  }
  // HC-SR04-style responder: a trigger pulse on echoTrig produces a high pulse on echoPin.
  int echoTrig = -1, echoPin = -1;
  uint64_t echoDelayUs = 450, echoHighUs = 0;
  void hxClock(int before, int level) {
    if (before == 0 && level == 1) {
      hx.highStart = now;
      if (hx.bit < 0 && now >= hx.readyAt) {  // DOUT was low: a new conversion is clocked out
        hx.pulses = 0;
        hx.cur = (uint32_t)(hx.values.empty() ? 0 : hx.values[hx.next % hx.values.size()]) & 0xFFFFFF;
        hx.next++;
        hx.bit = 0;
        hx.readyAt = now + hx.period;
      } else if (hx.bit >= 0) {
        hx.bit++;
        if (hx.bit >= 24) hx.bit = -1;
      }
      hx.pulses++;
    } else if (before == 1 && level == 0) {
      uint64_t hi = now - hx.highStart;
      if (hi > hx.maxHighUs) hx.maxHighUs = hi;
      if (hx.pulses >= 25 && hx.bit < 0) {
        hx.lastPulses = hx.pulses;
        hx.readyAt = now + hx.period;
      }
    }
  }

  // ---- signal helpers ----
  // Square wave on g: starts high, falls at t0 + k*period, rises half a period later.
  void square(int g, uint64_t t0, double hz, uint64_t durUs) {
    uint64_t period = (uint64_t)(1e6 / hz);
    pin[g].waveInitial = 1;
    for (uint64_t t = t0; t + period / 2 < t0 + durUs; t += period) {
      pin[g].wave.push_back({t, 0});
      pin[g].wave.push_back({t + period / 2, 1});
    }
  }
  void edgeAt(int g, uint64_t t, int level) {
    if (pin[g].waveInitial < 0) pin[g].waveInitial = level ? 0 : 1;
    pin[g].wave.push_back({t, level});
    std::sort(pin[g].wave.begin(), pin[g].wave.end());
  }
};

}  // namespace igor
