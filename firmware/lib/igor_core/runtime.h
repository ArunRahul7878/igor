// Run mode (contract sections 7 and 10): drivers, rule engine, displays, faults.
#pragma once
#include <ArduinoJson.h>

#include <string>
#include <vector>

#include "config.h"
#include "devices.h"

namespace igor {

class Core;

class Runtime {
 public:
  explicit Runtime(Core& c) : c_(c) {}
  ~Runtime();
  // Drives every output to its inactive level, then sets up inputs. The first sample follows in loop().
  void start(const RunConfig& cfg);
  void stop();
  void loop();
  bool active() const { return active_; }
  // read_now. Run mode: latest values (samples now if there are none yet). Test mode: sets up the
  // input devices, samples once; the caller restores the safe state.
  void readNow(const RunConfig& cfg, const std::vector<std::string>& refs, JsonObject values);

  // Test support
  uint32_t samplesTaken() const { return samples_; }

 private:
  struct Out {
    bool logicalOn = false;
    bool pattern = false;
    uint32_t onMs = 0, offMs = 0, remaining = 0;  // remaining 0 = forever
    bool phaseOn = false;
    uint32_t phaseStart = 0;
    uint32_t mutedUntil = 0;
    bool muted = false;
    int applied = -1;
  };
  struct Dev {
    std::vector<double> val;
    std::vector<bool> ok;
    bool faulted = false;
    bool ready = false;  // i2c init done / hx711 primed
    bool wrongId = false;  // i2c-generic: opts.id did not match (fault E_DEVICE_ID)
    Out out;
    // digital-in debounce
    int stable = -1, lastRaw = -1;
    uint32_t lastChange = 0;
    // pulse-count
    int ch = -1;
    EdgeFilter filter;
    uint32_t pcCount = 0;
    uint64_t pcSince = 0;
    // hx711
    uint32_t hxLastOk = 0;
    double hxRaw = 0;
    bool hxHaveRaw = false;
    double tare = 0;
    bool haveTare = false;
    // bme280
    Bme280Cal bme;
    bool bmeHum = true;
    // servo
    bool servoOn = false;
    // display
    bool shown = true;
    Ssd1306* oled = nullptr;
  };

  void setupInputs(bool withCapture);
  void sampleAll(bool runMode);
  bool sampleDevice(size_t i, bool runMode);
  void setReading(size_t i, const std::string& id, double v, bool valid);
  void evaluateRules();
  int evalCond(int ci, uint32_t now);
  void applyAction(const Action& a);
  void driveInactive(int dev);
  void driveOutputs(uint32_t now);
  void renderDisplays();
  bool i2cSelect(const Device& d);
  double calibrated(size_t i, double raw, bool* valid);
  void sendReadings();

  Core& c_;
  RunConfig cfg_;
  std::vector<Dev> dev_;
  std::vector<int> ruleState_;
  std::vector<uint32_t> condSince_;
  bool active_ = false;
  bool haveSample_ = false;
  uint32_t nextSample_ = 0;
  uint32_t samples_ = 0;
  int busSda_ = -1, busScl_ = -1;
  uint32_t busKhz_ = 0;
};

}  // namespace igor
