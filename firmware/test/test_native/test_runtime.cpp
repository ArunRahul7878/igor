// Run mode: CT-21, rules, faults, i2c-generic wake (questions file Q1), BME280 maths.
#include <math.h>

#include "devices.h"
#include "../harness.h"

using namespace igt;

extern const char* kPlantAlarm;

static std::string minify(const std::string& json) { return igt::compact(json); }

static void storeAndRun(Bench& b, const std::string& cfg) {
  JsonDocument d = b.call("{\"id\":90,\"cmd\":\"config_set\",\"autostart\":false,\"config\":" + minify(cfg) + "}");
  if (!ok(d)) fail(__FILE__, __LINE__, b.hal.out.back().text);
}

TEST(ct21_outputs_inactive_before_the_first_sample) {
  Bench b;
  b.hal.adcMv[34] = 2000;
  storeAndRun(b, kPlantAlarm);
  JsonDocument m = b.call(R"({"id":1,"cmd":"mode_set","mode":"run"})");
  CHECK(ok(m));
  CHECK_EQ(b.core->runtime().samplesTaken(), 0u);
  CHECK_EQ(b.hal.pin[26].mode, 1);
  CHECK_EQ(b.hal.pin[26].outLevel, 0);  // LED1 active high: off
  CHECK_EQ(b.hal.pin[25].mode, 1);
  CHECK_EQ(b.hal.pin[25].outLevel, 1);  // BZ1 active low: off
  CHECK(b.hal.pin[27].pull == igor::Pull::Up);
  size_t mk = b.mark();
  b.run(50000);
  CHECK_EQ(b.core->runtime().samplesTaken(), 1u);
  bool reading = false;
  for (JsonDocument& e : b.since(mk))
    if (e["evt"] == "reading") {
      reading = true;
      CHECK_EQ(e["values"]["U1.moisture_mv"].as<int>(), 2000);
      CHECK(e["values"]["U1.moisture_pct"].isNull());
      CHECK_EQ(e["values"]["SW1.pressed"].as<int>(), 0);
    }
  CHECK(reading);
  // moisture_pct is null (no calibration): the rule is unknown, its outputs stay inactive
  CHECK_EQ(b.hal.pin[26].outLevel, 0);
  CHECK_EQ(b.hal.pin[25].outLevel, 1);
}

TEST(rule_with_for_ms_then_otherwise_and_beep_pattern) {
  Bench b;
  b.hal.adcMv[34] = 1300;  // wet
  storeAndRun(b, kPlantAlarm);
  b.call(R"({"id":2,"cmd":"cal_set","ref":"U1","kind":"two-point","raw_lo":2600,"raw_hi":1200,"out_lo":0,"out_hi":100})");
  b.call(R"({"id":3,"cmd":"mode_set","mode":"run"})");
  size_t mk = b.mark();
  b.run(100000);
  // wet (93 %): otherwise applied, LED off
  CHECK_EQ(b.hal.pin[26].outLevel, 0);
  b.hal.adcMv[34] = 2500;  // dry (7 %)
  b.run(8000000);
  CHECK_EQ(b.hal.pin[26].outLevel, 0);  // for_ms 10 000 not reached yet
  b.run(6000000);
  CHECK_EQ(b.hal.pin[26].outLevel, 1);  // LED on
  // buzzer beeps: active low, 200 ms on / 1800 ms off
  int lowSeen = 0, highSeen = 0;
  for (int i = 0; i < 200; i++) {
    b.run(20000);
    if (b.hal.pin[25].outLevel == 0) lowSeen++;
    else highSeen++;
  }
  CHECK(lowSeen >= 15 && lowSeen <= 25);
  CHECK(highSeen > lowSeen);
  int ruleTrue = 0, ruleFalse = 0;
  for (JsonDocument& e : b.since(mk))
    if (e["evt"] == "rule") (e["state"] == true ? ruleTrue : ruleFalse)++;
  CHECK_EQ(ruleFalse, 1);
  CHECK_EQ(ruleTrue, 1);
  // wet again: otherwise turns both off
  b.hal.adcMv[34] = 1300;
  b.run(2100000);
  CHECK_EQ(b.hal.pin[26].outLevel, 0);
  CHECK_EQ(b.hal.pin[25].outLevel, 1);
}

