// Pin policy and safe state: CT-07, CT-08, CT-09, CT-10, CT-11.
#include "../harness.h"

using namespace igt;

namespace {

// Every pin-taking command, with "@" where the pin under test goes and valid values elsewhere.
const char* kPinTemplates[] = {
    R"({"id":1,"cmd":"gpio_read","pin":@})",
    R"({"id":1,"cmd":"gpio_write","pin":@,"level":1})",
    R"({"id":1,"cmd":"gpio_pulse","pin":@})",
    R"({"id":1,"cmd":"line_probe","pin":@})",
    R"({"id":1,"cmd":"short_scan","pins":[21,@]})",
    R"({"id":1,"cmd":"short_scan","pins":[@,22]})",
    R"({"id":1,"cmd":"adc_read","pin":@})",
    R"({"id":1,"cmd":"wait_edge","pin":@,"pull":"none","edge":"both"})",
    R"({"id":1,"cmd":"i2c_scan","sda":@,"scl":22})",
    R"({"id":1,"cmd":"i2c_scan","sda":21,"scl":@})",
    R"({"id":1,"cmd":"i2c_id","sda":@,"scl":22,"addresses":["0x68"],"reg":"0x75"})",
    R"({"id":1,"cmd":"i2c_id","sda":21,"scl":@,"addresses":["0x68"],"reg":"0x75"})",
    R"({"id":1,"cmd":"i2c_read","sda":@,"scl":22,"address":"0x68","reg":"0x75","len":1})",
    R"({"id":1,"cmd":"i2c_read","sda":21,"scl":@,"address":"0x68","reg":"0x75","len":1})",
    R"({"id":1,"cmd":"oled_pattern","sda":@,"scl":22,"addresses":["0x3C"]})",
    R"({"id":1,"cmd":"oled_pattern","sda":21,"scl":@,"addresses":["0x3C"]})",
    R"({"id":1,"cmd":"hx711_read","dout":@,"sck":18})",
    R"({"id":1,"cmd":"hx711_read","dout":19,"sck":@})",
    R"({"id":1,"cmd":"pulse_echo","trig":@,"echo":19})",
    R"({"id":1,"cmd":"pulse_echo","trig":18,"echo":@})",
    R"({"id":1,"cmd":"count_pulses","pin":@,"pull":"none"})",
    R"({"id":1,"cmd":"servo_write","pin":@,"us":1500})",
    R"({"id":1,"cmd":"servo_sweep","pin":@,"from_us":1400,"to_us":1600})",
};

std::string fill(const char* tpl, const std::string& pin) {
  std::string s = tpl;
  size_t at = s.find('@');
  s.replace(at, 1, pin);
  return s;
}

std::string withStrap(const std::string& req) { return req.substr(0, req.size() - 1) + ",\"allow_strapping\":true}"; }

}  // namespace

TEST(generated_pin_table_matches_contract_section_6) {
  using namespace igor_pins;
  int forbidden[] = {0, 1, 3, 6, 7, 8, 9, 10, 11};
  for (int g : forbidden) CHECK_EQ((int)kPins[g].cls, (int)PIN_FORBIDDEN);
  int inputOnly[] = {34, 35, 36, 39};
  for (int g : inputOnly) CHECK_EQ((int)kPins[g].cls, (int)PIN_INPUT_ONLY);
  int strap[] = {2, 5, 12, 15};
  for (int g : strap) CHECK_EQ((int)kPins[g].cls, (int)PIN_STRAPPING);
  int general[] = {4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33};
  for (int g : general) CHECK_EQ((int)kPins[g].cls, (int)PIN_GENERAL);
  int classified = 9 + 4 + 4 + 15;
  int nonForbidden = 0;
  for (int g = 0; g < kGpioCount; g++)
    if (kPins[g].cls != PIN_FORBIDDEN) nonForbidden++;
  CHECK_EQ(nonForbidden, classified - 9);
}

