// ESP32 (Arduino core 3.x, with 2.x fallbacks) implementation of igor::Hal.
#pragma once
#include <Arduino.h>
#include <Preferences.h>
#include <Wire.h>

#include "hal.h"

namespace igor {

class ArduinoHal : public Hal {
 public:
  void begin();

  uint32_t millis() override;
  uint64_t micros() override;
  void delayUs(uint32_t us) override;
  void idle() override;

  size_t serialRead(uint8_t* buf, size_t max) override;
  void serialWrite(const char* data, size_t len) override;

  void pinInput(uint8_t gpio, Pull pull) override;
  void pinOutput(uint8_t gpio, int level) override;
  void pinWrite(uint8_t gpio, int level) override;
  int pinRead(uint8_t gpio) override;
  void pinReset(uint8_t gpio) override;
  void criticalEnter() override;
  void criticalExit() override;

  bool adcRead(uint8_t gpio, AttenTenthsDb atten, int* raw, int* mv) override;

  bool i2cBegin(uint8_t sda, uint8_t scl, uint32_t hz) override;
  int i2cProbe(uint8_t addr) override;
  int i2cTransfer(uint8_t addr, const uint8_t* w, size_t wlen, uint8_t* r, size_t rlen) override;
  void i2cEnd() override;

  bool captureStart(int ch, uint8_t gpio, EdgeMode mode) override;
  size_t captureDrain(int ch, CaptureEdge* out, size_t max, bool* overflow) override;
  void captureStop(int ch) override;

  bool servoStart(uint8_t gpio) override;
  void servoWriteUs(uint8_t gpio, uint32_t us) override;
  void servoStop(uint8_t gpio) override;

  bool storeWrite(int slot, const uint8_t* data, size_t len) override;
  long storeRead(int slot, uint8_t* buf, size_t cap) override;

  const char* resetReason() override;
  const char* chipModel() override;
  const char* macAddress() override;

 private:
  bool i2cOn_ = false;
  int8_t servoPin_[4] = {-1, -1, -1, -1};
  Preferences prefs_;
  bool prefsOk_ = false;
  char mac_[18] = {0};
  const char* reason_ = "other";
};

}  // namespace igor
