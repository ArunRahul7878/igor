// Framing, ids, dispatch, busy/cancel, durations: CT-02, CT-03, CT-04, CT-05, CT-22, malformed input.
#include <string.h>

#include "../card_commands_generated.h"
#include "../harness.h"

using namespace igt;
using igor::Pull;

TEST(boot_event_is_first_line_and_within_2000_ms) {
  Bench b;
  CHECK(b.hal.out.size() >= 1);
  JsonDocument d = b.line(0);
  CHECK_STR(d["evt"].as<const char*>(), "boot");
  CHECK_STR(d["fw"].as<const char*>(), "igor");
  CHECK_EQ(d["proto"].as<int>(), 1);
  CHECK_EQ(d["proto_minor"].as<int>(), 1);  // Clarifications to v1
  CHECK_STR(d["board"].as<const char*>(), "esp32-devkit-v1-30pin");
  CHECK_STR(d["mode"].as<const char*>(), "test");
  CHECK_STR(d["reset_reason"].as<const char*>(), "poweron");
  CHECK(b.hal.out[0].t < 2000000);
  CHECK(b.allSafe());
}

TEST(hello_reports_caps_and_null_config) {
  Bench b;
  JsonDocument d = b.call(R"({"id":1,"cmd":"hello"})");
  CHECK(ok(d));
  JsonObject r = d["res"];
  CHECK_STR(r["fw_version"].as<const char*>(), igor::kFwVersion);
  CHECK_STR(r["fw_version"].as<const char*>(), "0.2.0");
  CHECK(r["config"].isNull());
  CHECK_STR(r["mode"].as<const char*>(), "test");
  CHECK(r["uptime_ms"].is<long>());
  size_t n;
  const igor::CmdDef* t = igor::commandTable(&n);
  CHECK_EQ(r["caps"].size(), n);
  CHECK_EQ(n, (size_t)26);
  for (size_t i = 0; i < n; i++) CHECK_STR(r["caps"][i].as<const char*>(), t[i].name);
}

TEST(ct22_every_card_self_test_command_is_in_caps) {
  Bench b;
  JsonDocument d = b.call(R"({"id":1,"cmd":"hello"})");
  for (int i = 0; i < kCardSelfTestCommandCount; i++) {
    bool found = false;
    for (JsonVariant c : d["res"]["caps"].as<JsonArray>())
      if (strcmp(c.as<const char*>(), kCardSelfTestCommands[i]) == 0) found = true;
    if (!found) fail(__FILE__, __LINE__, std::string("missing from caps: ") + kCardSelfTestCommands[i]);
  }
}

TEST(ct22_every_cap_dispatches) {
  size_t n;
  const igor::CmdDef* t = igor::commandTable(&n);
  for (size_t i = 0; i < n; i++) {
    Bench b;
    JsonDocument d = b.call(std::string(R"({"id":5,"cmd":")") + t[i].name + "\"}");
    CHECK(code(d) != "E_UNKNOWN_CMD");
  }
}

TEST(ct02_exactly_one_response_per_request_same_id) {
  Bench b;
  const char* reqs[] = {
      R"({"id":10,"cmd":"ping"})",
      R"({"id":11,"cmd":"gpio_read","pin":21})",
      R"({"id":12,"cmd":"gpio_read","pin":1})",
      R"({"id":13,"cmd":"nope"})",
      R"({"id":14,"cmd":"adc_read","pin":34,"samples":4})",
      R"({"id":15,"cmd":"gpio_write","pin":23,"level":1,"hold_ms":5})",
      R"({"id":16,"cmd":"config_get"})",
      R"({"id":17,"cmd":"release_all"})",
  };
  size_t m = b.mark();
  for (const char* r : reqs) b.call(r);
  b.run(100000);
  for (long id = 10; id <= 17; id++) {
    int count = 0;
    for (JsonDocument& d : b.since(m))
      if (d["id"].is<long>() && d["id"].as<long>() == id && !d["ok"].isNull()) count++;
    CHECK_EQ(count, 1);
  }
}

