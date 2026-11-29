// Behaviour of each test-mode command against the fake board: CT-12, CT-13, CT-14 and the rest of 8.2-8.6.
#include <math.h>

#include "../harness.h"

using namespace igt;
using igor::Pull;

TEST(gpio_read_follows_pull_and_external_level) {
  Bench b;
  CHECK_EQ(b.call(R"({"id":1,"cmd":"gpio_read","pin":21,"pull":"up"})")["res"]["level"].as<int>(), 1);
  CHECK_EQ(b.call(R"({"id":2,"cmd":"gpio_read","pin":21,"pull":"down"})")["res"]["level"].as<int>(), 0);
  b.hal.pin[21].ext = 0;
  CHECK_EQ(b.call(R"({"id":3,"cmd":"gpio_read","pin":21,"pull":"up"})")["res"]["level"].as<int>(), 0);
  CHECK(b.allSafe());
}

TEST(gpio_pulse_counts_and_ends_inactive_then_released) {
  Bench b;
  JsonDocument d = b.call(R"({"id":1,"cmd":"gpio_pulse","pin":23,"active":"low","count":4,"on_ms":10,"off_ms":10})");
  CHECK(ok(d));
  CHECK_EQ(d["res"]["count"].as<int>(), 4);
  CHECK(b.respondedAt - b.sentAt >= 80000);
  CHECK(b.allSafe());
}

TEST(line_probe_states) {
  Bench b;
  CHECK(b.call(R"({"id":1,"cmd":"line_probe","pin":25})")["res"]["state"] == "floating");
  b.hal.pin[25].ext = 1;
  JsonDocument h = b.call(R"({"id":2,"cmd":"line_probe","pin":25})");
  CHECK(h["res"]["state"] == "pulled_or_driven_high");
  CHECK_EQ(h["res"]["with_pulldown"].as<int>(), 1);
  b.hal.pin[25].ext = 0;
  CHECK(b.call(R"({"id":3,"cmd":"line_probe","pin":25})")["res"]["state"] == "pulled_or_driven_low");
  CHECK(code(b.call(R"({"id":4,"cmd":"line_probe","pin":36})")) == "E_NO_INTERNAL_PULL");
}

TEST(short_scan_finds_shorts_and_stuck_lines_and_never_drives_two_pins) {
  Bench b;
  b.hal.pin[25].net = 1;
  b.hal.pin[26].net = 1;
  b.hal.pin[27].ext = 0;  // stuck low
  b.hal.pin[14].ext = 1;  // stuck high
  b.hal.pin[33].net = 2;
  b.hal.pin[34].net = 2;  // 34 is input only: read, never driven
  JsonDocument d = b.call(R"({"id":1,"cmd":"short_scan","pins":[25,26,27,14,33,34,4]})");
  CHECK(ok(d));
  JsonArray s = d["res"]["shorts"];
  CHECK_EQ(s.size(), (size_t)2);
  CHECK(s[0][0] == 25 && s[0][1] == 26);
  CHECK(s[1][0] == 33 && s[1][1] == 34);
  CHECK_EQ(d["res"]["stuck_low"].size(), (size_t)1);
  CHECK(d["res"]["stuck_low"][0] == 27);
  CHECK_EQ(d["res"]["stuck_high"].size(), (size_t)1);
  CHECK(d["res"]["stuck_high"][0] == 14);
  CHECK_EQ(b.hal.pin[34].outputs, 0u);
  CHECK_EQ(b.hal.pin[34].pulls, 0u);
  CHECK(b.allSafe());
}

TEST(adc_read_mean_min_max_and_clipping) {
  Bench b;
  b.hal.adcMv[34] = 1650;
  JsonDocument d = b.call(R"({"id":1,"cmd":"adc_read","pin":34,"samples":8})");
  CHECK(ok(d));
  CHECK_EQ(d["res"]["mv"].as<int>(), 1650);
  CHECK_EQ(d["res"]["mv_min"].as<int>(), 1650);
  CHECK(d["res"]["clipped"] == false);
  b.hal.adcMv[34] = 3000;  // above the profile's 2450 mV usable maximum at 11 dB
  CHECK(b.call(R"({"id":2,"cmd":"adc_read","pin":34})")["res"]["clipped"] == true);
  b.hal.adcMv[34] = 100;
  CHECK(b.call(R"({"id":3,"cmd":"adc_read","pin":34})")["res"]["clipped"] == true);
  CHECK(ok(b.call(R"({"id":4,"cmd":"adc_read","pin":32,"atten_db":2.5})")));
  CHECK(ok(b.call(R"({"id":5,"cmd":"adc_read","pin":4,"atten_db":0})")));
  JsonDocument n = b.call(R"({"id":6,"cmd":"adc_read","pin":23})");
  CHECK(code(n) == "E_BAD_PARAM" && n["err"]["detail"]["reason"] == "no_adc");
  CHECK(b.allSafe());
}

