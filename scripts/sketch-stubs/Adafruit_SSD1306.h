// Stub of Adafruit SSD1306 with the Adafruit GFX calls the cards use (github.com/adafruit/Adafruit_SSD1306).
#pragma once
#include <Wire.h>
#define SSD1306_EXTERNALVCC 0x01
#define SSD1306_SWITCHCAPVCC 0x02
#define SSD1306_BLACK 0
#define SSD1306_WHITE 1
class Adafruit_SSD1306 : public Print {
 public:
  Adafruit_SSD1306(uint8_t w, uint8_t h, TwoWire* twi = &Wire, int8_t rst_pin = -1, uint32_t clkDuring = 400000UL, uint32_t clkAfter = 100000UL);
  bool begin(uint8_t switchvcc = SSD1306_SWITCHCAPVCC, uint8_t i2caddr = 0, bool reset = true, bool periphBegin = true);
  void display();
  void clearDisplay();
  void setCursor(int16_t x, int16_t y);
  void setTextSize(uint8_t s);
  void setTextColor(uint16_t c);
};
