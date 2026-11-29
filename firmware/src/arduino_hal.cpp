#include "arduino_hal.h"

#include <driver/gpio.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <soc/gpio_reg.h>

#include "core.h"

namespace igor {

// ---------------------------------------------------------------- capture rings (filled in ISRs)
namespace {

constexpr uint16_t kRing[kCaptureChannels] = {512, 256, 256, 256};

struct Ring {
  CaptureEdge* buf = nullptr;
  uint16_t size = 0;
  volatile uint16_t head = 0;  // written by the ISR
  volatile uint16_t tail = 0;  // written by the reader
  volatile bool overflow = false;
  volatile bool on = false;
  uint8_t pin = 0;
  EdgeMode mode = EdgeMode::Both;
};
Ring rings[kCaptureChannels];

portMUX_TYPE gMux = portMUX_INITIALIZER_UNLOCKED;

inline uint8_t IRAM_ATTR readLevelIsr(uint8_t pin) {
  if (pin < 32) return (uint8_t)((REG_READ(GPIO_IN_REG) >> pin) & 1u);
  return (uint8_t)((REG_READ(GPIO_IN1_REG) >> (pin - 32)) & 1u);
}

void IRAM_ATTR captureIsr(void* arg) {
  Ring* r = static_cast<Ring*>(arg);
  if (!r->on) return;
  uint64_t t = (uint64_t)esp_timer_get_time();
  uint8_t level = r->mode == EdgeMode::Rising ? 1 : (r->mode == EdgeMode::Falling ? 0 : readLevelIsr(r->pin));
  uint16_t next = (uint16_t)((r->head + 1) % r->size);
  if (next == r->tail) {
    r->overflow = true;  // ring full: the edge is lost, count becomes a lower bound
    return;
  }
  r->buf[r->head].t_us = t;
  r->buf[r->head].level = level;
  r->head = next;
}

}  // namespace

// ---------------------------------------------------------------- setup
void ArduinoHal::begin() {
  // Contract section 2: receive buffer of at least 16 384 bytes, set before begin().
  Serial.setRxBufferSize(kUartRxBuffer);
  Serial.setTxBufferSize(kMaxLineOut);
  Serial.begin(115200, SERIAL_8N1);
  for (int ch = 0; ch < kCaptureChannels; ch++) {
    rings[ch].size = kRing[ch];
    rings[ch].buf = new CaptureEdge[kRing[ch]];
  }
  prefsOk_ = prefs_.begin("igor", false);
  uint64_t m = ESP.getEfuseMac();
  snprintf(mac_, sizeof mac_, "%02x:%02x:%02x:%02x:%02x:%02x", (unsigned)(m & 0xff), (unsigned)((m >> 8) & 0xff), (unsigned)((m >> 16) & 0xff),
           (unsigned)((m >> 24) & 0xff), (unsigned)((m >> 32) & 0xff), (unsigned)((m >> 40) & 0xff));
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: reason_ = "poweron"; break;
    case ESP_RST_EXT: reason_ = "external"; break;
    case ESP_RST_SW: reason_ = "software"; break;
    case ESP_RST_BROWNOUT: reason_ = "brownout"; break;
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT: reason_ = "watchdog"; break;
    case ESP_RST_PANIC: reason_ = "panic"; break;
    default: reason_ = "other"; break;
  }
}

// ---------------------------------------------------------------- time
uint32_t ArduinoHal::millis() { return (uint32_t)(esp_timer_get_time() / 1000); }
uint64_t ArduinoHal::micros() { return (uint64_t)esp_timer_get_time(); }
void ArduinoHal::delayUs(uint32_t us) { delayMicroseconds(us); }
void ArduinoHal::idle() { yield(); }

// ---------------------------------------------------------------- serial
size_t ArduinoHal::serialRead(uint8_t* buf, size_t max) {
  int avail = Serial.available();
  if (avail <= 0) return 0;
  size_t n = (size_t)avail < max ? (size_t)avail : max;
  return Serial.readBytes(buf, n);
}
void ArduinoHal::serialWrite(const char* data, size_t len) { Serial.write((const uint8_t*)data, len); }

// ---------------------------------------------------------------- GPIO
void ArduinoHal::pinInput(uint8_t g, Pull pull) { pinMode(g, pull == Pull::Up ? INPUT_PULLUP : (pull == Pull::Down ? INPUT_PULLDOWN : INPUT)); }

void ArduinoHal::pinOutput(uint8_t g, int level) {
  // Level first (the output register), then the direction, so the pin never shows the other level.
  gpio_set_level((gpio_num_t)g, level ? 1 : 0);
  pinMode(g, OUTPUT);
  gpio_set_level((gpio_num_t)g, level ? 1 : 0);
}

void ArduinoHal::pinWrite(uint8_t g, int level) { gpio_set_level((gpio_num_t)g, level ? 1 : 0); }

int ArduinoHal::pinRead(uint8_t g) { return gpio_get_level((gpio_num_t)g); }

void ArduinoHal::pinReset(uint8_t g) {
  for (int ch = 0; ch < kCaptureChannels; ch++)
    if (rings[ch].on && rings[ch].pin == g) captureStop(ch);
  servoStop(g);
  // In core 3.x pinMode() also detaches any peripheral (I2C, LEDC) still holding the pin.
  pinMode(g, INPUT);
}

void ArduinoHal::criticalEnter() { portENTER_CRITICAL(&gMux); }
void ArduinoHal::criticalExit() { portEXIT_CRITICAL(&gMux); }