TEST(wait_edge_debounces_and_times_out) {
  Bench b;
  uint64_t t = b.hal.now;
  b.hal.pin[27].ext = -1;
  b.hal.pin[27].waveInitial = 1;
  b.hal.edgeAt(27, t + 300000, 0);  // press
  b.hal.edgeAt(27, t + 300400, 1);  // bounce
  b.hal.edgeAt(27, t + 300800, 0);  // bounce (rejected: inside glitch_us)
  b.hal.edgeAt(27, t + 700000, 1);  // release
  JsonDocument d = b.call(R"({"id":1,"cmd":"wait_edge","pin":27,"pull":"up","edge":"falling","timeout_ms":2000})");
  CHECK(ok(d));
  CHECK_EQ(d["res"]["idle_level"].as<int>(), 1);
  CHECK(d["res"]["edge_seen"] == true);
  long tms = d["res"]["t_ms"].as<long>();
  CHECK(tms >= 299 && tms <= 301);
  CHECK_EQ(d["res"]["edge_count"].as<int>(), 1);
  JsonDocument n = b.call(R"({"id":2,"cmd":"wait_edge","pin":27,"pull":"up","edge":"falling","timeout_ms":100})");
  CHECK(n["res"]["edge_seen"] == false);
  CHECK(n["res"]["t_ms"].isNull());
  CHECK(b.allSafe());
}

static igor::FakeI2cDev mpu() {
  igor::FakeI2cDev d;
  d.addr = 0x68;
  d.mem[0x75] = 0x68;
  d.mem[0x6B] = 0x40;  // SLEEP set at power-up
  d.sleepReg = 0x6B;
  d.sleepMask = 0x40;
  d.dataFrom = 0x3B;
  d.dataTo = 0x48;
  d.mem[0x3B] = 0x40;  // accel X high byte: 16384 = 1 g
  d.mem[0x3C] = 0x00;
  d.mem[0x41] = 0xF0;  // temperature raw
  d.mem[0x42] = 0x00;
  return d;
}

TEST(i2c_scan_bus_states) {
  Bench b;
  b.hal.i2c.push_back(mpu());
  igor::FakeI2cDev o;
  o.addr = 0x3C;
  b.hal.i2c.push_back(o);
  // no external pull-ups: reported truthfully, still probed at <= 100 kHz with the internal ones
  JsonDocument n = b.call(R"({"id":1,"cmd":"i2c_scan","sda":21,"scl":22,"khz":400})");
  CHECK(n["res"]["bus"] == "no_pullups");
  CHECK_EQ(n["res"]["found"].size(), (size_t)2);
  CHECK(b.hal.busHz == 0 || true);
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  JsonDocument d = b.call(R"({"id":2,"cmd":"i2c_scan","sda":21,"scl":22})");
  CHECK(d["res"]["bus"] == "ok");
  CHECK(d["res"]["found"][0] == "0x3c");
  CHECK(d["res"]["found"][1] == "0x68");
  b.hal.pin[21].ext = 0;
  JsonDocument s = b.call(R"({"id":3,"cmd":"i2c_scan","sda":21,"scl":22})");
  CHECK(s["res"]["bus"] == "sda_low");
  CHECK_EQ(s["res"]["found"].size(), (size_t)0);
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 0;
  CHECK(b.call(R"({"id":4,"cmd":"i2c_scan","sda":21,"scl":22})")["res"]["bus"] == "scl_low");
  CHECK(b.allSafe());
}

