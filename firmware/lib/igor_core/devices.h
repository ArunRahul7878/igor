// Device helpers shared by test commands and run mode: SSD1306 framebuffer, BME280, HX711 bit-bang,
// edge filtering. Everything goes through Hal (I2C on a bus the caller has begun).
#pragma once
#include <stdint.h>

#include <string>

#include "hal.h"

namespace igor {

class Core;

// ---------------------------------------------------------------- SSD1306
class Ssd1306 {
 public:
  Ssd1306(Hal& hal, uint8_t addr, int w, int h) : hal_(hal), addr_(addr), w_(w), h_(h) {}
  bool init();  // display on, cleared buffer not yet sent
  void clear() {
    for (int i = 0; i < (int)sizeof fb_; i++) fb_[i] = 0;
  }
  void pixel(int x, int y, bool on);
  void rect(int x, int y, int w, int h);
  void checker(int cell);
  // Draws ASCII text (6 x 11 cells), scale 1 or 2.
  void text(int x, int y, const char* s, int scale);
  int textWidth(const char* s, int scale) const;
  bool flush();
  bool command(uint8_t c);
  int width() const { return w_; }
  int height() const { return h_; }

 private:
  Hal& hal_;
  uint8_t addr_;
  int w_, h_;
  uint8_t fb_[128 * 64 / 8] = {0};
};

// ---------------------------------------------------------------- BME280 (Bosch datasheet integer formulas)
struct Bme280Cal {
  uint16_t T1;
  int16_t T2, T3;
  uint16_t P1;
  int16_t P2, P3, P4, P5, P6, P7, P8, P9;
  uint8_t H1, H3;
  int16_t H2, H4, H5;
  int8_t H6;
};
// Decodes calibration from 0x88..0xA1 (26 bytes) and 0xE1..0xE7 (7 bytes).
void bme280DecodeCal(const uint8_t* a, const uint8_t* e, Bme280Cal* cal);
// Compensation. Returns t_fine through *tFine. Temperature in 0.01 C, pressure in Pa*256, humidity in %RH*1024.
int32_t bme280Temp(const Bme280Cal& c, int32_t adcT, int32_t* tFine);
uint32_t bme280Press(const Bme280Cal& c, int32_t adcP, int32_t tFine);
uint32_t bme280Hum(const Bme280Cal& c, int32_t adcH, int32_t tFine);

// ---------------------------------------------------------------- HX711
// Clocks one 24-bit conversion plus the gain pulses (25 = A/128, 26 = B/32, 27 = A/64).
// SCK goes high only inside a critical section of about 1 us per bit. Returns the signed value.
int32_t hx711Shift(Core& c, int dout, int sck, int pulses);

// ---------------------------------------------------------------- edge filter
// Accepts edges of the chosen kind; rejects any that come sooner than glitchUs after the previous
// accepted edge (contract section 9).
struct EdgeFilter {
  EdgeMode mode = EdgeMode::Falling;
  uint32_t glitchUs = 0;
  bool have = false;
  uint64_t last = 0;
  uint32_t rejected = 0;
  bool push(const CaptureEdge& e) {
    if (mode == EdgeMode::Rising && e.level != 1) return false;
    if (mode == EdgeMode::Falling && e.level != 0) return false;
    if (have && e.t_us - last < glitchUs) {
      rejected++;
      return false;
    }
    have = true;
    last = e.t_us;
    return true;
  }
};

}  // namespace igor