TEST(ct03_unknown_request_fields_are_ignored) {
  Bench b;
  JsonDocument d = b.call(R"({"id":3,"cmd":"gpio_read","pin":21,"future":{"x":[1,2]},"note":"hi"})");
  CHECK(ok(d));
  CHECK(d["res"]["level"].is<int>());
}

TEST(ct04_busy_while_running_ping_and_cancel_still_work) {
  Bench b;
  uint64_t t = b.hal.now;
  b.hal.sendAt(t + 100000, "{\"id\":21,\"cmd\":\"gpio_read\",\"pin\":21}\n");
  b.hal.sendAt(t + 200000, "{\"id\":22,\"cmd\":\"ping\"}\n");
  b.hal.sendAt(t + 300000, "{\"id\":23,\"cmd\":\"cancel\"}\n");
  size_t m = b.mark();
  JsonDocument r = b.call(R"({"id":20,"cmd":"count_pulses","pin":27,"pull":"up","window_ms":3000})");
  CHECK_EQ(code(r), std::string("E_CANCELLED"));
  CHECK(r["err"]["detail"]["count"].is<long>());
  CHECK(r["err"]["detail"]["elapsed_ms"].as<long>() < 1000);
  b.run(10000);
  long i21 = b.findResponse(21, m), i22 = b.findResponse(22, m), i23 = b.findResponse(23, m), i20 = b.findResponse(20, m);
  CHECK(i21 >= 0 && i22 >= 0 && i23 >= 0);
  CHECK_EQ(code(b.line((size_t)i21)), std::string("E_BUSY"));
  CHECK(ok(b.line((size_t)i22)));
  CHECK(b.line((size_t)i22)["res"]["uptime_ms"].is<long>());
  JsonDocument c = b.line((size_t)i23);
  CHECK(ok(c));
  CHECK(c["res"]["cancelled"] == true);
  CHECK(i23 > i20);  // cancel answers after the cancelled command
  CHECK(b.allSafe());
}

TEST(cancel_with_nothing_running) {
  Bench b;
  JsonDocument d = b.call(R"({"id":4,"cmd":"cancel"})");
  CHECK(ok(d));
  CHECK(d["res"]["cancelled"] == false);
}

TEST(id_reuse_in_flight_is_refused_without_that_id) {
  Bench b;
  b.hal.sendAt(b.hal.now + 50000, "{\"id\":9,\"cmd\":\"ping\"}\n");
  size_t m = b.mark();
  JsonDocument r = b.call(R"({"id":9,"cmd":"count_pulses","pin":27,"pull":"up","window_ms":200})");
  CHECK(ok(r));
  int resp9 = 0;
  bool sawInFlight = false;
  for (JsonDocument& d : b.since(m)) {
    if (d["id"] == 9 && !d["ok"].isNull()) resp9++;
    if (d["id"].isNull() && d["err"]["detail"]["reason"] == "in_flight") {
      sawInFlight = true;
      CHECK(d["err"]["detail"]["value"] == 9);
    }
  }
  CHECK_EQ(resp9, 1);
  CHECK(sawInFlight);
  // after completion the id may be used again
  JsonDocument again = b.call(R"({"id":9,"cmd":"ping"})");
  CHECK(ok(again));
}

TEST(malformed_bad_json_and_non_objects) {
  Bench b;
  const char* bad[] = {"{oops", "[1,2,3]", "42", "\"text\"", "{\"id\":1,\"cmd\":\"ping\""};
  for (const char* s : bad) {
    size_t m = b.mark();
    b.raw(std::string(s) + "\n");
    b.run(1000);
    CHECK_EQ(b.hal.out.size(), m + 1);
    JsonDocument d = b.line(m);
    CHECK(d["id"].isNull());
    CHECK_EQ(code(d), std::string("E_BAD_JSON"));
  }
  JsonDocument d = b.call(R"({"id":2,"cmd":"ping"})");
  CHECK(ok(d));
}

TEST(malformed_empty_lines_ignored_crlf_accepted) {
  Bench b;
  size_t m = b.mark();
  b.raw("\n\r\n\n");
  b.run(1000);
  CHECK_EQ(b.hal.out.size(), m);
  b.raw("{\"id\":5,\"cmd\":\"ping\"}\r\n");
  b.run(1000);
  CHECK(b.findResponse(5, m) >= 0);
}