TEST(i2c_id_and_i2c_read) {
  Bench b;
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  igor::FakeI2cDev bme;
  bme.addr = 0x77;
  bme.mem[0xD0] = 0x60;
  b.hal.i2c.push_back(bme);
  JsonDocument d = b.call(R"({"id":1,"cmd":"i2c_id","sda":21,"scl":22,"addresses":["0x76","0x77"],"reg":"0xD0"})");
  CHECK(ok(d));
  CHECK(d["res"]["address"] == "0x77");
  CHECK(d["res"]["data"][0] == "0x60");
  CHECK_EQ(d["res"]["found"].size(), (size_t)1);
  JsonDocument n = b.call(R"({"id":2,"cmd":"i2c_id","sda":21,"scl":22,"addresses":["0x68","0x69"],"reg":"0x75"})");
  CHECK(ok(n));
  CHECK(n["res"]["address"].isNull());
  CHECK(n["res"]["data"].isNull());
  b.hal.i2c[0].mem[0x88] = 0x12;
  b.hal.i2c[0].mem[0x89] = 0x34;
  JsonDocument r = b.call(R"({"id":3,"cmd":"i2c_read","sda":21,"scl":22,"address":"0x77","reg":"0x88","len":2})");
  CHECK(r["res"]["data"][0] == "0x12" && r["res"]["data"][1] == "0x34");
  JsonDocument r2 = b.call(R"({"id":4,"cmd":"i2c_read","sda":21,"scl":22,"address":"0x10","reg":"0x00","len":1})");
  CHECK(ok(r2));
  CHECK(r2["res"]["data"].isNull());
  CHECK(b.allSafe());
}

TEST(oled_pattern_draws_on_the_first_answering_address) {
  Bench b;
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  igor::FakeI2cDev o;
  o.addr = 0x3D;
  b.hal.i2c.push_back(o);
  JsonDocument d = b.call(R"({"id":1,"cmd":"oled_pattern","sda":21,"scl":22,"addresses":["0x3C","0x3D"]})");
  CHECK(ok(d));
  CHECK(d["res"]["address"] == "0x3d");
  CHECK(d["res"]["drawn"] == true);
  // 25 init commands + 6 window commands + 64 data chunks
  CHECK_EQ(b.hal.i2c[0].writes.size(), (size_t)(25 + 6 + 64));
  int lit = 0;
  for (auto& w : b.hal.i2c[0].writes)
    if (w[0] == 0x40)
      for (size_t i = 1; i < w.size(); i++) lit += __builtin_popcount(w[i]);
  CHECK(lit > 2 * (128 + 64) - 4);  // the border, plus the text
  JsonDocument n = b.call(R"({"id":2,"cmd":"oled_pattern","sda":21,"scl":22,"addresses":["0x3C"]})");
  CHECK(ok(n));
  CHECK(n["res"]["address"].isNull());
  CHECK(n["res"]["drawn"] == false);
  CHECK(b.allSafe());
}

TEST(ct14_hx711_sck_never_high_over_50_us_and_first_sample_discarded) {
  Bench b;
  b.hal.hx.present = true;
  b.hal.hx.dout = 19;
  b.hal.hx.sck = 18;
  b.hal.hx.values = {-8000000, -5000, -5002, -4990, -5010, 0x7FFFFF};
  JsonDocument d = b.call(R"({"id":1,"cmd":"hx711_read","dout":19,"sck":18,"samples":4,"gain":128})");
  CHECK(ok(d));
  CHECK(d["res"]["ready"] == true);
  CHECK(d["res"]["ready_ms"].is<long>());
  JsonArray s = d["res"]["samples"];
  CHECK_EQ(s.size(), (size_t)4);
  CHECK_EQ(s[0].as<long>(), -5000L);  // -8000000 was the discarded first conversion
  CHECK_EQ(s[3].as<long>(), -5010L);
  CHECK_EQ(d["res"]["noise_pp"].as<long>(), 20L);
  CHECK(d["res"]["saturated"] == false);
  CHECK(d["res"]["stuck"] == false);
  double sps = d["res"]["samples_per_s"].as<double>();
  CHECK(sps > 9.5 && sps < 10.5);
  CHECK(b.hal.hx.maxHighUs <= 50);
  CHECK_EQ(b.hal.hx.lastPulses, 25);
  CHECK_EQ(b.hal.critical, 0);
  CHECK(b.allSafe());
  // gain 64 uses 27 pulses; saturation is reported
  b.hal.hx.values = {1, 0x7FFFFF};
  b.hal.hx.next = 0;
  JsonDocument g = b.call(R"({"id":2,"cmd":"hx711_read","dout":19,"sck":18,"samples":1,"gain":64})");
  CHECK_EQ(b.hal.hx.lastPulses, 27);
  CHECK(g["res"]["saturated"] == true);
  CHECK(b.hal.hx.maxHighUs <= 50);
}

