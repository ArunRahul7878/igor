// Stub of ESP-IDF's driver/gpio.h: the one call the sketch export uses.
#pragma once
#include <stdint.h>
typedef enum { GPIO_NUM_NC = -1, GPIO_NUM_0 = 0, GPIO_NUM_MAX = 40 } gpio_num_t;
typedef int esp_err_t;
esp_err_t gpio_set_level(gpio_num_t gpio_num, uint32_t level);
