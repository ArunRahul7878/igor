// Fixture sketch for the pin-sync hook. Written by hand from hardware/igor-plan.json,
// because `sketchFor` (spec firmware-and-bridge) is not in src/ yet. Constants follow the
// IGOR naming rule <REF>_<PIN>_PIN, with the GPIO number the plan assigns.
#include <Arduino.h>

const int R1_2_PIN = 19;   // ultrasonic Echo, through the divider (R1 pin 2)
const int R3_1_PIN = 23;   // LED, through its resistor (R3 pin 1)
const int U1_TRIG_PIN = 18;  // ultrasonic Trig

void setup() {
  pinMode(U1_TRIG_PIN, OUTPUT);
  pinMode(R1_2_PIN, INPUT);
  pinMode(R3_1_PIN, OUTPUT);
}

void loop() {
  digitalWrite(U1_TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(U1_TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(U1_TRIG_PIN, LOW);
  const unsigned long echoUs = pulseIn(R1_2_PIN, HIGH, 30000);
  digitalWrite(R3_1_PIN, echoUs > 0 && echoUs < 1500 ? HIGH : LOW);
  delay(100);
}
