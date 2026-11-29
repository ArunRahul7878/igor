// Records what the firmware core answers to a scripted session, for the bridge's codec to check
// (tests/contract/firmware-transcript.test.ts). Written only when IGOR_TRANSCRIPT_OUT names a file;
// scripts/firmware-test.sh sets it to firmware/test/transcript.generated.json.
#include <stdio.h>
#include <stdlib.h>

#include "../harness.h"

using namespace igt;

extern const char* kPlantAlarm;

namespace {

struct Entry {
  std::string request;
  std::vector<std::string> lines;
};

std::string minify(const std::string& json) { return igt::compact(json); }

void world(Bench& b) {
  b.hal.pin[21].ext = 1;
  b.hal.pin[22].ext = 1;
  igor::FakeI2cDev oled;
  oled.addr = 0x3C;
  b.hal.i2c.push_back(oled);
  igor::FakeI2cDev bme;
  bme.addr = 0x76;
  bme.mem[0xD0] = 0x60;
  b.hal.i2c.push_back(bme);
  igor::FakeI2cDev mpu;
  mpu.addr = 0x68;
  mpu.mem[0x75] = 0x68;
  mpu.mem[0x3B] = 0x40;
  b.hal.i2c.push_back(mpu);
  b.hal.hx.present = true;
  b.hal.hx.dout = 19;
  b.hal.hx.sck = 18;
  b.hal.hx.values = {-5000, -5003, -4998};
  b.hal.echoTrig = 16;
  b.hal.echoPin = 17;
  b.hal.echoHighUs = 1160;
  b.hal.adcMv[34] = 1800;
  b.hal.pin[13].net = 1;
  b.hal.pin[14].net = 1;
  b.hal.square(27, b.hal.now + 5000, 50, 60000000);
}

}  // namespace