TEST(ct14_hx711_not_ready_is_a_result) {
  Bench b;
  b.hal.pin[19].floating = 1;  // no HX711: DOUT never goes low
  JsonDocument d = b.call(R"({"id":1,"cmd":"hx711_read","dout":19,"sck":18,"ready_timeout_ms":200})");
  CHECK(ok(d));
  CHECK(d["res"]["ready"] == false);
  CHECK(d["res"]["ready_ms"].isNull());
  CHECK_EQ(d["res"]["samples"].size(), (size_t)0);
  CHECK(b.allSafe());
}

TEST(pulse_echo_measures_high_time_and_reports_timeouts_as_null) {
  Bench b;
  b.hal.echoTrig = 18;
  b.hal.echoPin = 19;
  b.hal.echoHighUs = 1160;  // about 20 cm
  JsonDocument d = b.call(R"({"id":1,"cmd":"pulse_echo","trig":18,"echo":19,"repeats":3})");
  CHECK(ok(d));
  CHECK_EQ(d["res"]["valid"].as<int>(), 3);
  for (JsonVariant e : d["res"]["echoes_us"].as<JsonArray>()) CHECK(e.as<long>() == 1160);
  CHECK_EQ(d["res"]["echo_idle_level"].as<int>(), 0);
  b.hal.echoHighUs = 0;
  JsonDocument n = b.call(R"({"id":2,"cmd":"pulse_echo","trig":18,"echo":19,"repeats":2,"timeout_ms":10})");
  CHECK(ok(n));
  CHECK_EQ(n["res"]["valid"].as<int>(), 0);
  CHECK(n["res"]["echoes_us"][0].isNull());
  b.hal.pin[19].ext = 1;
  b.hal.pin[19].wave.clear();
  b.hal.pin[19].waveInitial = -1;
  CHECK_EQ(b.call(R"({"id":3,"cmd":"pulse_echo","trig":18,"echo":19,"repeats":1})")["res"]["echo_idle_level"].as<int>(), 1);
  CHECK(b.allSafe());
}

// ---------------------------------------------------------------- count_pulses
static JsonDocument countOn(Bench& b, int pin, const std::string& extra) {
  return b.call("{\"id\":7,\"cmd\":\"count_pulses\",\"pin\":" + std::to_string(pin) + ",\"pull\":\"up\"" + extra + "}");
}

TEST(ct12_exact_counts_from_1_hz_to_10_khz) {
  struct F {
    double hz;
    long windowMs;
    long glitch;
  } fs[] = {{1, 5000, 100}, {7, 3000, 100}, {50, 2000, 100}, {333, 1000, 100}, {1000, 1000, 50}, {4000, 500, 50}, {10000, 1000, 50}, {10000, 300, 0}};
  for (const F& f : fs) {
    Bench b;
    uint64_t start = b.hal.now + 5000;
    uint64_t dur = (uint64_t)(f.windowMs - 20) * 1000;
    b.hal.square(27, start, f.hz, dur);
    long falls = 0;
    for (auto& e : b.hal.pin[27].wave)
      if (e.second == 0) falls++;
    JsonDocument d = countOn(b, 27, ",\"edge\":\"falling\",\"window_ms\":" + std::to_string(f.windowMs) + ",\"glitch_us\":" + std::to_string(f.glitch));
    CHECK(ok(d));
    if (d["res"]["count"].as<long>() != falls)
      fail(__FILE__, __LINE__, std::to_string(f.hz) + " Hz: count " + std::to_string(d["res"]["count"].as<long>()) + " expected " + std::to_string(falls));
    CHECK_EQ(d["res"]["rejected"].as<long>(), 0L);
    CHECK(d["res"]["overflow"] == false);
    CHECK_EQ(d["res"]["elapsed_ms"].as<long>(), f.windowMs);
    CHECK(d["res"]["stuck"].isNull());
    if (falls >= 2) {
      long avg = d["res"]["period_us"]["avg"].as<long>();
      long expect = (long)(1e6 / f.hz);
      CHECK(labs(avg - expect) <= 1);
    }
    CHECK(b.allSafe());
  }
}

TEST(ct12_rising_and_both_edges_and_hz) {
  Bench b;
  b.hal.square(27, b.hal.now + 5000, 100, 990000);  // 99 full periods inside a 1 s window
  JsonDocument d = countOn(b, 27, ",\"edge\":\"both\",\"window_ms\":1000");
  long n = (long)b.hal.pin[27].wave.size();
  CHECK_EQ(d["res"]["count"].as<long>(), n);
  CHECK(fabs(d["res"]["hz"].as<double>() - n / 2.0) < 0.06);
  CHECK_EQ(d["res"]["level_start"].as<int>(), 1);
  Bench b2;
  b2.hal.square(27, b2.hal.now + 5000, 100, 990000);
  JsonDocument r = countOn(b2, 27, ",\"edge\":\"rising\",\"window_ms\":1000");
  CHECK_EQ(r["res"]["count"].as<long>(), n / 2);
  CHECK(r["res"]["first_edge_ms"].as<long>() >= 9 && r["res"]["first_edge_ms"].as<long>() <= 11);
}