TEST(ct07_forbidden_gpio_refused_by_every_command_and_no_pin_changes) {
  const char* forbidden[] = {"0", "1", "3", "6", "7", "8", "9", "10", "11", "20", "24", "28", "31", "37", "38", "40", "41", "99", "255", "1000"};
  for (const char* tpl : kPinTemplates) {
    for (const char* g : forbidden) {
      for (int strap = 0; strap < 2; strap++) {
        Bench b;
        uint32_t calls[40];
        for (int i = 0; i < 40; i++) calls[i] = b.hal.pin[i].calls;
        std::string req = fill(tpl, g);
        if (strap) req = withStrap(req);
        JsonDocument d = b.call(req);
        if (code(d) != "E_PIN_FORBIDDEN") fail(__FILE__, __LINE__, req + " -> " + b.hal.out.back().text);
        for (int i = 0; i < 40; i++)
          if (b.hal.pin[i].calls != calls[i]) fail(__FILE__, __LINE__, req + " touched GPIO" + std::to_string(i));
        CHECK_EQ(b.core->policyViolations(), 0u);
      }
    }
  }
}

TEST(b01_negative_or_non_integer_pins_are_bad_params) {
  for (const char* tpl : kPinTemplates) {
    for (const char* g : {"-1", "-40", "2.5", "\"21\"", "null", "[21]"}) {
      Bench b;
      std::string req = fill(tpl, g);
      JsonDocument d = b.call(req);
      if (code(d) != "E_BAD_PARAM") fail(__FILE__, __LINE__, req + " -> " + b.hal.out.back().text);
      CHECK(b.allSafe());
    }
  }
}

// B-04: bad parameters, then the same GPIO twice, then forbidden, then input-only / pull, then strapping.
TEST(b04_order_of_checks) {
  struct C {
    const char* req;
    const char* code;
    const char* param;
  } cases[] = {
      {R"({"id":1,"cmd":"i2c_scan","sda":1,"scl":1,"khz":999})", "E_BAD_PARAM", "khz"},
      {R"({"id":1,"cmd":"i2c_scan","sda":1,"scl":1})", "E_BAD_PARAM", "scl"},
      {R"({"id":1,"cmd":"i2c_scan","sda":12,"scl":1})", "E_PIN_FORBIDDEN", "scl"},
      {R"({"id":1,"cmd":"i2c_scan","sda":12,"scl":34})", "E_PIN_INPUT_ONLY", "scl"},
      {R"({"id":1,"cmd":"i2c_scan","sda":12,"scl":22})", "E_PIN_STRAPPING", "sda"},
      {R"({"id":1,"cmd":"pulse_echo","trig":35,"echo":6,"repeats":0})", "E_BAD_PARAM", "repeats"},
      {R"({"id":1,"cmd":"pulse_echo","trig":35,"echo":6})", "E_PIN_FORBIDDEN", "echo"},
      {R"({"id":1,"cmd":"hx711_read","dout":2,"sck":36})", "E_PIN_INPUT_ONLY", "sck"},
      {R"({"id":1,"cmd":"short_scan","pins":[5,1,1]})", "E_BAD_PARAM", "pins"},
      {R"({"id":1,"cmd":"short_scan","pins":[5,1]})", "E_PIN_FORBIDDEN", "pins"},
      {R"({"id":1,"cmd":"adc_read","pin":1,"samples":999})", "E_BAD_PARAM", "samples"},
      {R"({"id":1,"cmd":"adc_read","pin":5})", "E_PIN_STRAPPING", "pin"},
      {R"({"id":1,"cmd":"count_pulses","pin":36,"pull":"up","window_ms":5})", "E_BAD_PARAM", "window_ms"},
      {R"({"id":1,"cmd":"count_pulses","pin":36,"pull":"up"})", "E_NO_INTERNAL_PULL", "pin"},
  };
  for (const C& c : cases) {
    Bench b;
    JsonDocument d = b.call(c.req);
    if (code(d) != c.code || !(d["err"]["detail"]["param"] == c.param)) fail(__FILE__, __LINE__, std::string(c.req) + " -> " + b.hal.out.back().text);
  }
  // busy beats mode and parameters; mode beats parameters
  Bench b;
  b.hal.sendAt(b.hal.now + 50000, "{\"id\":3,\"cmd\":\"gpio_read\",\"pin\":1,\"pull\":7}\n");
  size_t m = b.mark();
  b.call(R"({"id":2,"cmd":"count_pulses","pin":27,"pull":"up","window_ms":200})");
  CHECK_EQ(code(b.line((size_t)b.findResponse(3, m))), std::string("E_BUSY"));
}