TEST(transcript_for_the_bridge_codec) {
  std::vector<Entry> log;
  Bench b;
  world(b);
  log.push_back({"", {b.hal.out[0].text}});  // boot
  auto rec = [&](const std::string& req, uint64_t afterUs = 0) {
    size_t m = b.mark();
    b.call(req);
    if (afterUs) b.run(afterUs);
    Entry e{req, {}};
    for (size_t i = m; i < b.hal.out.size(); i++) e.lines.push_back(b.hal.out[i].text);
    log.push_back(e);
  };
  rec(R"({"id":1,"cmd":"hello"})");
  rec(R"({"id":2,"cmd":"ping"})");
  rec(R"({"id":3,"cmd":"cancel"})");
  rec(R"({"id":4,"cmd":"gpio_read","pin":21,"pull":"up"})");
  rec(R"({"id":5,"cmd":"gpio_write","pin":23,"level":1,"hold_ms":100})");
  rec(R"({"id":6,"cmd":"release_all"})");
  rec(R"({"id":7,"cmd":"gpio_pulse","pin":23,"count":2,"on_ms":10,"off_ms":10})");
  rec(R"({"id":8,"cmd":"line_probe","pin":25})");
  rec(R"({"id":9,"cmd":"short_scan","pins":[13,14,16,25]})");
  rec(R"({"id":10,"cmd":"adc_read","pin":34,"samples":8})");
  rec(R"({"id":63,"cmd":"adc_read","pin":34,"samples":4,"atten_db":0})");  // C-03: above 950 mV at 0 dB
  rec(R"({"id":11,"cmd":"wait_edge","pin":27,"pull":"up","edge":"falling","timeout_ms":500})");
  rec(R"({"id":12,"cmd":"wait_edge","pin":26,"pull":"up","edge":"falling","timeout_ms":100})");
  rec(R"({"id":13,"cmd":"i2c_scan","sda":21,"scl":22})");
  rec(R"({"id":14,"cmd":"i2c_scan","sda":16,"scl":17})");
  rec(R"({"id":15,"cmd":"i2c_id","sda":21,"scl":22,"addresses":["0x77","0x76"],"reg":"0xd0"})");
  rec(R"({"id":16,"cmd":"i2c_id","sda":21,"scl":22,"addresses":["0x29"],"reg":"0x00"})");
  rec(R"({"id":17,"cmd":"i2c_read","sda":21,"scl":22,"address":"0x68","reg":"0x3b","len":2})");
  rec(R"({"id":18,"cmd":"i2c_read","sda":21,"scl":22,"address":"0x10","reg":"0x00","len":1})");
  rec(R"({"id":19,"cmd":"oled_pattern","sda":21,"scl":22,"addresses":["0x3c","0x3d"]})");
  rec(R"({"id":20,"cmd":"hx711_read","dout":19,"sck":18,"samples":3})");
  rec(R"({"id":21,"cmd":"hx711_read","dout":32,"sck":33,"ready_timeout_ms":100})");
  rec(R"({"id":22,"cmd":"pulse_echo","trig":16,"echo":17,"repeats":2})");
  rec(R"({"id":23,"cmd":"pulse_echo","trig":18,"echo":4,"repeats":1,"timeout_ms":10})");
  rec(R"({"id":24,"cmd":"count_pulses","pin":27,"pull":"up","window_ms":500,"progress_ms":200})");
  rec(R"({"id":25,"cmd":"count_pulses","pin":26,"pull":"up","window_ms":50})");
  rec(R"({"id":26,"cmd":"servo_write","pin":18,"us":1500,"hold_ms":100})", 150000);
  rec(R"({"id":27,"cmd":"servo_sweep","pin":18,"from_us":1400,"to_us":1500,"step_us":50})");
  rec(R"({"id":28,"cmd":"config_get"})");
  rec("{\"id\":29,\"cmd\":\"config_set\",\"autostart\":false,\"config\":" + minify(kPlantAlarm) + "}");
  rec(R"({"id":30,"cmd":"config_get"})");
  rec(R"({"id":31,"cmd":"cal_set","ref":"U1","kind":"two-point","raw_lo":2600,"raw_hi":1200,"out_lo":0,"out_hi":100})");
  rec(R"({"id":32,"cmd":"read_now"})");
  rec(R"({"id":33,"cmd":"mode_set","mode":"run"})", 2500000);
  rec(R"({"id":34,"cmd":"read_now","refs":["U1"]})");
  rec(R"({"id":35,"cmd":"gpio_read","pin":4})");
  rec(R"({"id":64,"cmd":"release_all"})");  // C-04: leaves run mode
  rec(R"({"id":65,"cmd":"mode_set","mode":"run"})", 100000);
  rec(R"({"id":36,"cmd":"mode_set","mode":"test"})");
  rec(R"({"id":37,"cmd":"config_clear"})");
  rec(R"({"id":38,"cmd":"mode_set","mode":"run"})");
  rec("{\"id\":39,\"cmd\":\"config_set\",\"config\":" + minify(R"({"plan_hash":"h","devices":[{"ref":"LED1","driver":"digital-out","pins":{"signal":12}}]})") + "}");
  // errors
  rec(R"({"id":40,"cmd":"gpio_write","pin":1,"level":1})");
  rec(R"({"id":41,"cmd":"gpio_write","pin":34,"level":1})");
  rec(R"({"id":42,"cmd":"gpio_read","pin":36,"pull":"up"})");
  rec(R"({"id":43,"cmd":"gpio_write","pin":2,"level":1})");
  rec(R"({"id":44,"cmd":"gpio_write","pin":23,"level":5})");
  rec(R"({"id":45,"cmd":"bogus"})");
  rec(R"({"id":"x","cmd":"ping"})");
  rec("{oops");
  rec(R"({"id":46,"cmd":"read_now"})");
  // busy, ping, cancel during a long command
  b.hal.sendAt(b.hal.now + 50000, "{\"id\":48,\"cmd\":\"gpio_read\",\"pin\":21}\n");
  b.hal.sendAt(b.hal.now + 60000, "{\"id\":49,\"cmd\":\"ping\"}\n");
  b.hal.sendAt(b.hal.now + 70000, "{\"id\":50,\"cmd\":\"cancel\"}\n");
  rec(R"({"id":47,"cmd":"count_pulses","pin":27,"pull":"up","window_ms":2000})", 10000);
  // host silence with a hold
  rec(R"({"id":51,"cmd":"oled_pattern","sda":21,"scl":22,"addresses":["0x3c"],"hold_ms":60000})", 10500000);

  // run mode with a silent device: fault and rule events
  Bench r;
  world(r);
  std::string imu = R"({"plan_hash":"imu","sample_ms":100,"devices":[
    {"ref":"U1","driver":"i2c-generic","pins":{"sda":21,"scl":22},"opts":{"address":"0x68",
     "init":[{"reg":"0x6B","value":"0x00"}],"init_delay_ms":10,"id":{"reg":"0x75","expect":["0x68"]},
     "reads":[{"reading":"accel_x_g","reg":"0x3B","len":2,"signed":true,"scale":0.00006103515625}]},"readings":["accel_x_g"]},
    {"ref":"LED1","driver":"digital-out","pins":{"signal":26}}],
    "rules":[{"when":{"reading":"U1.accel_x_g","op":"gt","value":0.5},"then":[{"target":"LED1","action":"on"}],"otherwise":[{"target":"LED1","action":"off"}]}]})";
  auto rrec = [&](const std::string& req, uint64_t afterUs) {
    size_t m = r.mark();
    r.call(req);
    r.run(afterUs);
    Entry e{req, {}};
    for (size_t i = m; i < r.hal.out.size(); i++) e.lines.push_back(r.hal.out[i].text);
    log.push_back(e);
  };
  rrec("{\"id\":60,\"cmd\":\"config_set\",\"autostart\":false,\"config\":" + minify(imu) + "}", 0);
  rrec(R"({"id":61,"cmd":"mode_set","mode":"run"})", 300000);
  for (auto& d : r.hal.i2c) d.silent = true;
  rrec(R"({"id":62,"cmd":"ping"})", 300000);

  CHECK(log.size() > 50);
  const char* path = getenv("IGOR_TRANSCRIPT_OUT");
  if (path == nullptr || *path == 0) return;
  JsonDocument out;
  JsonArray arr = out["entries"].to<JsonArray>();
  for (const Entry& e : log) {
    JsonObject o = arr.add<JsonObject>();
    o["request"] = e.request;
    JsonArray ls = o["lines"].to<JsonArray>();
    for (const std::string& l : e.lines) ls.add(l);
  }
  out["note"] = "GENERATED by the firmware native tests (npm run firmware:test). Do not edit.";
  FILE* f = fopen(path, "w");
  CHECK(f != nullptr);
  std::string text;
  serializeJsonPretty(out, text);
  std::string lf;
  for (char ch : text)
    if (ch != '\r') lf += ch;  // ArduinoJson pretty-prints with CRLF
  text = lf;
  fputs(text.c_str(), f);
  fputc('\n', f);
  fclose(f);
}
