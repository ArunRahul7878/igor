// config_set / config_get / config_clear / cal_set / storage: CT-09 (config), CT-15, CT-16, CT-20.
#include <random>

#include "../harness.h"

using namespace igt;

// The example config from contract section 10.
const char* kPlantAlarm = R"({
  "plan_hash":"sha256:9f2c","title":"Plant alarm","rev":"A","sample_ms":2000,
  "devices":[
    {"ref":"U1","driver":"adc","pins":{"signal":34},"opts":{"atten_db":11},"readings":["moisture_mv","moisture_pct"]},
    {"ref":"BZ1","driver":"digital-out","pins":{"signal":25},"opts":{"active":"low"}},
    {"ref":"LED1","driver":"digital-out","pins":{"signal":26},"opts":{"active":"high"}},
    {"ref":"SW1","driver":"digital-in","pins":{"signal":27},"opts":{"pull":"up","active":"low","debounce_ms":20},"readings":["pressed"]}
  ],
  "rules":[
    {"when":{"reading":"U1.moisture_pct","op":"lt","value":30,"for_ms":10000},
     "then":[{"target":"LED1","action":"on"},{"target":"BZ1","action":"beep","params":{"on_ms":200,"off_ms":1800,"count":0}}],
     "otherwise":[{"target":"LED1","action":"off"},{"target":"BZ1","action":"off"}]}
  ],
  "display":[]
})";

static std::string setReq(const std::string& cfg, long id = 1, const char* extra = "") {
  return "{\"id\":" + std::to_string(id) + ",\"cmd\":\"config_set\",\"config\":" + cfg + extra + "}";
}

static std::string minify(const std::string& json) { return igt::compact(json); }

TEST(config_set_contract_example_stores_and_echoes_pins) {
  Bench b;
  JsonDocument d = b.call(setReq(minify(kPlantAlarm)));
  if (!ok(d)) fail(__FILE__, __LINE__, b.hal.out.back().text);
  CHECK(d["res"]["stored"] == true);
  CHECK(d["res"]["plan_hash"] == "sha256:9f2c");
  CHECK(d["res"]["bytes"].as<long>() > 100);
  JsonArray e = d["res"]["pins_echo"];
  CHECK_EQ(e.size(), (size_t)4);
  CHECK(e[0]["ref"] == "U1" && e[0]["role"] == "signal" && e[0]["gpio"] == 34);
  CHECK(e[3]["ref"] == "SW1" && e[3]["gpio"] == 27);
  JsonDocument g = b.call(R"({"id":2,"cmd":"config_get"})");
  CHECK(g["res"]["config"]["plan_hash"] == "sha256:9f2c");
  CHECK(g["res"]["config"]["title"] == "Plant alarm");
  CHECK(g["res"]["autostart"] == true);
  CHECK_EQ(g["res"]["pins_echo"].size(), (size_t)4);
  JsonDocument h = b.call(R"({"id":3,"cmd":"hello"})");
  CHECK(h["res"]["config"]["rev"] == "A");
  CHECK(b.allSafe());  // storing a config drives nothing
}

TEST(ct09_config_set_refuses_strapping_pins_always) {
  for (int g : {2, 5, 12, 15}) {
    Bench b;
    std::string cfg = R"({"plan_hash":"h","devices":[{"ref":"LED1","driver":"digital-out","pins":{"signal":)" + std::to_string(g) + "}}]}";
    JsonDocument d = b.call(setReq(cfg, 1, ",\"allow_strapping\":true"));
    CHECK_EQ(code(d), std::string("E_CONFIG_INVALID"));
    CHECK(d["err"]["detail"]["path"] == "devices[0].pins.signal");
    CHECK(d["err"]["detail"]["reason"] == "E_PIN_STRAPPING");
    CHECK(b.call(R"({"id":2,"cmd":"config_get"})")["res"]["config"].isNull());
  }
}