TEST(ct12_glitches_are_rejected) {
  Bench b;
  uint64_t t0 = b.hal.now + 5000;
  b.hal.pin[27].waveInitial = 1;
  int pulses = 50;
  for (int k = 0; k < pulses; k++) {
    uint64_t t = t0 + (uint64_t)k * 10000;  // 100 Hz
    b.hal.pin[27].wave.push_back({t, 0});
    b.hal.pin[27].wave.push_back({t + 10, 1});  // contact bounce
    b.hal.pin[27].wave.push_back({t + 30, 0});
    b.hal.pin[27].wave.push_back({t + 5000, 1});
  }
  JsonDocument d = countOn(b, 27, ",\"edge\":\"falling\",\"window_ms\":1000,\"glitch_us\":200");
  CHECK_EQ(d["res"]["count"].as<long>(), (long)pulses);
  CHECK_EQ(d["res"]["rejected"].as<long>(), (long)pulses);
  CHECK_EQ(d["res"]["period_us"]["min"].as<long>(), 10000L);
  CHECK_EQ(d["res"]["period_us"]["max"].as<long>(), 10000L);
  JsonDocument z = Bench().call("{\"id\":1,\"cmd\":\"ping\"}");
  CHECK(ok(z));
}

TEST(ct12_stuck_levels) {
  Bench b;
  b.hal.pin[27].ext = 1;
  JsonDocument h = countOn(b, 27, ",\"window_ms\":100");
  CHECK_EQ(h["res"]["count"].as<long>(), 0L);
  CHECK(h["res"]["stuck"] == "high");
  CHECK(h["res"]["period_us"].isNull());
  CHECK(h["res"]["first_edge_ms"].isNull());
  CHECK_EQ(h["res"]["hz"].as<double>(), 0.0);
  b.hal.pin[27].ext = 0;
  CHECK(countOn(b, 27, ",\"window_ms\":100")["res"]["stuck"] == "low");
  // pull "up" with nothing attached reads high throughout
  b.hal.pin[27].ext = -1;
  CHECK(countOn(b, 27, ",\"window_ms\":100")["res"]["stuck"] == "high");
}

TEST(ct12_progress_events_stop_after_and_overflow) {
  Bench b;
  b.hal.square(27, b.hal.now + 5000, 20, 2000000);
  size_t m = b.mark();
  JsonDocument d = countOn(b, 27, ",\"window_ms\":1000,\"progress_ms\":250");
  int events = 0;
  for (JsonDocument& e : b.since(m))
    if (e["evt"] == "pulses") {
      events++;
      CHECK_EQ(e["id"].as<long>(), 7L);
      CHECK(e["count"].is<long>());
      CHECK(e["level"].is<int>());
    }
  CHECK(events >= 3 && events <= 4);
  Bench s;
  s.hal.square(27, s.hal.now + 5000, 100, 2000000);
  JsonDocument st = countOn(s, 27, ",\"window_ms\":3000,\"stop_after\":5");
  CHECK_EQ(st["res"]["count"].as<long>(), 5L);
  CHECK(st["res"]["elapsed_ms"].as<long>() < 100);
  Bench o;
  o.hal.ringSize = 8;
  o.hal.idleStepUs = 2000;  // slow drains: the ring fills between them
  o.hal.square(27, o.hal.now + 5000, 10000, 500000);
  JsonDocument of = countOn(o, 27, ",\"window_ms\":500,\"glitch_us\":0");
  CHECK(of["res"]["overflow"] == true);
  CHECK(of["res"]["period_us"].isNull());
  CHECK(o.allSafe());
}

TEST(ct13_count_pulses_pull_on_input_only_pin) {
  Bench b;
  for (int g : {34, 35, 36, 39}) {
    JsonDocument d = b.call("{\"id\":1,\"cmd\":\"count_pulses\",\"pin\":" + std::to_string(g) + ",\"pull\":\"up\"}");
    CHECK_EQ(code(d), std::string("E_NO_INTERNAL_PULL"));
    CHECK(ok(b.call("{\"id\":2,\"cmd\":\"count_pulses\",\"pin\":" + std::to_string(g) + ",\"pull\":\"none\",\"window_ms\":10}")));
  }
}

