// Run-mode config: validation (contract section 10), pins_echo, atomic A/B storage (CT-20).
#pragma once
#include <ArduinoJson.h>
#include <stdint.h>

#include <string>
#include <vector>

#include "hal.h"

namespace igor {

enum class Driver : uint8_t { Adc, DigitalIn, DigitalOut, PwmServo, PulseEcho, PulseCount, Hx711, I2cGeneric, Bme280, Ssd1306 };
const char* driverName(Driver d);
bool driverIsI2c(Driver d);

struct PinEcho {
  std::string role;
  int gpio;
};

// Declarative register steps for i2c-generic (docs/contracts/firmware-protocol-questions.md, Q1).
struct I2cInitStep {
  uint8_t reg;
  uint8_t value;
};
struct I2cReadSpec {
  std::string reading;
  uint8_t reg;
  uint8_t len;      // 1, 2 or 4
  bool isSigned;
  bool bigEndian;
  double scale;     // value = raw * scale + offset
  double offset;
};

struct Device {
  std::string ref;
  Driver driver;
  std::vector<PinEcho> pins;  // in the order parsed
  int pin(const char* role) const;
  std::vector<std::string> readings;
  // options (validated, defaults applied)
  int attenTenths = 110;
  int samples = 8;
  bool activeHigh = true;
  Pull pull = Pull::None;
  uint32_t debounceMs = 20;
  int minUs = 0, maxUs = 0;  // pwm-servo (required, from the card)
  uint32_t echoTimeoutMs = 60;
  bool hasUsPerUnit = false;
  double usPerUnit = 0;
  EdgeMode edge = EdgeMode::Falling;
  uint32_t glitchUs = 100;
  int gain = 128;
  uint8_t address = 0;
  uint32_t khz = 100;
  int width = 128, height = 64;
  std::vector<I2cInitStep> init;
  uint32_t initDelayMs = 0;
  bool hasId = false;               // opts.id: identity check after init (C-01)
  uint8_t idReg = 0;
  std::vector<uint8_t> idExpect;
  std::vector<I2cReadSpec> reads;
};

enum class CondKind : uint8_t { Leaf, All, Any };
enum class Op : uint8_t { Lt, Le, Gt, Ge, Eq, Ne };
struct Cond {
  CondKind kind = CondKind::Leaf;
  int dev = -1;            // leaf: device index
  std::string reading;     // leaf: "REF.id"
  Op op = Op::Lt;
  double value = 0;
  uint32_t forMs = 0;
  std::vector<int> children;  // indices into RunConfig::conds
};

enum class Act : uint8_t { On, Off, Beep, Mute, SetAngle, Release, Show, Clear, Tare };
struct Action {
  int dev = -1;
  Act act = Act::Off;
  uint32_t onMs = 0, offMs = 0, count = 0, forS = 0;
  double deg = 0;
};
struct Rule {
  int cond = -1;
  std::vector<Action> then_;
  std::vector<Action> otherwise;
};
struct Display {
  int dev = -1;
  std::vector<std::string> lines;
};

struct Calibration {
  enum Kind : uint8_t { None, TwoPoint, TareScale } kind = None;
  double rawLo = 0, rawHi = 0, outLo = 0, outHi = 0;
  double offset = 0, scale = 1;
};

struct RunConfig {
  std::string planHash, title, rev;
  uint32_t sampleMs = 1000;
  std::vector<Device> devices;
  std::vector<Cond> conds;
  std::vector<Rule> rules;
  std::vector<Display> displays;
  int findDevice(const std::string& ref) const;
  std::vector<PinEcho> pinsEcho(std::vector<std::string>* refs) const;
};

// Validates `cfg`. On failure fills *path and *reason (and *pin for a pin problem, else -1) and
// returns false (nothing changes). Pin problems use the pin error code as the reason (B-03).
bool parseConfig(JsonObjectConst cfg, RunConfig* out, std::string* path, std::string* reason, int* pin = nullptr);

// Writes pins_echo: [{ref, role, gpio}, ...]
void writePinsEcho(const RunConfig& c, JsonArray arr);

// Storage records: "IGC1" | seq u32 | len u32 | crc32 u32 | payload (JSON text).
// payload: {"autostart":bool,"config":{...},"cal":{"REF":{...}}}
constexpr size_t kStoreMaxPayload = 6000;
uint32_t crc32(const uint8_t* data, size_t len);
// Finds the text of a top-level member's value in a JSON object, without parsing numbers (so its
// bytes are stored exactly as the host sent them). Returns false if absent.
bool rawMember(const char* json, size_t len, const char* key, std::string* out);

class ConfigStore {
 public:
  explicit ConfigStore(Hal& hal) : hal_(hal) {}
  // Reads both slots, keeps the newest valid one. Returns true if a config is loaded.
  bool load();
  // Validated config + its source text. Writes the spare slot, reads it back, then switches.
  // Returns false with *code ("E_STORAGE" / "E_CONFIG_INVALID") on failure; the old config stays.
  bool save(const RunConfig& c, const std::string& json, bool autostart, const char** code);
  bool clear();
  bool saveCalibration(const std::string& ref, const Calibration& cal);
  bool hasConfig() const { return has_; }
  bool autostart() const { return autostart_; }
  const RunConfig& config() const { return cfg_; }
  const std::string& json() const { return json_; }
  const Calibration* calibration(const std::string& ref) const;
  int activeSlot() const { return slot_; }
  uint32_t seq() const { return seq_; }

 private:
  bool writeRecord(const std::string& payload);
  std::string payloadFor(const std::string& json, bool autostart, const std::vector<std::pair<std::string, Calibration>>& cal) const;
  Hal& hal_;
  bool has_ = false;
  bool autostart_ = false;
  RunConfig cfg_;
  std::string json_;
  std::vector<std::pair<std::string, Calibration>> cal_;
  int slot_ = -1;
  uint32_t seq_ = 0;
};

}  // namespace igor