TEST(ct08_input_only_pins_never_outputs_never_pulled) {
  const char* outTemplates[] = {
      R"({"id":1,"cmd":"gpio_write","pin":@,"level":1})",
      R"({"id":1,"cmd":"gpio_pulse","pin":@})",
      R"({"id":1,"cmd":"i2c_scan","sda":@,"scl":22})",
      R"({"id":1,"cmd":"i2c_scan","sda":21,"scl":@})",
      R"({"id":1,"cmd":"i2c_id","sda":@,"scl":22,"addresses":["0x68"],"reg":"0x75"})",
      R"({"id":1,"cmd":"i2c_read","sda":21,"scl":@,"address":"0x68","reg":"0x75","len":1})",
      R"({"id":1,"cmd":"oled_pattern","sda":@,"scl":22,"addresses":["0x3C"]})",
      R"({"id":1,"cmd":"hx711_read","dout":19,"sck":@})",
      R"({"id":1,"cmd":"pulse_echo","trig":@,"echo":19})",
      R"({"id":1,"cmd":"servo_write","pin":@,"us":1500})",
      R"({"id":1,"cmd":"servo_sweep","pin":@,"from_us":1400,"to_us":1600})",
  };
  const char* pullTemplates[] = {
      R"({"id":1,"cmd":"gpio_read","pin":@,"pull":"up"})",
      R"({"id":1,"cmd":"gpio_read","pin":@,"pull":"down"})",
      R"({"id":1,"cmd":"line_probe","pin":@})",
      R"({"id":1,"cmd":"wait_edge","pin":@,"pull":"up","edge":"falling"})",
      R"({"id":1,"cmd":"wait_edge","pin":@,"pull":"down","edge":"rising"})",
      R"({"id":1,"cmd":"count_pulses","pin":@,"pull":"down"})",
  };
  const char* okTemplates[] = {
      R"({"id":1,"cmd":"gpio_read","pin":@})",
      R"({"id":1,"cmd":"adc_read","pin":@,"samples":2})",
      R"({"id":1,"cmd":"hx711_read","dout":@,"sck":18,"ready_timeout_ms":100})",
      R"({"id":1,"cmd":"pulse_echo","trig":18,"echo":@,"repeats":1})",
      R"({"id":1,"cmd":"count_pulses","pin":@,"pull":"none","window_ms":10})",
      R"({"id":1,"cmd":"wait_edge","pin":@,"pull":"none","edge":"rising","timeout_ms":100})",
      R"({"id":1,"cmd":"short_scan","pins":[@,21]})",
  };
  const int pins[] = {34, 35, 36, 39};
  for (int g : pins) {
    std::string gs = std::to_string(g);
    for (const char* t : outTemplates) {
      Bench b;
      JsonDocument d = b.call(fill(t, gs));
      if (code(d) != "E_PIN_INPUT_ONLY") fail(__FILE__, __LINE__, fill(t, gs) + " -> " + b.hal.out.back().text);
      CHECK_EQ(b.hal.pin[g].outputs, 0u);
    }
    for (const char* t : pullTemplates) {
      Bench b;
      JsonDocument d = b.call(fill(t, gs));
      if (code(d) != "E_NO_INTERNAL_PULL") fail(__FILE__, __LINE__, fill(t, gs) + " -> " + b.hal.out.back().text);
      CHECK_EQ(b.hal.pin[g].pulls, 0u);
    }
    for (const char* t : okTemplates) {
      Bench b;
      JsonDocument d = b.call(fill(t, gs));
      if (!ok(d)) fail(__FILE__, __LINE__, fill(t, gs) + " -> " + b.hal.out.back().text);
      CHECK_EQ(b.hal.pin[g].outputs, 0u);
      CHECK_EQ(b.hal.pin[g].pulls, 0u);
      CHECK(b.allSafe());
    }
  }
}