TEST(run_mode_refuses_test_commands_and_serves_session_ones) {
  Bench b;
  storeAndRun(b, kPlantAlarm);
  b.call(R"({"id":1,"cmd":"mode_set","mode":"run"})");
  const char* refused[] = {R"({"id":2,"cmd":"gpio_read","pin":21})", R"({"id":3,"cmd":"count_pulses","pin":21,"pull":"up"})",
                           R"({"id":4,"cmd":"servo_write","pin":18,"us":1500})", R"({"id":5,"cmd":"config_clear"})",
                           R"({"id":6,"cmd":"i2c_scan","sda":21,"scl":22})"};
  for (const char* r : refused) CHECK_EQ(code(b.call(r)), std::string("E_WRONG_MODE"));
  CHECK(b.call(R"({"id":7,"cmd":"hello"})")["res"]["mode"] == "run");
  CHECK(ok(b.call(R"({"id":8,"cmd":"ping"})")));
  CHECK(ok(b.call(R"({"id":9,"cmd":"config_get"})")));
  JsonDocument r = b.call(R"({"id":10,"cmd":"read_now"})");
  CHECK(r["res"]["values"]["SW1.pressed"].is<int>());
  // run-mode commands do not disturb the outputs
  CHECK_EQ(b.hal.pin[25].mode, 1);
  CHECK(ok(b.call(R"({"id":11,"cmd":"mode_set","mode":"test"})")));
  CHECK(b.allSafe());
  CHECK(code(b.call(R"({"id":12,"cmd":"gpio_read","pin":1,"pull":7})")) == "E_BAD_PARAM");
}

TEST(f04_release_all_in_run_mode_stops_run_mode) {
  Bench b;
  storeAndRun(b, kPlantAlarm);
  b.call(R"({"id":1,"cmd":"mode_set","mode":"run"})");
  b.run(50000);
  CHECK(!b.allSafe());
  JsonDocument r = b.call(R"({"id":2,"cmd":"release_all"})");
  CHECK(ok(r));
  CHECK(r["res"]["released"].as<int>() >= 2);
  CHECK(b.allSafe());
  CHECK(b.call(R"({"id":3,"cmd":"hello"})")["res"]["mode"] == "test");
  b.run(3000000);
  CHECK(b.allSafe());
}

TEST(digital_in_debounce) {
  Bench b;
  storeAndRun(b, R"({"plan_hash":"h","sample_ms":50,"devices":[
    {"ref":"SW1","driver":"digital-in","pins":{"signal":27},"opts":{"pull":"up","active":"low","debounce_ms":20},"readings":["pressed"]},
    {"ref":"LED1","driver":"digital-out","pins":{"signal":26}}],
    "rules":[{"when":{"reading":"SW1.pressed","op":"eq","value":1},"then":[{"target":"LED1","action":"on"}],"otherwise":[{"target":"LED1","action":"off"}]}]})");
  b.call(R"({"id":1,"cmd":"mode_set","mode":"run"})");
  b.run(100000);
  CHECK_EQ(b.hal.pin[26].outLevel, 0);
  // a 5 ms glitch is ignored
  uint64_t t = b.hal.now;
  b.hal.edgeAt(27, t + 1000, 0);
  b.hal.edgeAt(27, t + 6000, 1);
  b.run(200000);
  CHECK_EQ(b.hal.pin[26].outLevel, 0);
  // a real press is seen
  t = b.hal.now;
  b.hal.edgeAt(27, t + 1000, 0);
  b.run(200000);
  CHECK_EQ(b.hal.pin[26].outLevel, 1);
}

static igor::FakeI2cDev mpu6050() {
  igor::FakeI2cDev d;
  d.addr = 0x68;
  d.mem[0x75] = 0x68;
  d.mem[0x6B] = 0x40;  // SLEEP bit set after power-up
  d.sleepReg = 0x6B;
  d.sleepMask = 0x40;
  d.dataFrom = 0x3B;
  d.dataTo = 0x48;
  d.mem[0x3B] = 0x40;  // ACCEL_XOUT = 0x4000 = 16384 -> 1 g at +-2 g
  d.mem[0x3C] = 0x00;
  d.mem[0x41] = 0xF0;  // TEMP_OUT = -4096
  d.mem[0x42] = 0x00;
  return d;
}