TEST(malformed_overlong_line_is_rejected_then_session_continues) {
  Bench b;
  std::string big = "{\"id\":7,\"cmd\":\"ping\",\"pad\":\"" + std::string(12100, 'x') + "\"}";
  size_t m = b.mark();
  b.raw(big + "\n");
  b.run(5000);
  CHECK_EQ(b.hal.out.size(), m + 1);
  JsonDocument d = b.line(m);
  CHECK(d["id"].isNull());
  CHECK_EQ(code(d), std::string("E_BAD_JSON"));
  CHECK(d["err"]["detail"]["reason"] == "line_too_long");
  CHECK(b.findResponse(7, m) < 0);
  CHECK(ok(b.call(R"({"id":8,"cmd":"ping"})")));
}

TEST(malformed_line_of_exactly_12000_bytes_is_accepted) {
  Bench b;
  std::string head = "{\"id\":7,\"cmd\":\"ping\",\"pad\":\"";
  std::string tail = "\"}";
  std::string line = head + std::string(12000 - head.size() - tail.size(), 'x') + tail;
  CHECK_EQ(line.size(), (size_t)12000);
  JsonDocument d = b.call(line);
  CHECK(ok(d));
  std::string line2 = head + std::string(12001 - head.size() - tail.size(), 'x') + tail;
  size_t m = b.mark();
  b.raw(line2 + "\r\n");
  b.run(1000);
  CHECK_EQ(code(b.line(m)), std::string("E_BAD_JSON"));
}

TEST(malformed_unknown_command) {
  Bench b;
  JsonDocument d = b.call(R"({"id":31,"cmd":"i2c_write","sda":21,"scl":22})");
  CHECK_EQ(code(d), std::string("E_UNKNOWN_CMD"));
  CHECK_EQ(d["id"].as<long>(), 31L);
  CHECK(b.allSafe());
}

TEST(malformed_ids) {
  Bench b;
  const char* bad[] = {R"({"id":"7","cmd":"ping"})", R"({"id":0,"cmd":"ping"})", R"({"id":2147483648,"cmd":"ping"})",
                       R"({"id":1.5,"cmd":"ping"})", R"({"id":true,"cmd":"ping"})", R"({"cmd":"ping"})", R"({"id":-3,"cmd":"ping"})"};
  for (const char* s : bad) {
    size_t m = b.mark();
    b.raw(std::string(s) + "\n");
    b.run(1000);
    CHECK_EQ(b.hal.out.size(), m + 1);
    JsonDocument d = b.line(m);
    CHECK(d["id"].isNull());
    CHECK_EQ(code(d), std::string("E_BAD_PARAM"));
    CHECK(d["err"]["detail"]["param"] == "id");
  }
  CHECK(ok(b.call(R"({"id":2147483647,"cmd":"ping"})")));
}