TEST(ct15_any_invalid_field_stores_nothing_and_keeps_the_old_config) {
  struct M {
    const char* from;
    const char* to;
    const char* path;
  } muts[] = {
      {"\"plan_hash\":\"sha256:9f2c\",", "", "plan_hash"},
      {"\"sha256:9f2c\"", "42", "plan_hash"},
      {"\"sample_ms\":2000", "\"sample_ms\":10", "sample_ms"},
      {"\"signal\":34", "\"signal\":1", "devices[0].pins.signal"},
      {"\"signal\":34", "\"signal\":23", "devices[0].pins.signal"},  // no ADC on GPIO23
      {"\"signal\":25", "\"signal\":35", "devices[1].pins.signal"},  // output on input-only
      {"\"signal\":25", "\"signal\":26", "devices[2].pins.signal"},  // GPIO26 used twice
      {"\"signal\":25", "\"sig\":25", "devices[1].pins.sig"},
      {"\"signal\":27", "\"signal\":12", "devices[3].pins.signal"},
      {"\"driver\":\"adc\"", "\"driver\":\"analog\"", "devices[0].driver"},
      {"\"ref\":\"BZ1\"", "\"ref\":\"U1\"", "devices[1].ref"},
      {"\"ref\":\"BZ1\"", "\"ref\":\"bz1\"", "devices[1].ref"},
      {"\"active\":\"low\"}", "\"active\":\"sometimes\"}", "devices[1].opts.active"},
      {"\"atten_db\":11", "\"atten_db\":7", "devices[0].opts.atten_db"},
      {"\"debounce_ms\":20", "\"debounce_ms\":-1", "devices[3].opts.debounce_ms"},
      {"\"U1.moisture_pct\"", "\"U1.wetness\"", "rules[0].when.reading"},
      {"\"U1.moisture_pct\"", "\"U9.moisture_pct\"", "rules[0].when.reading"},
      {"\"op\":\"lt\"", "\"op\":\"less\"", "rules[0].when.op"},
      {"\"value\":30", "\"value\":\"30\"", "rules[0].when.value"},
      {"{\"target\":\"LED1\",\"action\":\"on\"}", "{\"target\":\"LED9\",\"action\":\"on\"}", "rules[0].then[0].target"},
      {"{\"target\":\"LED1\",\"action\":\"on\"}", "{\"target\":\"LED1\",\"action\":\"explode\"}", "rules[0].then[0].action"},
      {"\"on_ms\":200,", "", "rules[0].then[1].params.on_ms"},
      {"\"display\":[]", "\"display\":[{\"target\":\"LED1\",\"lines\":[\"x\"]}]", "display[0].target"},
      {"\"readings\":[\"pressed\"]", "\"readings\":[\"pressed\",\"pressed\"]", "devices[3].readings[1]"},
      {"\"pull\":\"up\",\"active\":\"low\"", "\"pull\":\"up\",\"active\":\"low\"", ""},  // control: unchanged is valid
  };
  std::string base = minify(kPlantAlarm);
  std::string other = R"({"plan_hash":"old","devices":[{"ref":"LED1","driver":"digital-out","pins":{"signal":23}}]})";
  for (const M& m : muts) {
    Bench b;
    CHECK(ok(b.call(setReq(other))));
    std::vector<uint8_t> slot0 = b.hal.slot[0], slot1 = b.hal.slot[1];
    std::string cfg = base;
    size_t at = cfg.find(m.from);
    if (at == std::string::npos) fail(__FILE__, __LINE__, std::string("mutation not applicable: ") + m.from);
    cfg.replace(at, strlen(m.from), m.to);
    JsonDocument d = b.call(setReq(cfg, 2));
    if (strlen(m.path) == 0) {
      CHECK(ok(d));
      continue;
    }
    if (code(d) != "E_CONFIG_INVALID" || !(d["err"]["detail"]["path"] == m.path))
      fail(__FILE__, __LINE__, std::string("mutation ") + m.to + " -> " + b.hal.out.back().text);
    CHECK(d["err"]["detail"]["reason"].is<const char*>());
    CHECK(b.hal.slot[0] == slot0);
    CHECK(b.hal.slot[1] == slot1);
    CHECK(b.call(R"({"id":3,"cmd":"config_get"})")["res"]["config"]["plan_hash"] == "old");
    b.reboot();
    CHECK(b.call(R"({"id":4,"cmd":"config_get"})")["res"]["config"]["plan_hash"] == "old");
  }
}