static const char* kMpuCfg = R"({"plan_hash":"imu","sample_ms":100,"devices":[
  {"ref":"U1","driver":"i2c-generic","pins":{"sda":21,"scl":22},"opts":{"address":"0x68",
    "init":[{"reg":"0x6B","value":"0x00"}],"init_delay_ms":10,
    "reads":[{"reading":"accel_x_g","reg":"0x3B","len":2,"signed":true,"scale":0.00006103515625},
             {"reading":"temperature_c","reg":"0x41","len":2,"signed":true,"scale":0.0029411764705882353,"offset":36.53}]},
   "readings":["accel_x_g","temperature_c"]},
  {"ref":"LED1","driver":"digital-out","pins":{"signal":26}}],
  "rules":[{"when":{"reading":"U1.accel_x_g","op":"gt","value":0.5},"then":[{"target":"LED1","action":"on"}],"otherwise":[{"target":"LED1","action":"off"}]}]})";

TEST(q1_i2c_generic_wakes_the_mpu6050_with_declared_init_steps) {
  Bench b;
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  b.hal.i2c.push_back(mpu6050());
  storeAndRun(b, kMpuCfg);
  // test-mode read_now runs the init too, then releases every pin
  JsonDocument r = b.call(R"({"id":1,"cmd":"read_now"})");
  CHECK(fabs(r["res"]["values"]["U1.accel_x_g"].as<double>() - 1.0) < 1e-3);
  CHECK(fabs(r["res"]["values"]["U1.temperature_c"].as<double>() - 24.483) < 0.01);
  CHECK(b.allSafe());
  // the only write the board ever made is the declared one
  for (auto& w : b.hal.i2c[0].writes) CHECK(w.size() == 2 && w[0] == 0x6B && w[1] == 0x00);
  CHECK(!b.hal.i2c[0].writes.empty());
  b.call(R"({"id":2,"cmd":"mode_set","mode":"run"})");
  b.run(300000);
  CHECK_EQ(b.hal.pin[26].outLevel, 1);
}

TEST(q1_without_init_the_sleeping_mpu6050_reads_zero) {
  std::string cfg = kMpuCfg;
  size_t a = cfg.find("\"init\":");
  size_t e = cfg.find("\"init_delay_ms\":10,");
  cfg.erase(a, e + strlen("\"init_delay_ms\":10,") - a);
  Bench b;
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  b.hal.i2c.push_back(mpu6050());
  storeAndRun(b, cfg);
  JsonDocument r = b.call(R"({"id":1,"cmd":"read_now"})");
  CHECK_EQ(r["res"]["values"]["U1.accel_x_g"].as<double>(), 0.0);
  CHECK(b.hal.i2c[0].writes.empty());
}

TEST(q1_init_steps_are_validated) {
  Bench b;
  std::string cfg = kMpuCfg;
  std::string five = "\"init\":[{\"reg\":\"0x6B\",\"value\":\"0x00\"},{\"reg\":\"0x6B\",\"value\":\"0x00\"},{\"reg\":\"0x6B\",\"value\":\"0x00\"},{\"reg\":\"0x6B\",\"value\":\"0x00\"},{\"reg\":\"0x6B\",\"value\":\"0x00\"}]";
  std::string c1 = cfg;
  c1.replace(c1.find("\"init\":[{\"reg\":\"0x6B\",\"value\":\"0x00\"}]"), strlen("\"init\":[{\"reg\":\"0x6B\",\"value\":\"0x00\"}]"), five);
  JsonDocument d = b.call("{\"id\":1,\"cmd\":\"config_set\",\"config\":" + minify(c1) + "}");
  CHECK(code(d) == "E_CONFIG_INVALID" && d["err"]["detail"]["path"] == "devices[0].opts.init");
  std::string c2 = cfg;
  c2.replace(c2.find("\"value\":\"0x00\""), strlen("\"value\":\"0x00\""), "\"value\":\"0x100\"");
  JsonDocument d2 = b.call("{\"id\":2,\"cmd\":\"config_set\",\"config\":" + minify(c2) + "}");
  CHECK(code(d2) == "E_CONFIG_INVALID" && d2["err"]["detail"]["path"] == "devices[0].opts.init[0].value");
  std::string c3 = cfg;
  c3.replace(c3.find("\"readings\":[\"accel_x_g\""), strlen("\"readings\":[\"accel_x_g\""), "\"readings\":[\"gyro_x_dps\"");
  JsonDocument d3 = b.call("{\"id\":3,\"cmd\":\"config_set\",\"config\":" + minify(c3) + "}");
  CHECK(code(d3) == "E_CONFIG_INVALID" && d3["err"]["detail"]["reason"] == "unknown_reading");
}

