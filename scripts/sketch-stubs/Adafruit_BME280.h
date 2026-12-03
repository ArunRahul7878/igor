// Stub of Adafruit BME280 Library (github.com/adafruit/Adafruit_BME280_Library).
#pragma once
#include <Adafruit_Sensor.h>
#include <Wire.h>
class Adafruit_BME280 {
 public:
  Adafruit_BME280();
  bool begin(uint8_t addr = 0x77, TwoWire* theWire = &Wire);
  float readTemperature();
  float readPressure();
  float readHumidity();
};
