// Stub of the ESP32 Arduino core's Wire.h.
#pragma once
#include <Arduino.h>
class TwoWire {
 public:
  bool begin(int sda, int scl, uint32_t frequency = 0);
  bool begin();
  bool setClock(uint32_t frequency);
  void beginTransmission(uint8_t address);
  uint8_t endTransmission(bool sendStop = true);
  size_t requestFrom(uint8_t address, size_t len, bool stopBit = true);
  size_t write(uint8_t data);
  int read();
  int available();
};
extern TwoWire Wire;