TEST(ct21_device_silent_sends_one_fault_and_drives_dependent_outputs_inactive) {
  Bench b;
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  b.hal.i2c.push_back(mpu6050());
  storeAndRun(b, kMpuCfg);
  b.call(R"({"id":1,"cmd":"mode_set","mode":"run"})");
  b.run(300000);
  CHECK_EQ(b.hal.pin[26].outLevel, 1);
  size_t mk = b.mark();
  b.hal.i2c[0].silent = true;
  b.run(1000000);
  int faults = 0;
  bool nullReading = false;
  for (JsonDocument& e : b.since(mk)) {
    if (e["evt"] == "fault") {
      faults++;
      CHECK(e["ref"] == "U1");
      CHECK(e["code"] == "E_DEVICE_SILENT");
    }
    if (e["evt"] == "reading" && e["values"]["U1.accel_x_g"].isNull()) nullReading = true;
    if (e["evt"] == "rule") CHECK(e["state"] == false && e["unknown"] == true);
  }
  CHECK_EQ(faults, 1);
  CHECK(nullReading);
  CHECK_EQ(b.hal.pin[26].outLevel, 0);
  // the device comes back: init runs again and the rule recovers
  b.hal.i2c[0].silent = false;
  b.hal.i2c[0].mem[0x6B] = 0x40;  // it was power-cycled
  b.run(500000);
  CHECK_EQ(b.hal.pin[26].outLevel, 1);
}

TEST(servo_and_display_in_run_mode) {
  Bench b;
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  igor::FakeI2cDev o;
  o.addr = 0x3C;
  b.hal.i2c.push_back(o);
  b.hal.adcMv[32] = 2000;
  storeAndRun(b, R"({"plan_hash":"s","sample_ms":100,"devices":[
    {"ref":"R1","driver":"adc","pins":{"signal":32},"readings":["position_mv"]},
    {"ref":"M1","driver":"pwm-servo","pins":{"signal":18},"opts":{"min_us":1000,"max_us":2000}},
    {"ref":"DS1","driver":"ssd1306","pins":{"sda":21,"scl":22},"opts":{"address":"0x3C"}}],
    "rules":[{"when":{"reading":"R1.position_mv","op":"gt","value":1500},"then":[{"target":"M1","action":"set_angle","params":{"deg":90}}],
              "otherwise":[{"target":"M1","action":"release"}]}],
    "display":[{"target":"DS1","lines":["IGOR {R1.position_mv} mV","x"]}]})");
  b.call(R"({"id":1,"cmd":"mode_set","mode":"run"})");
  CHECK(!b.hal.servoActive[18]);  // inactive before the first sample
  b.run(150000);
  CHECK(b.hal.servoActive[18]);
  CHECK_EQ(b.hal.servoUs[18].back(), 1500u);
  CHECK(b.hal.i2c[0].writes.size() > 25 + 6 + 64);
  b.hal.adcMv[32] = 1000;
  b.run(150000);
  CHECK(!b.hal.servoActive[18]);
  b.call(R"({"id":2,"cmd":"mode_set","mode":"test"})");
  CHECK(b.allSafe());
}

// BMP280/BME280 datasheet worked example (section 8 / 3.12): adc_T 519888 -> 25.08 C, adc_P 415148 -> 100653.27 Pa.
TEST(bme280_compensation_matches_the_datasheet_example) {
  igor::Bme280Cal c = {};
  c.T1 = 27504;
  c.T2 = 26435;
  c.T3 = -1000;
  c.P1 = 36477;
  c.P2 = -10685;
  c.P3 = 3024;
  c.P4 = 2855;
  c.P5 = 140;
  c.P6 = -7;
  c.P7 = 15500;
  c.P8 = -14600;
  c.P9 = 6000;
  int32_t tFine;
  int32_t t = igor::bme280Temp(c, 519888, &tFine);
  CHECK_EQ(t, 2508);
  CHECK_EQ(tFine, 128422);
  double p = igor::bme280Press(c, 415148, tFine) / 256.0;
  CHECK(fabs(p - 100653.27) < 1.0);
}

