#include "devices.h"

#include <string.h>

#include "core.h"
#include "font6x11.h"

namespace igor {

// ================================================================ SSD1306
bool Ssd1306::command(uint8_t c) {
  uint8_t b[2] = {0x00, c};
  return hal_.i2cTransfer(addr_, b, 2, nullptr, 0) == 0;
}

bool Ssd1306::init() {
  // Standard SSD1306 bring-up with the internal charge pump.
  const uint8_t seq[] = {0xAE, 0xD5, 0x80, 0xA8, (uint8_t)(h_ - 1), 0xD3, 0x00, 0x40, 0x8D, 0x14, 0x20, 0x00, 0xA1, 0xC8,
                         0xDA, (uint8_t)(h_ == 64 ? 0x12 : 0x02), 0x81, 0xCF, 0xD9, 0xF1, 0xDB, 0x40, 0xA4, 0xA6, 0xAF};
  for (uint8_t c : seq)
    if (!command(c)) return false;
  return true;
}

void Ssd1306::pixel(int x, int y, bool on) {
  if (x < 0 || y < 0 || x >= w_ || y >= h_) return;
  uint8_t& b = fb_[(y / 8) * w_ + x];
  if (on) b |= (uint8_t)(1 << (y & 7));
  else b &= (uint8_t)~(1 << (y & 7));
}

void Ssd1306::rect(int x, int y, int w, int h) {
  for (int i = x; i < x + w; i++) {
    pixel(i, y, true);
    pixel(i, y + h - 1, true);
  }
  for (int j = y; j < y + h; j++) {
    pixel(x, j, true);
    pixel(x + w - 1, j, true);
  }
}

void Ssd1306::checker(int cell) {
  for (int y = 0; y < h_; y++)
    for (int x = 0; x < w_; x++) pixel(x, y, ((x / cell) + (y / cell)) % 2 == 0);
}

int Ssd1306::textWidth(const char* s, int scale) const { return (int)strlen(s) * kFontW * scale; }

void Ssd1306::text(int x, int y, const char* s, int scale) {
  for (; *s; s++, x += kFontW * scale) {
    int ch = (unsigned char)*s;
    if (ch < 0x20 || ch > 0x7E) ch = '?';
    const uint16_t* g = kFont6x11[ch - 0x20];
    for (int cx = 0; cx < kFontW; cx++)
      for (int cy = 0; cy < kFontH; cy++)
        if (g[cx] & (1u << cy))
          for (int sx = 0; sx < scale; sx++)
            for (int sy = 0; sy < scale; sy++) pixel(x + cx * scale + sx, y + cy * scale + sy, true);
  }
}

bool Ssd1306::flush() {
  const uint8_t win[] = {0x21, 0x00, (uint8_t)(w_ - 1), 0x22, 0x00, (uint8_t)(h_ / 8 - 1)};
  for (uint8_t c : win)
    if (!command(c)) return false;
  int n = w_ * h_ / 8;
  uint8_t chunk[17];
  chunk[0] = 0x40;
  for (int i = 0; i < n; i += 16) {
    int k = n - i < 16 ? n - i : 16;
    memcpy(chunk + 1, fb_ + i, (size_t)k);
    if (hal_.i2cTransfer(addr_, chunk, (size_t)k + 1, nullptr, 0) != 0) return false;
  }
  return true;
}

// ================================================================ BME280
void bme280DecodeCal(const uint8_t* a, const uint8_t* e, Bme280Cal* c) {
  auto u16 = [](const uint8_t* p) { return (uint16_t)(p[0] | (p[1] << 8)); };
  c->T1 = u16(a + 0);
  c->T2 = (int16_t)u16(a + 2);
  c->T3 = (int16_t)u16(a + 4);
  c->P1 = u16(a + 6);
  c->P2 = (int16_t)u16(a + 8);
  c->P3 = (int16_t)u16(a + 10);
  c->P4 = (int16_t)u16(a + 12);
  c->P5 = (int16_t)u16(a + 14);
  c->P6 = (int16_t)u16(a + 16);
  c->P7 = (int16_t)u16(a + 18);
  c->P8 = (int16_t)u16(a + 20);
  c->P9 = (int16_t)u16(a + 22);
  c->H1 = a[25];  // 0xA1
  c->H2 = (int16_t)u16(e + 0);
  c->H3 = e[2];
  c->H4 = (int16_t)(((int16_t)(int8_t)e[3] << 4) | (e[4] & 0x0F));
  c->H5 = (int16_t)(((int16_t)(int8_t)e[5] << 4) | (e[4] >> 4));
  c->H6 = (int8_t)e[6];
}

int32_t bme280Temp(const Bme280Cal& c, int32_t adcT, int32_t* tFine) {
  int32_t var1 = ((((adcT >> 3) - ((int32_t)c.T1 << 1))) * ((int32_t)c.T2)) >> 11;
  int32_t var2 = (((((adcT >> 4) - ((int32_t)c.T1)) * ((adcT >> 4) - ((int32_t)c.T1))) >> 12) * ((int32_t)c.T3)) >> 14;
  *tFine = var1 + var2;
  return (*tFine * 5 + 128) >> 8;
}

uint32_t bme280Press(const Bme280Cal& c, int32_t adcP, int32_t tFine) {
  int64_t var1 = ((int64_t)tFine) - 128000;
  int64_t var2 = var1 * var1 * (int64_t)c.P6;
  var2 = var2 + ((var1 * (int64_t)c.P5) << 17);
  var2 = var2 + (((int64_t)c.P4) << 35);
  var1 = ((var1 * var1 * (int64_t)c.P3) >> 8) + ((var1 * (int64_t)c.P2) << 12);
  var1 = (((((int64_t)1) << 47) + var1)) * ((int64_t)c.P1) >> 33;
  if (var1 == 0) return 0;
  int64_t p = 1048576 - adcP;
  p = (((p << 31) - var2) * 3125) / var1;
  var1 = (((int64_t)c.P9) * (p >> 13) * (p >> 13)) >> 25;
  var2 = (((int64_t)c.P8) * p) >> 19;
  p = ((p + var1 + var2) >> 8) + (((int64_t)c.P7) << 4);
  return (uint32_t)p;
}

uint32_t bme280Hum(const Bme280Cal& c, int32_t adcH, int32_t tFine) {
  int32_t v = tFine - ((int32_t)76800);
  v = (((((adcH << 14) - (((int32_t)c.H4) << 20) - (((int32_t)c.H5) * v)) + ((int32_t)16384)) >> 15) *
       (((((((v * ((int32_t)c.H6)) >> 10) * (((v * ((int32_t)c.H3)) >> 11) + ((int32_t)32768))) >> 10) + ((int32_t)2097152)) *
             ((int32_t)c.H2) +
         8192) >>
        14));
  v = (v - (((((v >> 15) * (v >> 15)) >> 7) * ((int32_t)c.H1)) >> 4));
  v = (v < 0 ? 0 : v);
  v = (v > 419430400 ? 419430400 : v);
  return (uint32_t)(v >> 12);
}

// ================================================================ HX711
int32_t hx711Shift(Core& c, int dout, int sck, int pulses) {
  Hal& h = c.hal();
  uint32_t v = 0;
  for (int i = 0; i < pulses; i++) {
    h.criticalEnter();
    c.gWrite(sck, 1);
    h.delayUs(1);
    int bit = c.gRead(dout);
    c.gWrite(sck, 0);
    h.criticalExit();
    h.delayUs(1);
    if (i < 24) v = (v << 1) | (uint32_t)(bit & 1);
  }
  if (v & 0x800000u) v |= 0xFF000000u;
  return (int32_t)v;
}

}  // namespace igor