TEST(malformed_wrong_types) {
  Bench b;
  struct Case {
    const char* req;
    const char* param;
  } cases[] = {
      {R"({"id":1,"cmd":5})", "cmd"},
      {R"({"id":1})", "cmd"},
      {R"({"id":1,"cmd":"gpio_read","pin":"21"})", "pin"},
      {R"({"id":1,"cmd":"gpio_read","pin":21.5})", "pin"},
      {R"({"id":1,"cmd":"gpio_read","pin":true})", "pin"},
      {R"({"id":1,"cmd":"gpio_read"})", "pin"},
      {R"({"id":1,"cmd":"gpio_read","pin":21,"pull":"sideways"})", "pull"},
      {R"({"id":1,"cmd":"gpio_write","pin":23,"level":2})", "level"},
      {R"({"id":1,"cmd":"gpio_write","pin":23,"level":1,"hold_ms":true})", "hold_ms"},
      {R"({"id":1,"cmd":"gpio_write","pin":23,"level":1,"hold_ms":5001})", "hold_ms"},
      {R"({"id":1,"cmd":"gpio_write","pin":23,"level":1,"allow_strapping":"yes"})", "allow_strapping"},
      {R"({"id":1,"cmd":"adc_read","pin":34,"samples":0})", "samples"},
      {R"({"id":1,"cmd":"adc_read","pin":34,"atten_db":3})", "atten_db"},
      {R"({"id":1,"cmd":"adc_read","pin":23})", "pin"},
      {R"({"id":1,"cmd":"short_scan","pins":[21]})", "pins"},
      {R"({"id":1,"cmd":"short_scan","pins":[21,21]})", "pins"},
      {R"({"id":1,"cmd":"short_scan","pins":"21,22"})", "pins"},
      {R"({"id":1,"cmd":"i2c_scan","sda":21,"scl":21})", "scl"},
      {R"({"id":1,"cmd":"i2c_scan","sda":21,"scl":22,"khz":401})", "khz"},
      {R"({"id":1,"cmd":"i2c_id","sda":21,"scl":22,"addresses":["0x80"],"reg":"0x75"})", "addresses"},
      {R"({"id":1,"cmd":"i2c_id","sda":21,"scl":22,"addresses":["0x68"],"reg":"117"})", "reg"},
      {R"({"id":1,"cmd":"i2c_read","sda":21,"scl":22,"address":"0x68","reg":"0x75","len":33})", "len"},
      {R"({"id":1,"cmd":"count_pulses","pin":27})", "pull"},
      {R"({"id":1,"cmd":"count_pulses","pin":27,"pull":"up","progress_ms":50})", "progress_ms"},
      {R"({"id":1,"cmd":"count_pulses","pin":27,"pull":"up","window_ms":10001})", "window_ms"},
      {R"({"id":1,"cmd":"wait_edge","pin":27,"pull":"up"})", "edge"},
      {R"({"id":1,"cmd":"hx711_read","dout":19,"sck":18,"gain":100})", "gain"},
      {R"({"id":1,"cmd":"pulse_echo","trig":18,"echo":18})", "echo"},
      {R"({"id":1,"cmd":"servo_write","pin":18,"us":2600})", "us"},
      {R"({"id":1,"cmd":"servo_sweep","pin":18,"from_us":500,"to_us":2500,"step_us":5,"step_ms":200})", "step_ms"},
      {R"({"id":1,"cmd":"mode_set","mode":"debug"})", "mode"},
      {R"({"id":1,"cmd":"config_set","config":[1]})", "config"},
  };
  for (const Case& c : cases) {
    JsonDocument d = b.call(c.req);
    if (code(d) != "E_BAD_PARAM" || !(d["err"]["detail"]["param"] == c.param))
      fail(__FILE__, __LINE__, std::string("expected E_BAD_PARAM/") + c.param + " for " + c.req + ", got " + b.hal.out.back().text);
    CHECK(b.allSafe());
  }
}

TEST(responses_never_exceed_4096_bytes) {
  Bench b;
  for (int a = 0x08; a <= 0x77; a++) {
    igor::FakeI2cDev d;
    d.addr = (uint8_t)a;
    b.hal.i2c.push_back(d);
  }
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  JsonDocument d = b.call(R"({"id":1,"cmd":"i2c_scan","sda":21,"scl":22})");
  CHECK(ok(d));
  CHECK_EQ(d["res"]["found"].size(), (size_t)112);
  CHECK(b.hal.maxOutLine <= 4096);
}