TEST(ct09_strapping_pins_need_allow_strapping) {
  const int pins[] = {2, 5, 12, 15};
  for (int g : pins) {
    for (const char* tpl : kPinTemplates) {
      std::string req = fill(tpl, std::to_string(g));
      if (req.find("adc_read") != std::string::npos && g == 5) continue;  // GPIO5 has no ADC: E_BAD_PARAM after the policy passes
      Bench b;
      JsonDocument d = b.call(req);
      if (code(d) != "E_PIN_STRAPPING") fail(__FILE__, __LINE__, req + " -> " + b.hal.out.back().text);
      Bench b2;
      b2.hal.pin[21].ext = 1;
      b2.hal.pin[22].ext = 1;
      JsonDocument d2 = b2.call(withStrap(req));
      if (code(d2) == "E_PIN_STRAPPING" || code(d2) == "E_PIN_FORBIDDEN") fail(__FILE__, __LINE__, withStrap(req) + " -> " + b2.hal.out.back().text);
    }
  }
}

TEST(ct10_safe_state_after_success_error_and_cancel) {
  Bench b;
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  igor::FakeI2cDev d;
  d.addr = 0x3C;
  b.hal.i2c.push_back(d);
  b.hal.hx.present = true;
  b.hal.hx.dout = 19;
  b.hal.hx.sck = 18;
  b.hal.echoTrig = 16;
  b.hal.echoPin = 17;
  b.hal.echoHighUs = 1200;
  const char* reqs[] = {
      R"({"id":1,"cmd":"gpio_read","pin":21,"pull":"up"})",
      R"({"id":2,"cmd":"gpio_pulse","pin":23,"count":2,"on_ms":5,"off_ms":5})",
      R"({"id":3,"cmd":"line_probe","pin":25})",
      R"({"id":4,"cmd":"short_scan","pins":[25,26,27,34]})",
      R"({"id":5,"cmd":"adc_read","pin":34})",
      R"({"id":6,"cmd":"wait_edge","pin":27,"pull":"up","edge":"falling","timeout_ms":100})",
      R"({"id":7,"cmd":"i2c_scan","sda":21,"scl":22})",
      R"({"id":8,"cmd":"i2c_id","sda":21,"scl":22,"addresses":["0x3C"],"reg":"0x00"})",
      R"({"id":9,"cmd":"oled_pattern","sda":21,"scl":22,"addresses":["0x3C"]})",
      R"({"id":10,"cmd":"hx711_read","dout":19,"sck":18,"samples":3})",
      R"({"id":11,"cmd":"pulse_echo","trig":16,"echo":17,"repeats":2})",
      R"({"id":12,"cmd":"count_pulses","pin":27,"pull":"up","window_ms":50})",
      R"({"id":13,"cmd":"servo_sweep","pin":18,"from_us":1400,"to_us":1500,"step_us":50})",
      R"({"id":14,"cmd":"gpio_write","pin":23,"level":3})",
      R"({"id":15,"cmd":"gpio_pulse","pin":34})",
      R"({"id":16,"cmd":"bogus","pin":23})",
  };
  for (const char* r : reqs) {
    b.call(r);
    if (!b.allSafe()) fail(__FILE__, __LINE__, std::string(r) + " left unsafe pins: " + b.unsafePins());
  }
  // cancel in the middle of a pulse train
  b.hal.sendAt(b.hal.now + 150000, "{\"id\":31,\"cmd\":\"cancel\"}\n");
  JsonDocument c = b.call(R"({"id":30,"cmd":"gpio_pulse","pin":23,"count":10,"on_ms":100,"off_ms":100})");
  CHECK_EQ(code(c), std::string("E_CANCELLED"));
  CHECK(b.allSafe());
  b.hal.sendAt(b.hal.now + 150000, "{\"id\":33,\"cmd\":\"cancel\"}\n");
  JsonDocument s = b.call(R"({"id":32,"cmd":"servo_sweep","pin":18,"from_us":1000,"to_us":2000})");
  CHECK_EQ(code(s), std::string("E_CANCELLED"));
  CHECK(s["err"]["detail"]["done"] == false);
  CHECK(!b.hal.servoActive[18]);
  CHECK(b.allSafe());
  CHECK_EQ(b.core->policyViolations(), 0u);
}

