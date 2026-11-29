#pragma once
#include <string.h>

#include "core.h"

namespace igor {
// Idle-bus check (contract 8.3): "ok", "sda_low", "scl_low" or "no_pullups". Leaves both pins released.
const char* i2cBusCheck(Core& c, int sda, int scl);
// Starts the I2C driver on the pins (internal pull-ups on). At most 100 kHz on a bus with no pull-ups.
bool i2cOpen(Core& c, int sda, int scl, uint32_t khz, const char* bus);
// Shared timing helper (cmd_basic.cpp): waits while serving the link; false if cancelled.
bool waitMs(Core& c, uint32_t ms);
}  // namespace igor
