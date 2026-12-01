// Stub of the ESP32 Arduino core's Arduino.h for `npm run check:sketches` (scripts/check-sketches.ts).
//
// The headers in this folder declare only the Arduino, ESP32 and library calls that IGOR's part cards and its
// sketch export use, with the argument types of the real headers, so `g++ -fsyntax-only` can check that a
// generated sketch is well-formed C++ and calls things that exist. This is not the ESP32 compiler: a sketch
// that passes here can still fail in the Arduino IDE. The real compile is
//   arduino-cli compile --fqbn esp32:esp32:esp32doit-devkit-v1 <sketch folder>
// When a card's `code` starts using a call or a library that is not declared here, add its declaration,
// copied from the real header.
#pragma once
#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include "driver/gpio.h"

#define HIGH 0x1
#define LOW 0x0
#define INPUT 0x01
#define OUTPUT 0x03
#define PULLUP 0x04
#define INPUT_PULLUP 0x05
#define PULLDOWN 0x08
#define INPUT_PULLDOWN 0x09
#define OPEN_DRAIN 0x10
#define OUTPUT_OPEN_DRAIN 0x13
#define DEC 10
#define HEX 16
#define BIN 2
// Names the real core defines, kept here so a part ref that collides with one fails this check too.
#define B0 0
#define B1 1
#define B00 0
#define B01 1
#define B10 2
#define B11 3
static const uint8_t A0 = 36, A3 = 39, A4 = 32, A5 = 33, A6 = 34, A7 = 35, A10 = 4, A11 = 0, A12 = 2, A13 = 15, A14 = 13, A15 = 12, A16 = 14, A17 = 27, A18 = 25, A19 = 26;
static const uint8_t T0 = 4, T1 = 0, T2 = 2, T3 = 15, T4 = 13, T5 = 12, T6 = 14, T7 = 27, T8 = 33, T9 = 32;
static const uint8_t DAC1 = 25, DAC2 = 26;
static const uint8_t SDA = 21, SCL = 22, TX = 1, RX = 3;

typedef bool boolean;
typedef uint8_t byte;

void pinMode(uint8_t pin, uint8_t mode);
void digitalWrite(uint8_t pin, uint8_t val);
int digitalRead(uint8_t pin);

typedef enum { ADC_0db, ADC_2_5db, ADC_6db, ADC_11db, ADC_ATTENDB_MAX } adc_attenuation_t;
uint16_t analogRead(uint8_t pin);
uint32_t analogReadMilliVolts(uint8_t pin);
void analogSetPinAttenuation(uint8_t pin, adc_attenuation_t attenuation);

void delay(uint32_t ms);
void delayMicroseconds(uint32_t us);
unsigned long millis();
unsigned long micros();
unsigned long pulseIn(uint8_t pin, uint8_t state, unsigned long timeout = 1000000UL);

long map(long x, long in_min, long in_max, long out_min, long out_max);
#define constrain(amt, low, high) ((amt) < (low) ? (low) : ((amt) > (high) ? (high) : (amt)))

bool ledcAttach(uint8_t pin, uint32_t freq, uint8_t resolution);
bool ledcWrite(uint8_t pin, uint32_t duty);
bool ledcDetach(uint8_t pin);
void tone(uint8_t pin, unsigned int frequency, unsigned long duration = 0);
void noTone(uint8_t pin);

class Print {
 public:
  size_t print(const char* text);
  size_t print(char c);
  size_t print(unsigned char n, int base = DEC);
  size_t print(int n, int base = DEC);
  size_t print(unsigned int n, int base = DEC);
  size_t print(long n, int base = DEC);
  size_t print(unsigned long n, int base = DEC);
  size_t print(double n, int digits = 2);
  size_t println(const char* text);
  size_t println(char c);
  size_t println(unsigned char n, int base = DEC);
  size_t println(int n, int base = DEC);
  size_t println(unsigned int n, int base = DEC);
  size_t println(long n, int base = DEC);
  size_t println(unsigned long n, int base = DEC);
  size_t println(double n, int digits = 2);
  size_t println();
};

class HardwareSerial : public Print {
 public:
  void begin(unsigned long baud);
  int available();
  int read();
  void flush();
};
extern HardwareSerial Serial;