// CT-16: pins_echo equals the pins sent, for random valid configs (seeded, reproducible).
TEST(ct16_pins_echo_equals_the_config_for_random_valid_configs) {
  std::mt19937 rng(20261129);
  const int outPins[] = {4, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33};
  const int inOnly[] = {34, 35, 36, 39};
  const int adcPins[] = {4, 13, 14, 25, 26, 27, 32, 33, 34, 35, 36, 39};
  for (int iter = 0; iter < 500; iter++) {
    std::vector<int> used;
    auto take = [&](const int* pool, int n) -> int {
      for (int tries = 0; tries < 50; tries++) {
        int g = pool[rng() % (unsigned)n];
        if (std::find(used.begin(), used.end(), g) == used.end()) {
          used.push_back(g);
          return g;
        }
      }
      return -1;
    };
    struct Want {
      std::string ref, role;
      int gpio;
    };
    std::vector<Want> want;
    std::string devs;
    int ndev = 1 + (int)(rng() % 8);
    bool haveI2c = false;
    for (int k = 0; k < ndev; k++) {
      std::string ref = "D" + std::to_string(k + 1);
      int kind = (int)(rng() % 7);
      std::string dv;
      std::vector<std::pair<std::string, int>> pins;
      if (kind == 0) {
        int g = take(adcPins, 12);
        if (g < 0) continue;
        pins = {{"signal", g}};
        dv = "\"driver\":\"adc\"";
      } else if (kind == 1) {
        int g = take(outPins, 15);
        if (g < 0) continue;
        pins = {{"signal", g}};
        dv = "\"driver\":\"digital-out\"";
      } else if (kind == 2) {
        bool io = rng() % 2;
        int g = io ? take(inOnly, 4) : take(outPins, 15);
        if (g < 0) continue;
        pins = {{"signal", g}};
        dv = std::string("\"driver\":\"digital-in\",\"opts\":{\"pull\":\"") + (io ? "none" : "up") + "\"}";
      } else if (kind == 3) {
        int t = take(outPins, 15), e = take(adcPins, 12);
        if (t < 0 || e < 0) continue;
        pins = rng() % 2 ? std::vector<std::pair<std::string, int>>{{"trig", t}, {"echo", e}} : std::vector<std::pair<std::string, int>>{{"echo", e}, {"trig", t}};
        dv = "\"driver\":\"pulse-echo\"";
      } else if (kind == 4) {
        int dd = take(inOnly, 4), s = take(outPins, 15);
        if (dd < 0 || s < 0) continue;
        pins = {{"dout", dd}, {"sck", s}};
        dv = "\"driver\":\"hx711\"";
      } else if (kind == 5 && !haveI2c) {
        int a = take(outPins, 15), c = take(outPins, 15);
        if (a < 0 || c < 0) continue;
        pins = {{"sda", a}, {"scl", c}};
        dv = "\"driver\":\"bme280\",\"opts\":{\"address\":\"0x76\"}";
        haveI2c = true;
      } else {
        int g = take(outPins, 15);
        if (g < 0) continue;
        pins = {{"signal", g}};
        dv = "\"driver\":\"pwm-servo\",\"opts\":{\"min_us\":1000,\"max_us\":2000}";
      }
      std::string pj;
      for (auto& p : pins) {
        pj += (pj.empty() ? "" : ",") + std::string("\"") + p.first + "\":" + std::to_string(p.second);
        want.push_back({ref, p.first, p.second});
      }
      if (!devs.empty()) devs += ",";
      devs += "{\"ref\":\"" + ref + "\"," + dv + ",\"pins\":{" + pj + "}}";
    }
    if (want.empty()) continue;
    Bench b;
    std::string cfg = "{\"plan_hash\":\"sha256:" + std::to_string(iter) + "\",\"devices\":[" + devs + "]}";
    JsonDocument d = b.call(setReq(cfg));
    if (!ok(d)) fail(__FILE__, __LINE__, cfg + " -> " + b.hal.out.back().text);
    JsonArray e = d["res"]["pins_echo"];
    CHECK_EQ(e.size(), want.size());
    for (size_t i = 0; i < want.size(); i++) {
      CHECK(e[i]["ref"] == want[i].ref);
      CHECK(e[i]["role"] == want[i].role);
      CHECK_EQ(e[i]["gpio"].as<int>(), want[i].gpio);
    }
    b.reboot();
    JsonDocument g = b.call(R"({"id":2,"cmd":"config_get"})");
    JsonArray e2 = g["res"]["pins_echo"];
    CHECK_EQ(e2.size(), want.size());
    for (size_t i = 0; i < want.size(); i++) CHECK_EQ(e2[i]["gpio"].as<int>(), want[i].gpio);
  }
}

