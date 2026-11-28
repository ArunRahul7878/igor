/**
 * Command names of the firmware serial protocol, in the order of the command
 * tables in docs/contracts/firmware-serial-protocol.md section 8 (and 8.5's
 * count_pulses, described in section 9). A test compares this list with that
 * document, so keep the two in step.
 */
export const FIRMWARE_COMMANDS: readonly string[] = [
  // 8.1 Session
  "hello",
  "ping",
  "cancel",
  "release_all",
  "mode_set",
  // 8.2 Basic pin commands
  "gpio_read",
  "gpio_write",
  "gpio_pulse",
  "line_probe",
  "short_scan",
  "adc_read",
  "wait_edge",
  // 8.3 I2C
  "i2c_scan",
  "i2c_id",
  "i2c_read",
  "oled_pattern",
  // 8.4 HX711
  "hx711_read",
  // 8.5 Pulses
  "pulse_echo",
  "count_pulses",
  // 8.6 Servo
  "servo_write",
  "servo_sweep",
  // 8.7 Config and run mode
  "config_set",
  "config_get",
  "config_clear",
  "read_now",
  "cal_set",
];
