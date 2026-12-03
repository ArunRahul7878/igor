// Stub of HX711 by Bogdan Necula (github.com/bogde/HX711).
#pragma once
#include <Arduino.h>
class HX711 {
 public:
  HX711();
  void begin(byte dout, byte pd_sck, byte gain = 128);
  bool is_ready();
  long read();
  float get_units(byte times = 1);
  void tare(byte times = 10);
  void set_scale(float scale = 1.f);
};
