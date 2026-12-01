// Stub of Adafruit Unified Sensor: the event fields the cards read.
#pragma once
#include <Arduino.h>
typedef struct { float x, y, z; } sensors_vec_t;
typedef struct {
  int32_t version, sensor_id, type, reserved0, timestamp;
  union {
    float data[4];
    sensors_vec_t acceleration;
    sensors_vec_t gyro;
    float temperature;
    float pressure;
    float relative_humidity;
  };
} sensors_event_t;