TEST(config_set_validates_driver_specific_options) {
  Bench b;
  struct C {
    const char* cfg;
    const char* path;
  } cases[] = {
      {R"({"plan_hash":"h","devices":[{"ref":"M1","driver":"pwm-servo","pins":{"signal":18}}]})", "devices[0].opts.min_us"},
      {R"({"plan_hash":"h","devices":[{"ref":"U1","driver":"pulse-echo","pins":{"trig":18,"echo":19},"readings":["distance_cm"]}]})", "devices[0].readings[0]"},
      {R"({"plan_hash":"h","devices":[{"ref":"U1","driver":"bme280","pins":{"sda":21,"scl":22},"opts":{"address":"0x76"},"readings":["altitude_m"]}]})", "devices[0].readings[0]"},
      {R"({"plan_hash":"h","devices":[{"ref":"U1","driver":"bme280","pins":{"sda":21,"scl":22}}]})", "devices[0].opts.address"},
      {R"({"plan_hash":"h","devices":[{"ref":"U1","driver":"bme280","pins":{"sda":21,"scl":22},"opts":{"address":"0x76"}},{"ref":"U2","driver":"bme280","pins":{"sda":21,"scl":22},"opts":{"address":"0x76"}}]})", "devices[1].opts.address"},
      {R"({"plan_hash":"h","devices":[{"ref":"U1","driver":"bme280","pins":{"sda":21,"scl":22},"opts":{"address":"0x76"}},{"ref":"U2","driver":"bme280","pins":{"sda":21,"scl":23},"opts":{"address":"0x77"}}]})", "devices[1].pins.sda"},
      {R"({"plan_hash":"h","devices":[{"ref":"S1","driver":"digital-in","pins":{"signal":34},"opts":{"pull":"up"}}]})", "devices[0].pins.signal"},
      {R"({"plan_hash":"h","devices":[{"ref":"S1","driver":"pulse-count","pins":{"signal":35},"opts":{"pull":"up"}}]})", "devices[0].pins.signal"},
      {R"({"plan_hash":"h","devices":[{"ref":"L1","driver":"digital-out","pins":{"signal":26},"readings":["x"]}]})", "devices[0].readings[0]"},
      {R"({"plan_hash":"h","devices":[]})", "devices"},
      {R"({"plan_hash":"h","devices":[{"ref":"L1","driver":"digital-out","pins":{}}]})", "devices[0].pins.signal"},
  };
  for (const C& c : cases) {
    JsonDocument d = b.call("{\"id\":1,\"cmd\":\"config_set\",\"config\":" + minify(c.cfg) + "}");
    if (code(d) != "E_CONFIG_INVALID" || !(d["err"]["detail"]["path"] == c.path)) fail(__FILE__, __LINE__, std::string(c.cfg) + " -> " + b.hal.out.back().text);
  }
  // two I2C devices sharing one bus are fine
  JsonDocument okd = b.call("{\"id\":2,\"cmd\":\"config_set\",\"config\":" +
                            minify(R"({"plan_hash":"h","devices":[{"ref":"U1","driver":"bme280","pins":{"sda":21,"scl":22},"opts":{"address":"0x76"}},{"ref":"DS1","driver":"ssd1306","pins":{"scl":22,"sda":21},"opts":{"address":"0x3C"}}]})") + "}");
  CHECK(ok(okd));
  CHECK(okd["res"]["pins_echo"][2]["role"] == "scl");  // order as parsed
}

// Clarifications to v1, C-01: the identity check after init. The MPU6050 card's runtime.i2c has
// check_id, so the host copies interface.id_register (0x75, expect 0x68) into opts.id.
static std::string withId(const char* expect) {
  std::string cfg = kMpuCfg;
  std::string at = "\"init_delay_ms\":10,";
  cfg.replace(cfg.find(at), at.size(), at + "\"id\":{\"reg\":\"0x75\",\"expect\":[\"" + expect + "\"]},");
  return cfg;
}

TEST(c01_identity_check_after_init_passes_for_the_right_chip) {
  Bench b;
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  b.hal.i2c.push_back(mpu6050());
  storeAndRun(b, withId("0x68"));
  JsonDocument r = b.call(R"({"id":1,"cmd":"read_now"})");
  CHECK(fabs(r["res"]["values"]["U1.accel_x_g"].as<double>() - 1.0) < 1e-3);
  CHECK(b.allSafe());
}

TEST(c01_identity_check_refuses_a_different_chip_with_e_device_id) {
  Bench b;
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  igor::FakeI2cDev other = mpu6050();
  other.mem[0x75] = 0x70;  // an MPU-6500 answers at the same address
  b.hal.i2c.push_back(other);
  storeAndRun(b, withId("0x68"));
  JsonDocument r = b.call(R"({"id":1,"cmd":"read_now"})");
  CHECK(r["res"]["values"]["U1.accel_x_g"].isNull());
  size_t mk = b.mark();
  b.call(R"({"id":2,"cmd":"mode_set","mode":"run"})");
  b.run(300000);
  int faults = 0;
  for (JsonDocument& e : b.since(mk))
    if (e["evt"] == "fault") {
      faults++;
      CHECK(e["code"] == "E_DEVICE_ID");
    }
  CHECK_EQ(faults, 1);
  CHECK_EQ(b.hal.pin[26].outLevel, 0);  // the rule's output stays inactive
}

