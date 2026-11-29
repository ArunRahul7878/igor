// IGOR firmware hardware abstraction. The portable core (everything in lib/igor_core) talks to
// the board only through this interface. src/arduino_hal.cpp implements it for the ESP32;
// test/fake_hal.h implements it for native tests.
#pragma once
#include <stddef.h>
#include <stdint.h>

namespace igor {

enum class Pull : uint8_t { None = 0, Up = 1, Down = 2 };
enum class EdgeMode : uint8_t { Rising = 1, Falling = 2, Both = 3 };

// ADC attenuation in tenths of a dB: 0, 25, 60, 110.
using AttenTenthsDb = int;

struct CaptureEdge {
  uint64_t t_us;  // timestamp, microseconds, same clock as Hal::micros()
  uint8_t level;  // pin level right after the edge (1 = rising edge, 0 = falling edge)
};

constexpr int kCaptureChannels = 4;

class Hal {
 public:
  virtual ~Hal() {}

  // ---- time ----
  virtual uint32_t millis() = 0;
  virtual uint64_t micros() = 0;
  // Busy-wait. The core never asks for more than 10 000 us at once.
  virtual void delayUs(uint32_t us) = 0;
  // Called inside every waiting loop. Lets the RTOS breathe; the fake advances its clock.
  virtual void idle() = 0;

  // ---- serial (UART0) ----
  // Non-blocking. Returns bytes copied (0 when nothing waits).
  virtual size_t serialRead(uint8_t* buf, size_t max) = 0;
  virtual void serialWrite(const char* data, size_t len) = 0;

  // ---- GPIO ----
  // The core calls these only after the pin policy allowed the use.
  virtual void pinInput(uint8_t gpio, Pull pull) = 0;
  // Sets the level first, then makes the pin a push-pull output (no glitch to the other level).
  virtual void pinOutput(uint8_t gpio, int level) = 0;
  virtual void pinWrite(uint8_t gpio, int level) = 0;
  virtual int pinRead(uint8_t gpio) = 0;
  // Safe state: detach every peripheral from the pin, then input with no pull.
  virtual void pinReset(uint8_t gpio) = 0;

  // Short critical section (interrupts off on this core). Used around each HX711 clock bit.
  virtual void criticalEnter() = 0;
  virtual void criticalExit() = 0;

  // ---- ADC ----
  // One conversion. raw: 0..4095. mv: calibrated millivolts (eFuse calibration on the ESP32).
  virtual bool adcRead(uint8_t gpio, AttenTenthsDb atten, int* raw, int* mv) = 0;

  // ---- I2C (one bus at a time) ----
  virtual bool i2cBegin(uint8_t sda, uint8_t scl, uint32_t hz) = 0;
  // 0 = ACK, 1 = NACK, 2 = bus error or timeout.
  virtual int i2cProbe(uint8_t addr) = 0;
  // Write wlen bytes; if rlen > 0, repeated start and read rlen bytes. 0 = ok, else as i2cProbe.
  virtual int i2cTransfer(uint8_t addr, const uint8_t* w, size_t wlen, uint8_t* r, size_t rlen) = 0;
  virtual void i2cEnd() = 0;

  // ---- edge capture (interrupt into a fixed ring buffer) ----
  virtual bool captureStart(int ch, uint8_t gpio, EdgeMode mode) = 0;
  // Copies captured edges, oldest first. *overflow is set (sticky until captureStop) if the ring filled.
  virtual size_t captureDrain(int ch, CaptureEdge* out, size_t max, bool* overflow) = 0;
  virtual void captureStop(int ch) = 0;

  // ---- servo PWM (50 Hz) ----
  virtual bool servoStart(uint8_t gpio) = 0;
  virtual void servoWriteUs(uint8_t gpio, uint32_t us) = 0;
  virtual void servoStop(uint8_t gpio) = 0;

  // ---- non-volatile storage: two config slots (0 and 1) ----
  virtual bool storeWrite(int slot, const uint8_t* data, size_t len) = 0;
  // Returns bytes read, or -1 when the slot is empty or unreadable.
  virtual long storeRead(int slot, uint8_t* buf, size_t cap) = 0;

  // ---- system ----
  virtual const char* resetReason() = 0;  // poweron, external, software, brownout, watchdog, panic, other
  virtual const char* chipModel() = 0;
  virtual const char* macAddress() = 0;  // "aa:bb:cc:dd:ee:ff"
};

}  // namespace igor
