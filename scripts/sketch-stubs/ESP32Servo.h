// Stub of ESP32Servo (github.com/madhephaestus/ESP32Servo).
#pragma once
#include <Arduino.h>
class Servo {
 public:
  Servo();
  int attach(int pin);
  int attach(int pin, int min, int max);
  void detach();
  void write(int value);
  void writeMicroseconds(int value);
  void setPeriodHertz(int hertz);
  bool attached();
};