TEST(ct20_power_loss_during_config_set_never_loads_a_half_config) {
  std::string a = R"({"plan_hash":"A","devices":[{"ref":"LED1","driver":"digital-out","pins":{"signal":23}}]})";
  std::string bcfg = minify(kPlantAlarm);
  // Find the record size of B, then cut the write at many points.
  size_t full;
  {
    Bench p;
    p.call(setReq(a, 1, ",\"autostart\":false"));
    p.call(setReq(bcfg, 2, ",\"autostart\":false"));
    full = p.hal.slot[1].size();
  }
  for (long cut : {0L, 1L, 4L, 15L, 16L, 17L, 100L, (long)full / 2, (long)full - 2, (long)full - 1}) {
    Bench b;
    CHECK(ok(b.call(setReq(a, 1, ",\"autostart\":false"))));
    b.hal.tornWriteBytes = cut;
    JsonDocument d = b.call(setReq(bcfg, 2, ",\"autostart\":false"));
    CHECK_EQ(code(d), std::string("E_STORAGE"));
    CHECK(b.call(R"({"id":3,"cmd":"config_get"})")["res"]["config"]["plan_hash"] == "A");
    b.reboot();
    JsonDocument g = b.call(R"({"id":4,"cmd":"config_get"})");
    if (!(g["res"]["config"]["plan_hash"] == "A")) fail(__FILE__, __LINE__, "cut at " + std::to_string(cut) + ": " + b.hal.out.back().text);
    // and the next attempt succeeds and survives a reboot
    CHECK(ok(b.call(setReq(bcfg, 5, ",\"autostart\":false"))));
    b.reboot();
    CHECK(b.call(R"({"id":6,"cmd":"config_get"})")["res"]["config"]["plan_hash"] == "sha256:9f2c");
  }
  // a flipped bit in the newest slot falls back to the older one
  Bench c;
  c.call(setReq(a, 1, ",\"autostart\":false"));
  c.call(setReq(bcfg, 2, ",\"autostart\":false"));
  c.hal.slot[1][40] ^= 0x01;
  c.reboot();
  CHECK(c.call(R"({"id":3,"cmd":"config_get"})")["res"]["config"]["plan_hash"] == "A");
}

TEST(autostart_boots_into_run_mode_and_clear_returns_to_test) {
  Bench b;
  CHECK(ok(b.call(setReq(minify(kPlantAlarm)))));
  b.reboot("external");
  JsonDocument boot = b.line(b.mark() - 1);
  for (size_t i = 0; i < b.hal.out.size(); i++) {
    JsonDocument d = b.line(i);
    if (d["evt"] == "boot") boot = d;
  }
  CHECK(boot["mode"] == "run");
  CHECK(boot["reset_reason"] == "external");
  CHECK(code(b.call(R"({"id":1,"cmd":"config_set","config":{}})")) == "E_WRONG_MODE");
  CHECK(code(b.call(R"({"id":2,"cmd":"config_clear"})")) == "E_WRONG_MODE");
  CHECK(ok(b.call(R"({"id":3,"cmd":"mode_set","mode":"test"})")));
  CHECK(b.allSafe());
  JsonDocument c = b.call(R"({"id":4,"cmd":"config_clear"})");
  CHECK(c["res"]["cleared"] == true);
  CHECK(b.call(R"({"id":5,"cmd":"config_get"})")["res"]["config"].isNull());
  CHECK(code(b.call(R"({"id":6,"cmd":"mode_set","mode":"run"})")) == "E_NO_CONFIG");
  b.reboot();
  CHECK(b.call(R"({"id":7,"cmd":"hello"})")["res"]["config"].isNull());
  CHECK(b.call(R"({"id":8,"cmd":"hello"})")["res"]["mode"] == "test");
}

TEST(autostart_false_boots_into_test_mode) {
  Bench b;
  CHECK(ok(b.call(setReq(minify(kPlantAlarm), 1, ",\"autostart\":false"))));
  b.reboot();
  CHECK(b.call(R"({"id":2,"cmd":"hello"})")["res"]["mode"] == "test");
  CHECK(b.call(R"({"id":3,"cmd":"config_get"})")["res"]["autostart"] == false);
}