TEST(holds_drive_then_return_to_input) {
  Bench b;
  JsonDocument d = b.call(R"({"id":1,"cmd":"gpio_write","pin":23,"level":1,"hold_ms":300})");
  CHECK(ok(d));
  CHECK_EQ(b.hal.pin[23].mode, 1);
  CHECK_EQ(b.hal.pin[23].outLevel, 1);
  // another command on another pin does not end the hold
  b.call(R"({"id":2,"cmd":"gpio_read","pin":21})");
  CHECK_EQ(b.hal.pin[23].mode, 1);
  b.run(320000);
  CHECK(b.allSafe());
  // servo_write holds its PWM, then releases
  JsonDocument s = b.call(R"({"id":3,"cmd":"servo_write","pin":18,"us":1700,"hold_ms":200})");
  CHECK(ok(s));
  CHECK(b.hal.servoActive[18]);
  CHECK_EQ(b.hal.servoUs[18].back(), 1700u);
  b.run(220000);
  CHECK(!b.hal.servoActive[18]);
  CHECK(b.allSafe());
  // release_all ends a hold early and counts it
  b.call(R"({"id":4,"cmd":"gpio_write","pin":23,"level":0,"hold_ms":5000})");
  JsonDocument r = b.call(R"({"id":5,"cmd":"release_all"})");
  CHECK_EQ(r["res"]["released"].as<int>(), 1);
  CHECK(b.allSafe());
  // a new command on a held pin takes it over
  b.call(R"({"id":6,"cmd":"gpio_write","pin":23,"level":1,"hold_ms":5000})");
  b.call(R"({"id":7,"cmd":"gpio_read","pin":23})");
  CHECK(b.allSafe());
}

TEST(ct11_host_silent_10_s_with_a_hold_releases_everything) {
  Bench b;
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  igor::FakeI2cDev d;
  d.addr = 0x3C;
  b.hal.i2c.push_back(d);
  JsonDocument r = b.call(R"({"id":1,"cmd":"oled_pattern","sda":21,"scl":22,"addresses":["0x3C"],"hold_ms":60000})");
  CHECK(ok(r));
  CHECK(r["res"]["drawn"] == true);
  size_t m = b.mark();
  b.run(9000000);
  CHECK_EQ(b.hal.out.size(), m);  // nothing yet
  b.run(1200000);
  bool released = false;
  for (JsonDocument& e : b.since(m))
    if (e["evt"] == "released" && e["reason"] == "host_silent") released = true;
  CHECK(released);
  CHECK(b.allSafe());
  // no hold, no event
  size_t m2 = b.mark();
  b.run(15000000);
  CHECK_EQ(b.hal.out.size(), m2);
}

TEST(ct11_lines_from_the_host_keep_a_hold_alive) {
  Bench b;
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  igor::FakeI2cDev d;
  d.addr = 0x3C;
  b.hal.i2c.push_back(d);
  b.call(R"({"id":1,"cmd":"oled_pattern","sda":21,"scl":22,"addresses":["0x3C"],"hold_ms":30000})");
  size_t m = b.mark();
  for (int i = 0; i < 4; i++) {
    b.run(6000000);
    b.call(R"({"id":2,"cmd":"ping"})");
  }
  for (JsonDocument& e : b.since(m)) CHECK(!(e["evt"] == "released"));
  // the hold ends at 30 s: one more display-off (0xAE) after the one in the init sequence
  auto offs = [&]() {
    int n = 0;
    for (auto& w : b.hal.i2c[0].writes)
      if (w.size() == 2 && w[0] == 0x00 && w[1] == 0xAE) n++;
    return n;
  };
  int before = offs();
  b.run(8000000);
  CHECK_EQ(offs(), before + 1);
  CHECK(b.allSafe());
}
