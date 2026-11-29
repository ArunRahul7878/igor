// Contract section 8.7: config_set, config_get, config_clear, read_now, cal_set.
#include "core.h"
#include "params.h"
#include "runtime.h"

namespace igor {

void cmdConfigSet(Core& c, JsonObjectConst q, Reply& r) {
  JsonVariantConst cv = q["config"];
  if (cv.isNull()) {
    r.failParam("config", "missing");
    return;
  }
  if (!cv.is<JsonObjectConst>()) {
    r.failParam("config", "type");
    return;
  }
  bool autostart;
  if (!argBool(r, q, "autostart", true, &autostart)) return;
  // Store the bytes the host sent: re-serializing would round some numbers (ArduinoJson keeps
  // short decimals as 32-bit floats). The stored text is the text that is validated here.
  std::string json;
  if (c.rawLine() == nullptr || !rawMember(c.rawLine(), c.rawLen(), "config", &json)) serializeJson(cv, json);
  JsonDocument doc;
  if (deserializeJson(doc, json) || !doc.is<JsonObject>()) {
    r.failParam("config", "type");
    return;
  }
  RunConfig cfg;
  std::string path, reason;
  int pin = -1;
  if (!parseConfig(doc.as<JsonObjectConst>(), &cfg, &path, &reason, &pin)) {
    JsonObject d = r.fail("E_CONFIG_INVALID", "config failed validation");
    d["path"] = path;
    d["reason"] = reason;
    if (pin >= 0) d["pin"] = pin;
    return;
  }
  const char* code = nullptr;
  if (!c.store().save(cfg, json, autostart, &code)) {
    if (strcmp(code, "E_CONFIG_INVALID") == 0) {
      JsonObject d = r.fail("E_CONFIG_INVALID", "config too large to store");
      d["path"] = "";
      d["reason"] = "too_large";
      d["max_bytes"] = (long)kStoreMaxPayload;
    } else {
      r.fail("E_STORAGE", "non-volatile storage failed; the previous config stays");
    }
    return;
  }
  JsonObject o = r.res();
  o["stored"] = true;
  o["bytes"] = (long)json.size();
  o["plan_hash"] = cfg.planHash;
  writePinsEcho(c.store().config(), o["pins_echo"].to<JsonArray>());
}

void cmdConfigGet(Core& c, JsonObjectConst, Reply& r) {
  JsonObject o = r.res();
  if (!c.hasConfig()) {
    o["config"] = nullptr;
    o["autostart"] = false;
    o["pins_echo"].to<JsonArray>();
    return;
  }
  const RunConfig& cfg = c.store().config();
  // A board line is at most 4 096 bytes, so config_get returns the identity of the config, not
  // its body (contract Clarifications to v1, C-02).
  JsonObject s = o["config"].to<JsonObject>();
  s["plan_hash"] = cfg.planHash;
  if (cfg.rev.empty()) s["rev"] = nullptr;
  else s["rev"] = cfg.rev;
  if (cfg.title.empty()) s["title"] = nullptr;
  else s["title"] = cfg.title;
  s["sample_ms"] = cfg.sampleMs;
  s["bytes"] = (long)c.store().json().size();
  o["autostart"] = c.store().autostart();
  writePinsEcho(cfg, o["pins_echo"].to<JsonArray>());
}

void cmdConfigClear(Core& c, JsonObjectConst, Reply& r) {
  bool had = c.hasConfig();
  if (!c.store().clear()) {
    r.fail("E_STORAGE", "non-volatile storage failed");
    return;
  }
  r.res()["cleared"] = had;
}

static bool refsArg(Core& c, JsonObjectConst q, Reply& r, std::vector<std::string>* out) {
  JsonVariantConst v = q["refs"];
  if (v.isNull()) return true;
  if (!v.is<JsonArrayConst>()) {
    r.failParam("refs", "type");
    return false;
  }
  for (JsonVariantConst e : v.as<JsonArrayConst>()) {
    if (!e.is<const char*>()) {
      r.failParam("refs", "type");
      return false;
    }
    if (c.store().config().findDevice(e.as<const char*>()) < 0) {
      JsonObject d = r.failParam("refs", "unknown_ref");
      d["ref"] = e.as<const char*>();
      return false;
    }
    out->push_back(e.as<const char*>());
  }
  return true;
}

void cmdReadNow(Core& c, JsonObjectConst q, Reply& r) {
  if (!c.hasConfig()) {
    r.fail("E_NO_CONFIG", "no valid config is stored");
    return;
  }
  std::vector<std::string> refs;
  if (!refsArg(c, q, r, &refs)) return;
  JsonObject o = r.res();
  c.runtime().readNow(c.store().config(), refs, o["values"].to<JsonObject>());
}

void cmdCalSet(Core& c, JsonObjectConst q, Reply& r) {
  static const char* const kKinds[] = {"two-point", "tare-and-scale"};
  if (!c.hasConfig()) {
    r.fail("E_NO_CONFIG", "no valid config is stored");
    return;
  }
  JsonVariantConst rv = q["ref"];
  if (!rv.is<const char*>()) {
    r.failParam("ref", rv.isNull() ? "missing" : "type");
    return;
  }
  int di = c.store().config().findDevice(rv.as<const char*>());
  if (di < 0) {
    r.failParam("ref", "unknown_ref");
    return;
  }
  int kind;
  if (!argEnum(r, q, "kind", true, kKinds, 2, 0, &kind)) return;
  Driver drv = c.store().config().devices[(size_t)di].driver;
  if ((kind == 0 && drv != Driver::Adc) || (kind == 1 && drv != Driver::Hx711)) {
    JsonObject d = r.failParam("kind", "driver");
    d["driver"] = driverName(drv);
    return;
  }
  auto num = [&](const char* k, double* out) {
    JsonVariantConst v = q[k];
    if (v.isNull()) {
      r.failParam(k, "missing");
      return false;
    }
    if (!(v.is<double>() || v.is<long long>()) || v.is<bool>()) {
      r.failParam(k, "type");
      return false;
    }
    *out = v.as<double>();
    return true;
  };
  Calibration cal;
  if (kind == 0) {
    cal.kind = Calibration::TwoPoint;
    if (!num("raw_lo", &cal.rawLo) || !num("raw_hi", &cal.rawHi) || !num("out_lo", &cal.outLo) || !num("out_hi", &cal.outHi)) return;
    if (cal.rawLo == cal.rawHi) {
      r.failParam("raw_hi", "equals_raw_lo");
      return;
    }
  } else {
    cal.kind = Calibration::TareScale;
    if (!num("offset", &cal.offset) || !num("scale", &cal.scale)) return;
    if (cal.scale == 0) {
      r.failParam("scale", "zero");
      return;
    }
  }
  if (!c.store().saveCalibration(rv.as<const char*>(), cal)) {
    r.fail("E_STORAGE", "non-volatile storage failed");
    return;
  }
  r.res()["stored"] = true;
}

}  // namespace igor