TEST(cal_set_and_read_now_in_test_mode) {
  Bench b;
  CHECK(ok(b.call(setReq(minify(kPlantAlarm)))));
  b.hal.adcMv[34] = 1800;
  b.hal.pin[27].ext = 0;  // button held
  JsonDocument r = b.call(R"({"id":2,"cmd":"read_now"})");
  CHECK(ok(r));
  CHECK_EQ(r["res"]["values"]["U1.moisture_mv"].as<int>(), 1800);
  CHECK(r["res"]["values"]["U1.moisture_pct"].isNull());  // not calibrated yet
  CHECK_EQ(r["res"]["values"]["SW1.pressed"].as<int>(), 1);
  CHECK(b.allSafe());
  // dry 2600 mV = 0 %, wet 1200 mV = 100 %
  JsonDocument c = b.call(R"({"id":3,"cmd":"cal_set","ref":"U1","kind":"two-point","raw_lo":2600,"raw_hi":1200,"out_lo":0,"out_hi":100})");
  CHECK(c["res"]["stored"] == true);
  JsonDocument r2 = b.call(R"({"id":4,"cmd":"read_now","refs":["U1"]})");
  CHECK(fabs(r2["res"]["values"]["U1.moisture_pct"].as<double>() - 57.1) < 0.05);
  CHECK(r2["res"]["values"]["SW1.pressed"].isNull() && !r2["res"]["values"].as<JsonObject>()["SW1.pressed"].is<int>());
  b.reboot();  // calibration is non-volatile
  b.call(R"({"id":5,"cmd":"mode_set","mode":"test"})");
  JsonDocument r3 = b.call(R"({"id":6,"cmd":"read_now","refs":["U1"]})");
  CHECK(fabs(r3["res"]["values"]["U1.moisture_pct"].as<double>() - 57.1) < 0.05);
  CHECK(code(b.call(R"({"id":7,"cmd":"cal_set","ref":"LED1","kind":"two-point","raw_lo":0,"raw_hi":1,"out_lo":0,"out_hi":1})")) == "E_BAD_PARAM");
  CHECK(code(b.call(R"({"id":8,"cmd":"cal_set","ref":"U1","kind":"tare-and-scale","offset":0,"scale":1})")) == "E_BAD_PARAM");
  CHECK(code(b.call(R"({"id":9,"cmd":"cal_set","ref":"U1","kind":"two-point","raw_lo":5,"raw_hi":5,"out_lo":0,"out_hi":1})")) == "E_BAD_PARAM");
  CHECK(code(b.call(R"({"id":10,"cmd":"read_now","refs":["Q7"]})")) == "E_BAD_PARAM");
}

TEST(read_now_and_cal_set_without_config) {
  Bench b;
  CHECK(code(b.call(R"({"id":1,"cmd":"read_now"})")) == "E_NO_CONFIG");
  CHECK(code(b.call(R"({"id":2,"cmd":"cal_set","ref":"U1","kind":"two-point"})")) == "E_NO_CONFIG");
}

TEST(config_numbers_are_stored_exactly_as_sent) {
  std::string raw;
  const char* req = R"({"id":1,"cmd":"config_set","config":{"a":[1,{"b":"}"}],"s":0.00006103515625},"autostart":false})";
  CHECK(igor::rawMember(req, strlen(req), "config", &raw));
  CHECK_EQ(raw, std::string(R"({"a":[1,{"b":"}"}],"s":0.00006103515625})"));
  CHECK(igor::rawMember(req, strlen(req), "autostart", &raw));
  CHECK_EQ(raw, std::string("false"));
  CHECK(!igor::rawMember(req, strlen(req), "b", &raw));  // only top-level members
  Bench b;
  std::string cfg = R"({"plan_hash":"p","devices":[{"ref":"U1","driver":"i2c-generic","pins":{"sda":21,"scl":22},"opts":{"address":"0x68","reads":[{"reading":"x","reg":"0x3B","scale":0.00006103515625}]},"readings":["x"]}]})";
  CHECK(ok(b.call("{\"id\":1,\"cmd\":\"config_set\",\"autostart\":false,\"config\": " + cfg + " }")));
  CHECK(b.core->store().json() == cfg);
  b.call(R"({"id":2,"cmd":"cal_set","ref":"U1","kind":"two-point","raw_lo":0,"raw_hi":1,"out_lo":0,"out_hi":1})");
  b.reboot();
  CHECK(b.core->store().json() == cfg);
  CHECK(b.core->store().config().devices[0].reads[0].scale == 0.00006103515625);
}
