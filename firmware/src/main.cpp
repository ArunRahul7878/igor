// IGOR firmware entry point. All behaviour is in lib/igor_core; this file only wires the ESP32 HAL.
// Wi-Fi and Bluetooth are never started (ADC2 stays usable, current stays low).
#include <Arduino.h>

#include "arduino_hal.h"
#include "core.h"

static igor::ArduinoHal gHal;
static igor::Core* gCore = nullptr;

void setup() {
  gHal.begin();
  gCore = new igor::Core(gHal);
  gCore->begin();  // pins to the safe state, stored config, boot event
}

void loop() { gCore->loop(); }