TEST(c01_identity_check_is_validated) {
  Bench b;
  std::string cfg = withId("0x68");
  std::string bad = cfg;
  bad.replace(bad.find("\"expect\":[\"0x68\"]"), strlen("\"expect\":[\"0x68\"]"), "\"expect\":[]");
  JsonDocument d = b.call("{\"id\":1,\"cmd\":\"config_set\",\"config\":" + minify(bad) + "}");
  CHECK(code(d) == "E_CONFIG_INVALID" && d["err"]["detail"]["path"] == "devices[0].opts.id.expect");
  std::string bad2 = cfg;
  bad2.replace(bad2.find("\"reg\":\"0x75\""), strlen("\"reg\":\"0x75\""), "\"reg\":\"0x175\"");
  JsonDocument d2 = b.call("{\"id\":2,\"cmd\":\"config_set\",\"config\":" + minify(bad2) + "}");
  CHECK(code(d2) == "E_CONFIG_INVALID" && d2["err"]["detail"]["path"] == "devices[0].opts.id.reg");
}

TEST(b12_absent_rev_and_title_are_null_in_hello_and_config_get) {
  Bench b;
  storeAndRun(b, R"({"plan_hash":"h","devices":[{"ref":"LED1","driver":"digital-out","pins":{"signal":26}}]})");
  JsonDocument h = b.call(R"({"id":1,"cmd":"hello"})");
  CHECK(h["res"]["config"]["rev"].isNull() && h["res"]["config"]["title"].isNull());
  JsonDocument g = b.call(R"({"id":2,"cmd":"config_get"})");
  CHECK(g["res"]["config"]["rev"].isNull() && g["res"]["config"]["title"].isNull());
  CHECK(g["res"]["config"]["plan_hash"] == "h");
}

// Spec firmware-and-bridge task 1.1: C-08 named natively (the simulator half is in
// tests/contract/firmware-clarifications.test.ts).
static const char* kC08 = R"({
  "plan_hash":"sha256:c08","sample_ms":100,
  "devices":[
    {"ref":"U1","driver":"adc","pins":{"signal":34},"opts":{"atten_db":11},"readings":["moisture_mv","moisture_pct"]},
    {"ref":"LED1","driver":"digital-out","pins":{"signal":26},"opts":{"active":"high"}},
    {"ref":"BZ1","driver":"digital-out","pins":{"signal":25},"opts":{"active":"low"}}
  ],
  "rules":[{"when":WHEN,
    "then":[{"target":"LED1","action":"on"},{"target":"BZ1","action":"on"}],
    "otherwise":[{"target":"LED1","action":"on"},{"target":"BZ1","action":"on"}]}]
})";

static void c08Case(const std::string& when) {
  Bench b;
  b.hal.adcMv[34] = 2000;
  std::string cfg = kC08;
  cfg.replace(cfg.find("WHEN"), 4, when);
  storeAndRun(b, cfg);
  size_t mk = b.mark();
  CHECK(ok(b.call(R"({"id":1,"cmd":"mode_set","mode":"run"})")));
  b.run(350000);
  int rules = 0;
  for (JsonDocument& e : b.since(mk))
    if (e["evt"] == "rule") {
      rules++;
      CHECK(e["state"] == false);
      CHECK(e["unknown"] == true);
    }
  CHECK_EQ(rules, 1);
  CHECK_EQ(b.hal.pin[26].outLevel, 0);  // LED1 active high: inactive
  CHECK_EQ(b.hal.pin[25].outLevel, 1);  // BZ1 active low: inactive
}

TEST(c08_a_null_reading_gives_unknown_and_inactive_outputs) {
  c08Case(R"({"reading":"U1.moisture_pct","op":"lt","value":30})");
}

TEST(c08_one_null_among_several_conditions_sets_outputs_inactive) {
  c08Case(R"({"all":[{"reading":"U1.moisture_mv","op":"gt","value":0},{"reading":"U1.moisture_pct","op":"lt","value":30}]})");
}

TEST(c08_any_with_one_false_and_one_null_is_unknown) {
  c08Case(R"({"any":[{"reading":"U1.moisture_mv","op":"lt","value":0},{"reading":"U1.moisture_pct","op":"lt","value":30}]})");
}