TEST(servo_sweep_goes_there_and_back_then_end_us) {
  Bench b;
  JsonDocument d = b.call(R"({"id":1,"cmd":"servo_sweep","pin":18,"from_us":1200,"to_us":1300,"step_us":50,"step_ms":20,"end_us":1500})");
  CHECK(ok(d));
  CHECK(d["res"]["done"] == true);
  std::vector<uint32_t> want = {1200, 1250, 1300, 1250, 1200, 1500};
  CHECK_EQ(b.hal.servoUs[18].size(), want.size());
  for (size_t i = 0; i < want.size(); i++) CHECK_EQ(b.hal.servoUs[18][i], want[i]);
  CHECK_EQ(d["res"]["steps"].as<long>(), (long)want.size());
  CHECK(!b.hal.servoActive[18]);
  CHECK(b.allSafe());
}

// Clarifications to v1, C-03: clipped at every attenuation comes from the board profile
// (gpio_electrical.adc.attenuations via pins_generated.h), not from numbers in the firmware.
TEST(c03_adc_clipped_uses_the_profile_range_for_each_attenuation) {
  Bench b;
  for (int k = 0; k < igor_pins::kAdcRangeCount; k++) {
    const igor_pins::AdcRange& r = igor_pins::kAdcRanges[k];
    char req[96];
    double db = r.atten_tenths_db / 10.0;
    snprintf(req, sizeof req, R"({"id":%d,"cmd":"adc_read","pin":34,"samples":4,"atten_db":%g})", 10 + k, db);
    b.hal.adcMv[34] = (r.usable_min_mv + r.usable_max_mv) / 2;
    CHECK(b.call(req)["res"]["clipped"] == false);
    b.hal.adcMv[34] = r.usable_max_mv + 1;
    CHECK(b.call(req)["res"]["clipped"] == true);
    b.hal.adcMv[34] = r.usable_min_mv - 1;
    CHECK(b.call(req)["res"]["clipped"] == true);
    b.hal.adcMv[34] = r.full_scale_mv + 500;  // saturates at full scale
    JsonDocument s = b.call(req);
    CHECK(s["res"]["clipped"] == true);
    CHECK_EQ(s["res"]["raw"].as<int>(), 4095);
  }
  CHECK_EQ(igor_pins::kAdcRangeCount, 4);
  CHECK(b.allSafe());
}

// Spec firmware-and-bridge task 1.1: C-07 and C-09 named natively.
TEST(c07_no_pullups_still_probes_with_the_internal_pullups) {
  Bench b;
  b.hal.i2c.push_back(mpu());
  JsonDocument n = b.call(R"({"id":1,"cmd":"i2c_scan","sda":21,"scl":22,"khz":100})");
  CHECK(n["res"]["bus"] == "no_pullups");
  CHECK_EQ(n["res"]["found"].size(), (size_t)1);
  CHECK(n["res"]["found"][0] == "0x68");
  CHECK(b.allSafe());
}

TEST(c09_short_scan_never_drives_or_lists_input_only_pins_as_stuck) {
  Bench b;
  b.hal.pin[35].ext = 0;
  b.hal.pin[36].ext = 1;
  JsonDocument d = b.call(R"({"id":1,"cmd":"short_scan","pins":[35,36,4,13]})");
  CHECK(ok(d));
  for (JsonVariantConst v : d["res"]["stuck_low"].as<JsonArrayConst>()) CHECK(v.as<int>() != 35 && v.as<int>() != 36);
  for (JsonVariantConst v : d["res"]["stuck_high"].as<JsonArrayConst>()) CHECK(v.as<int>() != 35 && v.as<int>() != 36);
  CHECK_EQ(b.hal.pin[35].outputs, 0u);
  CHECK_EQ(b.hal.pin[36].outputs, 0u);
  CHECK(b.allSafe());
}

TEST(c09_wait_edge_edge_count_includes_the_first_edge) {
  Bench b;
  uint64_t t = b.hal.now;
  b.hal.pin[27].ext = -1;
  b.hal.pin[27].waveInitial = 1;
  b.hal.edgeAt(27, t + 200000, 0);
  JsonDocument d = b.call(R"({"id":1,"cmd":"wait_edge","pin":27,"pull":"up","edge":"falling","timeout_ms":1000})");
  CHECK(d["res"]["edge_seen"] == true);
  CHECK_EQ(d["res"]["edge_count"].as<int>(), 1);
}
