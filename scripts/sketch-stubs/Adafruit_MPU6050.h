// Stub of Adafruit MPU6050 (github.com/adafruit/Adafruit_MPU6050).
#pragma once
#include <Adafruit_Sensor.h>
#include <Wire.h>
class Adafruit_MPU6050 {
 public:
  Adafruit_MPU6050();
  bool begin(uint8_t i2c_addr = 0x68, TwoWire* wire = &Wire, int32_t sensorID = 0);
  bool getEvent(sensors_event_t* accel, sensors_event_t* gyro, sensors_event_t* temp);
};