// ---------------------------------------------------------------- ADC
bool ArduinoHal::adcRead(uint8_t g, AttenTenthsDb atten, int* raw, int* mv) {
  adc_attenuation_t a = atten == 0 ? ADC_0db : (atten == 25 ? ADC_2_5db : (atten == 60 ? ADC_6db : ADC_11db));
  analogSetPinAttenuation(g, a);
  *raw = analogRead(g);
  *mv = (int)analogReadMilliVolts(g);
  return *raw >= 0;
}

// ---------------------------------------------------------------- I2C
bool ArduinoHal::i2cBegin(uint8_t sda, uint8_t scl, uint32_t hz) {
  if (i2cOn_) i2cEnd();
  i2cOn_ = Wire.begin((int)sda, (int)scl, hz);
  Wire.setTimeOut(50);
  return i2cOn_;
}

static int mapWireError(uint8_t e) {
  if (e == 0) return 0;
  if (e == 2 || e == 3) return 1;  // NACK on address or data
  return 2;                        // too long, other, timeout
}

int ArduinoHal::i2cProbe(uint8_t addr) {
  if (!i2cOn_) return 2;
  Wire.beginTransmission(addr);
  return mapWireError(Wire.endTransmission(true));
}

int ArduinoHal::i2cTransfer(uint8_t addr, const uint8_t* w, size_t wlen, uint8_t* r, size_t rlen) {
  if (!i2cOn_) return 2;
  Wire.beginTransmission(addr);
  if (wlen > 0) Wire.write(w, wlen);
  int e = mapWireError(Wire.endTransmission(rlen == 0));
  if (e != 0 || rlen == 0) return e;
  size_t got = Wire.requestFrom(addr, rlen);
  if (got != rlen) {
    while (Wire.available()) Wire.read();
    return 1;
  }
  for (size_t i = 0; i < rlen; i++) r[i] = (uint8_t)Wire.read();
  return 0;
}

void ArduinoHal::i2cEnd() {
  if (i2cOn_) Wire.end();
  i2cOn_ = false;
}

// ---------------------------------------------------------------- capture
bool ArduinoHal::captureStart(int ch, uint8_t g, EdgeMode mode) {
  if (ch < 0 || ch >= kCaptureChannels) return false;
  captureStop(ch);
  Ring& r = rings[ch];
  r.pin = g;
  r.mode = mode;
  r.head = 0;
  r.tail = 0;
  r.overflow = false;
  r.on = true;
  attachInterruptArg(g, captureIsr, &r, mode == EdgeMode::Rising ? RISING : (mode == EdgeMode::Falling ? FALLING : CHANGE));
  return true;
}

size_t ArduinoHal::captureDrain(int ch, CaptureEdge* out, size_t max, bool* overflow) {
  Ring& r = rings[ch];
  size_t n = 0;
  while (n < max && r.tail != r.head) {
    out[n++] = r.buf[r.tail];
    r.tail = (uint16_t)((r.tail + 1) % r.size);
  }
  *overflow = r.overflow;
  return n;
}

void ArduinoHal::captureStop(int ch) {
  Ring& r = rings[ch];
  if (!r.on) return;
  r.on = false;
  detachInterrupt(r.pin);
}

// ---------------------------------------------------------------- servo (LEDC, 50 Hz, 16-bit)
static constexpr uint32_t kServoHz = 50;
static constexpr uint8_t kServoBits = 16;

bool ArduinoHal::servoStart(uint8_t g) {
  int slot = -1;
  for (int i = 0; i < 4; i++)
    if (servoPin_[i] == (int8_t)g) return true;
  for (int i = 0; i < 4 && slot < 0; i++)
    if (servoPin_[i] < 0) slot = i;
  if (slot < 0) return false;
  gpio_set_level((gpio_num_t)g, 0);
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  if (!ledcAttach(g, kServoHz, kServoBits)) return false;
#else
  ledcSetup(slot, kServoHz, kServoBits);
  ledcAttachPin(g, slot);
#endif
  servoPin_[slot] = (int8_t)g;
  return true;
}

void ArduinoHal::servoWriteUs(uint8_t g, uint32_t us) {
  uint32_t duty = (uint32_t)((uint64_t)us * ((1u << kServoBits) - 1) / (1000000u / kServoHz));
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(g, duty);
#else
  for (int i = 0; i < 4; i++)
    if (servoPin_[i] == (int8_t)g) ledcWrite(i, duty);
#endif
}

void ArduinoHal::servoStop(uint8_t g) {
  for (int i = 0; i < 4; i++) {
    if (servoPin_[i] != (int8_t)g) continue;
#if ESP_ARDUINO_VERSION_MAJOR >= 3
    ledcDetach(g);
#else
    ledcDetachPin(g);
#endif
    servoPin_[i] = -1;
    pinMode(g, INPUT);
  }
}

// ---------------------------------------------------------------- storage (NVS through Preferences)
static const char* slotKey(int slot) { return slot == 0 ? "cfg0" : "cfg1"; }

bool ArduinoHal::storeWrite(int slot, const uint8_t* data, size_t len) {
  if (!prefsOk_) return false;
  return prefs_.putBytes(slotKey(slot), data, len) == len;
}

long ArduinoHal::storeRead(int slot, uint8_t* buf, size_t cap) {
  if (!prefsOk_ || !prefs_.isKey(slotKey(slot))) return -1;
  size_t n = prefs_.getBytesLength(slotKey(slot));
  if (n == 0 || n > cap) return -1;
  return (long)prefs_.getBytes(slotKey(slot), buf, n);
}

// ---------------------------------------------------------------- system
const char* ArduinoHal::resetReason() { return reason_; }
const char* ArduinoHal::chipModel() { return ESP.getChipModel(); }
const char* ArduinoHal::macAddress() { return mac_; }

}  // namespace igor