// CT-05: every command answers within its maximum duration, including worst-case inputs.
TEST(ct05_every_command_answers_within_its_maximum) {
  const char* reqs[] = {
      R"({"id":1,"cmd":"hello"})",
      R"({"id":1,"cmd":"ping"})",
      R"({"id":1,"cmd":"cancel"})",
      R"({"id":1,"cmd":"release_all"})",
      R"({"id":1,"cmd":"mode_set","mode":"test"})",
      R"({"id":1,"cmd":"gpio_read","pin":21,"pull":"up"})",
      R"({"id":1,"cmd":"gpio_write","pin":23,"level":1,"hold_ms":5000})",
      R"({"id":1,"cmd":"gpio_pulse","pin":23,"count":20,"on_ms":2000,"off_ms":2000})",
      R"({"id":1,"cmd":"gpio_pulse","pin":23})",
      R"({"id":1,"cmd":"line_probe","pin":21})",
      R"({"id":1,"cmd":"short_scan","pins":[4,13,14,16,17,18,19,21,22,23,25,26,27,32,33,34]})",
      R"({"id":1,"cmd":"adc_read","pin":34,"samples":256})",
      R"({"id":1,"cmd":"wait_edge","pin":27,"pull":"up","edge":"falling","timeout_ms":30000})",
      R"({"id":1,"cmd":"wait_edge","pin":27,"pull":"up","edge":"falling","timeout_ms":100})",
      R"({"id":1,"cmd":"i2c_scan","sda":21,"scl":22,"khz":10})",
      R"({"id":1,"cmd":"i2c_id","sda":21,"scl":22,"addresses":["0x76","0x77"],"reg":"0xD0","len":4})",
      R"({"id":1,"cmd":"i2c_read","sda":21,"scl":22,"address":"0x76","reg":"0x88","len":32})",
      R"({"id":1,"cmd":"oled_pattern","sda":21,"scl":22,"addresses":["0x3C"]})",
      R"({"id":1,"cmd":"hx711_read","dout":19,"sck":18,"samples":80,"ready_timeout_ms":3000})",
      R"({"id":1,"cmd":"hx711_read","dout":4,"sck":13,"samples":80,"ready_timeout_ms":3000})",
      R"({"id":1,"cmd":"pulse_echo","trig":18,"echo":19,"repeats":20,"timeout_ms":200,"gap_ms":500})",
      R"({"id":1,"cmd":"pulse_echo","trig":18,"echo":19})",
      R"({"id":1,"cmd":"count_pulses","pin":27,"pull":"up","window_ms":10000})",
      R"({"id":1,"cmd":"count_pulses","pin":26,"pull":"none","window_ms":2000,"progress_ms":100})",
      R"({"id":1,"cmd":"servo_write","pin":18,"us":1500,"hold_ms":5000})",
      R"({"id":1,"cmd":"servo_sweep","pin":18,"from_us":1200,"to_us":1800})",
      R"({"id":1,"cmd":"servo_sweep","pin":18,"from_us":500,"to_us":2500,"step_us":10,"step_ms":70})",
      R"({"id":1,"cmd":"config_get"})",
      R"({"id":1,"cmd":"config_clear"})",
      R"({"id":1,"cmd":"read_now"})",
      R"({"id":1,"cmd":"cal_set","ref":"U1","kind":"two-point","raw_lo":0,"raw_hi":1,"out_lo":0,"out_hi":1})",
  };
  for (const char* rq : reqs) {
    Bench b;
    b.hal.pin[21].ext = 1;
    b.hal.pin[22].ext = 1;
    igor::FakeI2cDev oled;
    oled.addr = 0x3C;
    b.hal.i2c.push_back(oled);
    igor::FakeI2cDev bme;
    bme.addr = 0x76;
    bme.mem[0xD0] = 0x60;
    b.hal.i2c.push_back(bme);
    b.hal.hx.present = true;
    b.hal.hx.dout = 19;
    b.hal.hx.sck = 18;
    b.hal.hx.values = {100, 200, 300};
    b.hal.pin[4].floating = 1;  // HX711 absent on 4/13: DOUT never low
    b.hal.square(26, b.hal.now + 1000, 10000, 1900000);
    JsonDocument req;
    deserializeJson(req, rq);
    const igor::CmdDef* def = igor::findCommand(req["cmd"]);
    CHECK(def != nullptr);
    uint32_t maxMs = def->maxMs(req.as<JsonObjectConst>());
    b.call(rq);
    uint64_t took = b.respondedAt - b.sentAt;
    if (took > (uint64_t)maxMs * 1000) fail(__FILE__, __LINE__, std::string(rq) + " took " + std::to_string(took / 1000) + " ms, max " + std::to_string(maxMs));
    CHECK(b.hal.maxDelayUs <= 10000);
  }
}
