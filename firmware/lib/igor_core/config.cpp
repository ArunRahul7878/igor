#include "config.h"

#include <string.h>

#include "core.h"
#include "params.h"

namespace igor {

static const char* const kDriverNames[] = {"adc", "digital-in", "digital-out", "pwm-servo", "pulse-echo",
                                           "pulse-count", "hx711", "i2c-generic", "bme280", "ssd1306"};

const char* driverName(Driver d) { return kDriverNames[(int)d]; }
bool driverIsI2c(Driver d) { return d == Driver::I2cGeneric || d == Driver::Bme280 || d == Driver::Ssd1306; }

int Device::pin(const char* role) const {
  for (const PinEcho& p : pins)
    if (p.role == role) return p.gpio;
  return -1;
}

int RunConfig::findDevice(const std::string& ref) const {
  for (size_t i = 0; i < devices.size(); i++)
    if (devices[i].ref == ref) return (int)i;
  return -1;
}

void writePinsEcho(const RunConfig& c, JsonArray arr) {
  for (const Device& d : c.devices)
    for (const PinEcho& p : d.pins) {
      JsonObject o = arr.add<JsonObject>();
      o["ref"] = d.ref;
      o["role"] = p.role;
      o["gpio"] = p.gpio;
    }
}

// ---------------------------------------------------------------- validation
namespace {

struct Ctx {
  std::string* path;
  std::string* reason;
  int* pin;
  bool bad(const std::string& p, const char* why) {
    *path = p;
    *reason = why;
    return false;
  }
  bool badPin(const std::string& p, const char* why, int gpio) {
    if (pin) *pin = gpio;
    return bad(p, why);
  }
};

bool isRef(const char* s) {
  // ^[A-Z]{1,3}[0-9]{1,2}$
  int i = 0, letters = 0, digits = 0;
  while (s[i] >= 'A' && s[i] <= 'Z') {
    i++;
    letters++;
  }
  while (s[i] >= '0' && s[i] <= '9') {
    i++;
    digits++;
  }
  return s[i] == 0 && letters >= 1 && letters <= 3 && digits >= 1 && digits <= 2;
}

bool isId(const char* s) {
  // ^[a-z][a-z0-9_]*$, at most 31 characters
  if (!(s[0] >= 'a' && s[0] <= 'z')) return false;
  int n = 0;
  for (; s[n]; n++) {
    char c = s[n];
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_')) return false;
  }
  return n <= 31;
}

bool endsWith(const std::string& s, const char* suf) {
  size_t n = strlen(suf);
  return s.size() >= n && s.compare(s.size() - n, n, suf) == 0;
}

bool optInt(Ctx& x, JsonObjectConst o, const std::string& p, const char* k, long lo, long hi, long def, long* out, bool required = false) {
  JsonVariantConst v = o[k];
  if (v.isNull()) {
    if (required) return x.bad(p + "." + k, "missing");
    *out = def;
    return true;
  }
  if (!v.is<long long>() || v.is<bool>()) return x.bad(p + "." + k, "type");
  long long n = v.as<long long>();
  if (n < lo || n > hi) return x.bad(p + "." + k, "range");
  *out = (long)n;
  return true;
}

bool optNum(Ctx& x, JsonObjectConst o, const std::string& p, const char* k, double* out, bool required) {
  JsonVariantConst v = o[k];
  if (v.isNull()) return required ? x.bad(p + "." + k, "missing") : true;
  if (!(v.is<double>() || v.is<long long>()) || v.is<bool>()) return x.bad(p + "." + k, "type");
  *out = v.as<double>();
  return true;
}

bool optEnum(Ctx& x, JsonObjectConst o, const std::string& p, const char* k, const char* const* opts, int n, int def, int* out) {
  JsonVariantConst v = o[k];
  if (v.isNull()) {
    *out = def;
    return true;
  }
  if (!v.is<const char*>()) return x.bad(p + "." + k, "type");
  for (int i = 0; i < n; i++)
    if (strcmp(v.as<const char*>(), opts[i]) == 0) {
      *out = i;
      return true;
    }
  return x.bad(p + "." + k, "value");
}

bool optAddr(Ctx& x, JsonObjectConst o, const std::string& p, const char* k, uint8_t* out) {
  JsonVariantConst v = o[k];
  if (v.isNull()) return x.bad(p + "." + k, "missing");
  long a;
  if (!v.is<const char*>() || !parseHex(v.as<const char*>(), 0x7F, &a) || a < 0x08 || a > 0x77) return x.bad(p + "." + k, "value");
  *out = (uint8_t)a;
  return true;
}

bool optHexByte(Ctx& x, JsonObjectConst o, const std::string& p, const char* k, uint8_t* out) {
  JsonVariantConst v = o[k];
  if (v.isNull()) return x.bad(p + "." + k, "missing");
  long a;
  if (!v.is<const char*>() || !parseHex(v.as<const char*>(), 0xFF, &a)) return x.bad(p + "." + k, "value");
  *out = (uint8_t)a;
  return true;
}

const char* const kPulls[] = {"none", "up", "down"};
const char* const kEdges[] = {"rising", "falling", "both"};
const char* const kActive[] = {"high", "low"};

// Roles and uses per driver (contract section 10).
struct RoleDef {
  const char* role;
  uint8_t use;
};
int rolesFor(Driver d, RoleDef* out, Pull pull) {
  uint8_t pin_pull = pull == Pull::None ? 0 : USE_PULL;
  switch (d) {
    case Driver::Adc: out[0] = {"signal", USE_IN}; return 1;
    case Driver::DigitalIn: out[0] = {"signal", (uint8_t)(USE_IN | pin_pull)}; return 1;
    case Driver::PulseCount: out[0] = {"signal", (uint8_t)(USE_IN | pin_pull)}; return 1;
    case Driver::DigitalOut:
    case Driver::PwmServo: out[0] = {"signal", USE_OUT}; return 1;
    case Driver::PulseEcho:
      out[0] = {"trig", USE_OUT};
      out[1] = {"echo", USE_IN};
      return 2;
    case Driver::Hx711:
      out[0] = {"dout", USE_IN};
      out[1] = {"sck", USE_OUT};
      return 2;
    default:
      out[0] = {"sda", USE_OUT | USE_PULL};
      out[1] = {"scl", USE_OUT | USE_PULL};
      return 2;
  }
}

bool parseOpts(Ctx& x, JsonObjectConst dv, const std::string& p, Device& d) {
  JsonVariantConst ov = dv["opts"];
  if (!ov.isNull() && !ov.is<JsonObjectConst>()) return x.bad(p + ".opts", "type");
  JsonObjectConst o = ov.as<JsonObjectConst>();
  std::string op = p + ".opts";
  long n;
  int e;
  switch (d.driver) {
    case Driver::Adc: {
      double a = 11;
      if (!optNum(x, o, op, "atten_db", &a, false)) return false;
      int t = (int)(a * 10 + 0.5);
      if (t != 0 && t != 25 && t != 60 && t != 110) return x.bad(op + ".atten_db", "value");
      d.attenTenths = t;
      if (!optInt(x, o, op, "samples", 1, 64, 8, &n)) return false;
      d.samples = (int)n;
      return true;
    }
    case Driver::DigitalOut:
      if (!optEnum(x, o, op, "active", kActive, 2, 0, &e)) return false;
      d.activeHigh = e == 0;
      return true;
    case Driver::DigitalIn:
      if (!optEnum(x, o, op, "pull", kPulls, 3, 0, &e)) return false;
      d.pull = e == 1 ? Pull::Up : (e == 2 ? Pull::Down : Pull::None);
      if (!optEnum(x, o, op, "active", kActive, 2, 0, &e)) return false;
      d.activeHigh = e == 0;
      if (!optInt(x, o, op, "debounce_ms", 0, 1000, 20, &n)) return false;
      d.debounceMs = (uint32_t)n;
      return true;
    case Driver::PwmServo:
      // Pulse limits come from the part card (interface.pulse_min_us / pulse_max_us); no default here.
      if (!optInt(x, o, op, "min_us", 500, 2500, 0, &n, true)) return false;
      d.minUs = (int)n;
      if (!optInt(x, o, op, "max_us", 500, 2500, 0, &n, true)) return false;
      d.maxUs = (int)n;
      if (d.maxUs <= d.minUs) return x.bad(op + ".max_us", "range");
      return true;
    case Driver::PulseEcho:
      if (!optInt(x, o, op, "timeout_ms", 10, 200, 60, &n)) return false;
      d.echoTimeoutMs = (uint32_t)n;
      if (!o["us_per_unit"].isNull()) {
        if (!optNum(x, o, op, "us_per_unit", &d.usPerUnit, true)) return false;
        if (!(d.usPerUnit > 0)) return x.bad(op + ".us_per_unit", "range");
        d.hasUsPerUnit = true;
      }
      if (!optInt(x, o, op, "trig_us", 5, 1000, 10, &n)) return false;
      d.samples = (int)n;  // trigger width in us
      return true;
    case Driver::PulseCount:
      if (!optEnum(x, o, op, "pull", kPulls, 3, 0, &e)) return false;
      d.pull = e == 1 ? Pull::Up : (e == 2 ? Pull::Down : Pull::None);
      if (!optEnum(x, o, op, "edge", kEdges, 3, 1, &e)) return false;
      d.edge = e == 0 ? EdgeMode::Rising : (e == 1 ? EdgeMode::Falling : EdgeMode::Both);
      if (!optInt(x, o, op, "glitch_us", 0, 10000, 100, &n)) return false;
      d.glitchUs = (uint32_t)n;
      return true;
    case Driver::Hx711:
      if (!optInt(x, o, op, "gain", 32, 128, 128, &n)) return false;
      if (n != 32 && n != 64 && n != 128) return x.bad(op + ".gain", "value");
      d.gain = (int)n;
      return true;
    case Driver::Bme280:
    case Driver::Ssd1306:
    case Driver::I2cGeneric: {
      if (!optAddr(x, o, op, "address", &d.address)) return false;
      if (!optInt(x, o, op, "khz", 10, 400, 100, &n)) return false;
      d.khz = (uint32_t)n;
      if (d.driver == Driver::Ssd1306) {
        if (!optInt(x, o, op, "width", 64, 128, 128, &n)) return false;
        if (n != 64 && n != 128) return x.bad(op + ".width", "value");
        d.width = (int)n;
        if (!optInt(x, o, op, "height", 32, 64, 64, &n)) return false;
        if (n != 32 && n != 64) return x.bad(op + ".height", "value");
        d.height = (int)n;
      }
      if (d.driver != Driver::I2cGeneric) return true;
      // Declarative register steps (firmware-protocol-questions.md Q1). No general write exists.
      JsonVariantConst iv = o["init"];
      if (!iv.isNull()) {
        if (!iv.is<JsonArrayConst>()) return x.bad(op + ".init", "type");
        JsonArrayConst ia = iv.as<JsonArrayConst>();
        if (ia.size() > 4) return x.bad(op + ".init", "range");
        int i = 0;
        for (JsonVariantConst s : ia) {
          std::string sp = op + ".init[" + std::to_string(i++) + "]";
          if (!s.is<JsonObjectConst>()) return x.bad(sp, "type");
          I2cInitStep st;
          if (!optHexByte(x, s.as<JsonObjectConst>(), sp, "reg", &st.reg)) return false;
          if (!optHexByte(x, s.as<JsonObjectConst>(), sp, "value", &st.value)) return false;
          d.init.push_back(st);
        }
      }
      if (!optInt(x, o, op, "init_delay_ms", 0, 500, 0, &n)) return false;
      d.initDelayMs = (uint32_t)n;
      JsonVariantConst idv = o["id"];
      if (!idv.isNull()) {
        if (!idv.is<JsonObjectConst>()) return x.bad(op + ".id", "type");
        JsonObjectConst io = idv.as<JsonObjectConst>();
        if (!optHexByte(x, io, op + ".id", "reg", &d.idReg)) return false;
        JsonVariantConst ev = io["expect"];
        if (ev.isNull()) return x.bad(op + ".id.expect", "missing");
        if (!ev.is<JsonArrayConst>()) return x.bad(op + ".id.expect", "type");
        JsonArrayConst ea = ev.as<JsonArrayConst>();
        if (ea.size() < 1 || ea.size() > 4) return x.bad(op + ".id.expect", "range");
        int k = 0;
        for (JsonVariantConst e : ea) {
          long b;
          std::string ep = op + ".id.expect[" + std::to_string(k++) + "]";
          if (!e.is<const char*>() || !parseHex(e.as<const char*>(), 0xFF, &b)) return x.bad(ep, "value");
          d.idExpect.push_back((uint8_t)b);
        }
        d.hasId = true;
      }
      JsonVariantConst rv = o["reads"];
      if (!rv.isNull()) {
        if (!rv.is<JsonArrayConst>()) return x.bad(op + ".reads", "type");
        JsonArrayConst ra = rv.as<JsonArrayConst>();
        if (ra.size() > 8) return x.bad(op + ".reads", "range");
        int i = 0;
        for (JsonVariantConst s : ra) {
          std::string sp = op + ".reads[" + std::to_string(i++) + "]";
          if (!s.is<JsonObjectConst>()) return x.bad(sp, "type");
          JsonObjectConst so = s.as<JsonObjectConst>();
          I2cReadSpec rs;
          if (!so["reading"].is<const char*>() || !isId(so["reading"].as<const char*>())) return x.bad(sp + ".reading", "value");
          rs.reading = so["reading"].as<const char*>();
          for (const I2cReadSpec& o2 : d.reads)
            if (o2.reading == rs.reading) return x.bad(sp + ".reading", "duplicate");
          if (!optHexByte(x, so, sp, "reg", &rs.reg)) return false;
          if (!optInt(x, so, sp, "len", 1, 4, 2, &n)) return false;
          if (n == 3) return x.bad(sp + ".len", "value");
          rs.len = (uint8_t)n;
          bool sg = true, be = true;
          JsonVariantConst sgv = so["signed"], bev = so["big_endian"];
          if (!sgv.isNull()) {
            if (!sgv.is<bool>()) return x.bad(sp + ".signed", "type");
            sg = sgv.as<bool>();
          }
          if (!bev.isNull()) {
            if (!bev.is<bool>()) return x.bad(sp + ".big_endian", "type");
            be = bev.as<bool>();
          }
          rs.isSigned = sg;
          rs.bigEndian = be;
          rs.scale = 1;
          rs.offset = 0;
          if (!optNum(x, so, sp, "scale", &rs.scale, false)) return false;
          if (!optNum(x, so, sp, "offset", &rs.offset, false)) return false;
          d.reads.push_back(rs);
        }
      }
      return true;
    }
  }
  return true;
}

bool checkReading(Ctx& x, const std::string& p, const Device& d, const std::string& id) {
  switch (d.driver) {
    case Driver::DigitalOut:
    case Driver::PwmServo:
    case Driver::Ssd1306: return x.bad(p, "no_readings");
    case Driver::Bme280:
      if (id == "temperature_c" || id == "humidity_pct" || id == "pressure_hpa") return true;
      return x.bad(p, "unknown_reading");
    case Driver::PulseEcho:
      if (endsWith(id, "_us") || d.hasUsPerUnit) return true;
      return x.bad(p, "needs_opts.us_per_unit");
    case Driver::I2cGeneric:
      for (const I2cReadSpec& r : d.reads)
        if (r.reading == id) return true;
      return x.bad(p, "unknown_reading");
    default: return true;
  }
}

struct Parser {
  Ctx& x;
  RunConfig& c;

  bool readingRef(const std::string& p, const char* s, int* dev) {
    std::string full = s;
    size_t dot = full.find('.');
    if (dot == std::string::npos) return x.bad(p, "value");
    std::string ref = full.substr(0, dot), id = full.substr(dot + 1);
    int i = c.findDevice(ref);
    if (i < 0) return x.bad(p, "unknown_device");
    for (const std::string& r : c.devices[(size_t)i].readings)
      if (r == id) {
        *dev = i;
        return true;
      }
    return x.bad(p, "unknown_reading");
  }

  bool cond(JsonVariantConst v, const std::string& p, int depth, int* out) {
    if (depth > 3) return x.bad(p, "too_deep");
    if (!v.is<JsonObjectConst>()) return x.bad(p, "type");
    if (c.conds.size() >= 48) return x.bad(p, "too_many_conditions");
    JsonObjectConst o = v.as<JsonObjectConst>();
    Cond cd;
    if (!o["all"].isNull() || !o["any"].isNull()) {
      const char* k = !o["all"].isNull() ? "all" : "any";
      cd.kind = k[1] == 'l' ? CondKind::All : CondKind::Any;
      if (!o[k].is<JsonArrayConst>()) return x.bad(p + "." + k, "type");
      JsonArrayConst a = o[k].as<JsonArrayConst>();
      if (a.size() < 2 || a.size() > 4) return x.bad(p + "." + k, "range");
      int i = 0;
      for (JsonVariantConst e : a) {
        int ci;
        if (!cond(e, p + "." + k + "[" + std::to_string(i++) + "]", depth + 1, &ci)) return false;
        cd.children.push_back(ci);
      }
    } else {
      if (!o["reading"].is<const char*>()) return x.bad(p + ".reading", o["reading"].isNull() ? "missing" : "type");
      if (!readingRef(p + ".reading", o["reading"].as<const char*>(), &cd.dev)) return false;
      cd.reading = o["reading"].as<const char*>();
      static const char* const kOps[] = {"lt", "le", "gt", "ge", "eq", "ne"};
      int op;
      if (o["op"].isNull()) return x.bad(p + ".op", "missing");
      if (!optEnum(x, o, p, "op", kOps, 6, 0, &op)) return false;
      cd.op = (Op)op;
      if (!optNum(x, o, p, "value", &cd.value, true)) return false;
      long f;
      if (!optInt(x, o, p, "for_ms", 0, 600000, 0, &f)) return false;
      cd.forMs = (uint32_t)f;
    }
    c.conds.push_back(cd);
    *out = (int)c.conds.size() - 1;
    return true;
  }

  bool action(JsonVariantConst v, const std::string& p, Action* a) {
    if (!v.is<JsonObjectConst>()) return x.bad(p, "type");
    JsonObjectConst o = v.as<JsonObjectConst>();
    if (!o["target"].is<const char*>()) return x.bad(p + ".target", o["target"].isNull() ? "missing" : "type");
    a->dev = c.findDevice(o["target"].as<const char*>());
    if (a->dev < 0) return x.bad(p + ".target", "unknown_device");
    if (!o["action"].is<const char*>()) return x.bad(p + ".action", o["action"].isNull() ? "missing" : "type");
    std::string act = o["action"].as<const char*>();
    JsonVariantConst pv = o["params"];
    if (!pv.isNull() && !pv.is<JsonObjectConst>()) return x.bad(p + ".params", "type");
    JsonObjectConst prm = pv.as<JsonObjectConst>();
    std::string pp = p + ".params";
    long n;
    Driver d = c.devices[(size_t)a->dev].driver;
    if (d == Driver::DigitalOut) {
      if (act == "on") a->act = Act::On;
      else if (act == "off") a->act = Act::Off;
      else if (act == "beep" || act == "blink") {
        a->act = Act::Beep;
        if (!optInt(x, prm, pp, "on_ms", 1, 60000, 0, &n, true)) return false;
        a->onMs = (uint32_t)n;
        if (!optInt(x, prm, pp, "off_ms", 1, 60000, 0, &n, true)) return false;
        a->offMs = (uint32_t)n;
        if (!optInt(x, prm, pp, "count", 0, 1000, 0, &n)) return false;
        a->count = (uint32_t)n;
      } else if (act == "mute") {
        a->act = Act::Mute;
        if (!optInt(x, prm, pp, "for_s", 1, 86400, 0, &n, true)) return false;
        a->forS = (uint32_t)n;
      } else {
        return x.bad(p + ".action", "unknown_action");
      }
      return true;
    }
    if (d == Driver::PwmServo) {
      if (act == "release") a->act = Act::Release;
      else if (act == "set_angle") {
        a->act = Act::SetAngle;
        if (!optNum(x, prm, pp, "deg", &a->deg, true)) return false;
        if (a->deg < 0 || a->deg > 180) return x.bad(pp + ".deg", "range");
      } else {
        return x.bad(p + ".action", "unknown_action");
      }
      return true;
    }
    if (d == Driver::Ssd1306 && (act == "show" || act == "clear")) {
      a->act = act == "show" ? Act::Show : Act::Clear;
      return true;
    }
    if (d == Driver::Hx711 && act == "tare") {
      a->act = Act::Tare;
      return true;
    }
    return x.bad(p + ".action", "unknown_action");
  }

  bool displayLine(const std::string& p, const std::string& line) {
    size_t i = 0;
    while ((i = line.find('{', i)) != std::string::npos) {
      size_t j = line.find('}', i);
      if (j == std::string::npos) return x.bad(p, "placeholder");
      std::string ph = line.substr(i + 1, j - i - 1);
      size_t colon = ph.find(':');
      if (colon != std::string::npos) {
        std::string dec = ph.substr(colon + 1);
        if (dec.size() != 1 || dec[0] < '0' || dec[0] > '3') return x.bad(p, "placeholder");
        ph = ph.substr(0, colon);
      }
      int dev;
      if (!readingRef(p, ph.c_str(), &dev)) return false;
      i = j + 1;
    }
    return true;
  }
};

}  // namespace

bool parseConfig(JsonObjectConst cfg, RunConfig* out, std::string* path, std::string* reason, int* pin) {
  if (pin) *pin = -1;
  Ctx x{path, reason, pin};
  RunConfig c;
  if (cfg.isNull()) return x.bad("", "type");
  JsonVariantConst h = cfg["plan_hash"];
  if (!h.is<const char*>()) return x.bad("plan_hash", h.isNull() ? "missing" : "type");
  c.planHash = h.as<const char*>();
  if (c.planHash.empty() || c.planHash.size() > 80) return x.bad("plan_hash", "length");
  if (!cfg["title"].isNull()) {
    if (!cfg["title"].is<const char*>()) return x.bad("title", "type");
    c.title = cfg["title"].as<const char*>();
    if (c.title.size() > 64) return x.bad("title", "length");
  }
  if (!cfg["rev"].isNull()) {
    if (!cfg["rev"].is<const char*>()) return x.bad("rev", "type");
    c.rev = cfg["rev"].as<const char*>();
    if (c.rev.size() > 8) return x.bad("rev", "length");
  }
  long n;
  if (!optInt(x, cfg, "", "sample_ms", 50, 600000, 1000, &n)) {
    *path = "sample_ms";
    return false;
  }
  c.sampleMs = (uint32_t)n;

  JsonVariantConst dv = cfg["devices"];
  if (dv.isNull()) return x.bad("devices", "missing");
  if (!dv.is<JsonArrayConst>()) return x.bad("devices", "type");
  JsonArrayConst da = dv.as<JsonArrayConst>();
  if (da.size() < 1 || da.size() > 12) return x.bad("devices", "range");
  struct Owner {
    int dev = -1;
    std::string role;
  } owner[igor_pins::kGpioCount];
  int di = 0;
  for (JsonVariantConst v : da) {
    std::string p = "devices[" + std::to_string(di) + "]";
    if (!v.is<JsonObjectConst>()) return x.bad(p, "type");
    JsonObjectConst o = v.as<JsonObjectConst>();
    Device d;
    if (!o["ref"].is<const char*>()) return x.bad(p + ".ref", o["ref"].isNull() ? "missing" : "type");
    if (!isRef(o["ref"].as<const char*>())) return x.bad(p + ".ref", "value");
    d.ref = o["ref"].as<const char*>();
    if (c.findDevice(d.ref) >= 0) return x.bad(p + ".ref", "duplicate");
    if (!o["driver"].is<const char*>()) return x.bad(p + ".driver", o["driver"].isNull() ? "missing" : "type");
    int drv = -1;
    for (int k = 0; k < 10; k++)
      if (strcmp(o["driver"].as<const char*>(), kDriverNames[k]) == 0) drv = k;
    if (drv < 0) return x.bad(p + ".driver", "unknown_driver");
    d.driver = (Driver)drv;
    if (!parseOpts(x, o, p, d)) return false;
    // pins
    JsonVariantConst pv = o["pins"];
    if (pv.isNull()) return x.bad(p + ".pins", "missing");
    if (!pv.is<JsonObjectConst>()) return x.bad(p + ".pins", "type");
    RoleDef roles[2];
    int nr = rolesFor(d.driver, roles, d.pull);
    for (JsonPairConst kv : pv.as<JsonObjectConst>()) {
      std::string role = kv.key().c_str();
      std::string pp = p + ".pins." + role;
      int ri = -1;
      for (int k = 0; k < nr; k++)
        if (role == roles[k].role) ri = k;
      if (ri < 0) return x.bad(pp, "unknown_role");
      JsonVariantConst g = kv.value();
      if (!g.is<long long>() || g.is<bool>()) return x.bad(pp, "type");
      long long gl = g.as<long long>();
      if (gl < 0) return x.bad(pp, "E_BAD_PARAM");
      int gi = gl > 255 ? 255 : (int)gl;
      // Strapping pins are refused here with no override (contract 8.7).
      const char* code = pinPolicyError(gi, roles[ri].use, false);
      if (code) return x.badPin(pp, code, gi);
      if (d.driver == Driver::Adc && !pinHasAdc(gi)) return x.badPin(pp, "E_BAD_PARAM", gi);  // no ADC channel
      if (d.pin(role.c_str()) >= 0) return x.bad(pp, "duplicate");
      for (const PinEcho& e : d.pins)
        if (e.gpio == gi) return x.badPin(pp, "E_BAD_PARAM", gi);  // same GPIO twice
      d.pins.push_back(PinEcho{role, gi});
    }
    for (int k = 0; k < nr; k++)
      if (d.pin(roles[k].role) < 0) return x.bad(p + ".pins." + roles[k].role, "missing");
    // pins shared between devices: only I2C devices on the same bus
    for (const PinEcho& e : d.pins) {
      const Owner& ow = owner[e.gpio];
      if (ow.dev < 0) continue;
      const Device& other = c.devices[(size_t)ow.dev];
      bool sameBus = driverIsI2c(d.driver) && driverIsI2c(other.driver) && ow.role == e.role &&
                     other.pin("sda") == d.pin("sda") && other.pin("scl") == d.pin("scl");
      if (!sameBus) return x.badPin(p + ".pins." + e.role, "E_BAD_PARAM", e.gpio);  // same GPIO twice
      if (other.address == d.address) return x.bad(p + ".opts.address", "address_in_use");
    }
    // readings
    JsonVariantConst rv = o["readings"];
    if (!rv.isNull()) {
      if (!rv.is<JsonArrayConst>()) return x.bad(p + ".readings", "type");
      JsonArrayConst ra = rv.as<JsonArrayConst>();
      if (ra.size() > 8) return x.bad(p + ".readings", "range");
      int ri = 0;
      for (JsonVariantConst r : ra) {
        std::string rp = p + ".readings[" + std::to_string(ri++) + "]";
        if (!r.is<const char*>() || !isId(r.as<const char*>())) return x.bad(rp, "value");
        std::string id = r.as<const char*>();
        for (const std::string& e : d.readings)
          if (e == id) return x.bad(rp, "duplicate");
        if (!checkReading(x, rp, d, id)) return false;
        d.readings.push_back(id);
      }
    }
    for (const PinEcho& e : d.pins) {
      owner[e.gpio].dev = di;
      owner[e.gpio].role = e.role;
    }
    c.devices.push_back(d);
    di++;
  }

  int pulseInputs = 0;
  for (const Device& d : c.devices)
    if (d.driver == Driver::PulseCount) pulseInputs++;
  if (pulseInputs > kCaptureChannels - 1) return x.bad("devices", "too_many_pulse_inputs");

  Parser ps{x, c};
  JsonVariantConst rv = cfg["rules"];
  if (!rv.isNull()) {
    if (!rv.is<JsonArrayConst>()) return x.bad("rules", "type");
    JsonArrayConst ra = rv.as<JsonArrayConst>();
    if (ra.size() > 8) return x.bad("rules", "range");
    int i = 0;
    for (JsonVariantConst v : ra) {
      std::string p = "rules[" + std::to_string(i++) + "]";
      if (!v.is<JsonObjectConst>()) return x.bad(p, "type");
      JsonObjectConst o = v.as<JsonObjectConst>();
      Rule rule;
      if (o["when"].isNull()) return x.bad(p + ".when", "missing");
      if (!ps.cond(o["when"], p + ".when", 1, &rule.cond)) return false;
      const char* lists[2] = {"then", "otherwise"};
      for (int li = 0; li < 2; li++) {
        JsonVariantConst lv = o[lists[li]];
        if (lv.isNull()) {
          if (li == 0) return x.bad(p + ".then", "missing");
          continue;
        }
        if (!lv.is<JsonArrayConst>()) return x.bad(p + "." + lists[li], "type");
        JsonArrayConst la = lv.as<JsonArrayConst>();
        if ((li == 0 && la.size() < 1) || la.size() > 4) return x.bad(p + "." + lists[li], "range");
        int k = 0;
        for (JsonVariantConst av : la) {
          Action a;
          if (!ps.action(av, p + "." + lists[li] + "[" + std::to_string(k++) + "]", &a)) return false;
          (li == 0 ? rule.then_ : rule.otherwise).push_back(a);
        }
      }
      c.rules.push_back(rule);
    }
  }

  JsonVariantConst pv = cfg["display"];
  if (!pv.isNull()) {
    if (!pv.is<JsonArrayConst>()) return x.bad("display", "type");
    JsonArrayConst pa = pv.as<JsonArrayConst>();
    if (pa.size() > 2) return x.bad("display", "range");
    int i = 0;
    for (JsonVariantConst v : pa) {
      std::string p = "display[" + std::to_string(i++) + "]";
      if (!v.is<JsonObjectConst>()) return x.bad(p, "type");
      JsonObjectConst o = v.as<JsonObjectConst>();
      Display dp;
      if (!o["target"].is<const char*>()) return x.bad(p + ".target", "missing");
      dp.dev = c.findDevice(o["target"].as<const char*>());
      if (dp.dev < 0) return x.bad(p + ".target", "unknown_device");
      if (c.devices[(size_t)dp.dev].driver != Driver::Ssd1306) return x.bad(p + ".target", "not_a_display");
      if (!o["lines"].is<JsonArrayConst>()) return x.bad(p + ".lines", o["lines"].isNull() ? "missing" : "type");
      JsonArrayConst la = o["lines"].as<JsonArrayConst>();
      if (la.size() < 1 || la.size() > 4) return x.bad(p + ".lines", "range");
      int k = 0;
      for (JsonVariantConst l : la) {
        std::string lp = p + ".lines[" + std::to_string(k++) + "]";
        if (!l.is<const char*>()) return x.bad(lp, "type");
        std::string s = l.as<const char*>();
        if (s.size() > 48) return x.bad(lp, "length");
        if (!ps.displayLine(lp, s)) return false;
        dp.lines.push_back(s);
      }
      c.displays.push_back(dp);
    }
  }
  *out = c;
  return true;
}

// ---------------------------------------------------------------- raw member text
bool rawMember(const char* s, size_t n, const char* key, std::string* out) {
  size_t i = 0, klen = strlen(key);
  int depth = 0;
  bool expectKey = false;
  while (i < n) {
    char c = s[i];
    if (c == '"') {
      size_t start = ++i;
      while (i < n && s[i] != '"') i += (s[i] == '\\') ? 2 : 1;
      size_t end = i++;
      if (depth == 1 && expectKey) {
        size_t j = i;
        while (j < n && (s[j] == ' ' || s[j] == '\t' || s[j] == '\r' || s[j] == '\n')) j++;
        if (j < n && s[j] == ':') {
          bool match = end - start == klen && memcmp(s + start, key, klen) == 0;
          j++;
          while (j < n && (s[j] == ' ' || s[j] == '\t' || s[j] == '\r' || s[j] == '\n')) j++;
          if (match) {
            size_t v = j;
            int d = 0;
            while (j < n) {
              char ch = s[j];
              if (ch == '"') {
                j++;
                while (j < n && s[j] != '"') j += (s[j] == '\\') ? 2 : 1;
              } else if (ch == '{' || ch == '[') {
                d++;
              } else if (ch == '}' || ch == ']') {
                if (d == 0) break;
                d--;
                if (d == 0) {
                  j++;
                  break;
                }
              } else if (ch == ',' && d == 0) {
                break;
              }
              j++;
            }
            out->assign(s + v, j - v);
            while (!out->empty() && (out->back() == ' ' || out->back() == '\n' || out->back() == '\r' || out->back() == '\t')) out->pop_back();
            return true;
          }
          expectKey = false;
          i = j;
        }
      }
      continue;
    }
    if (c == '{') {
      depth++;
      if (depth == 1) expectKey = true;
    } else if (c == '[') {
      depth++;
    } else if (c == '}' || c == ']') {
      depth--;
    } else if (c == ',' && depth == 1) {
      expectKey = true;
    }
    i++;
  }
  return false;
}

// ---------------------------------------------------------------- storage
uint32_t crc32(const uint8_t* data, size_t len) {
  uint32_t crc = 0xFFFFFFFFu;
  for (size_t i = 0; i < len; i++) {
    crc ^= data[i];
    for (int k = 0; k < 8; k++) crc = (crc >> 1) ^ (0xEDB88320u & (0u - (crc & 1u)));
  }
  return ~crc;
}

static void put32(uint8_t* p, uint32_t v) {
  p[0] = (uint8_t)v;
  p[1] = (uint8_t)(v >> 8);
  p[2] = (uint8_t)(v >> 16);
  p[3] = (uint8_t)(v >> 24);
}
static uint32_t get32(const uint8_t* p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }

static constexpr size_t kHeader = 16;

static void calToJson(const Calibration& c, JsonObject o) {
  if (c.kind == Calibration::TwoPoint) {
    o["kind"] = "two-point";
    o["raw_lo"] = c.rawLo;
    o["raw_hi"] = c.rawHi;
    o["out_lo"] = c.outLo;
    o["out_hi"] = c.outHi;
  } else {
    o["kind"] = "tare-and-scale";
    o["offset"] = c.offset;
    o["scale"] = c.scale;
  }
}

static bool calFromJson(JsonObjectConst o, Calibration* c) {
  const char* k = o["kind"] | "";
  if (strcmp(k, "two-point") == 0) {
    c->kind = Calibration::TwoPoint;
    c->rawLo = o["raw_lo"] | 0.0;
    c->rawHi = o["raw_hi"] | 0.0;
    c->outLo = o["out_lo"] | 0.0;
    c->outHi = o["out_hi"] | 0.0;
    return c->rawHi != c->rawLo;
  }
  if (strcmp(k, "tare-and-scale") == 0) {
    c->kind = Calibration::TareScale;
    c->offset = o["offset"] | 0.0;
    c->scale = o["scale"] | 1.0;
    return c->scale != 0;
  }
  return false;
}

std::string ConfigStore::payloadFor(const std::string& json, bool autostart, const std::vector<std::pair<std::string, Calibration>>& cal) const {
  JsonDocument d;
  JsonObject co = d.to<JsonObject>();
  for (const auto& e : cal) calToJson(e.second, co[e.first].to<JsonObject>());
  std::string calText;
  serializeJson(d, calText);
  return std::string("{\"autostart\":") + (autostart ? "true" : "false") + ",\"cal\":" + calText + ",\"config\":" + json + "}";
}

bool ConfigStore::writeRecord(const std::string& payload) {
  int slot = slot_ == 0 ? 1 : 0;
  uint32_t seq = seq_ + 1;
  std::vector<uint8_t> rec(kHeader + payload.size());
  memcpy(rec.data(), "IGC1", 4);
  put32(rec.data() + 4, seq);
  put32(rec.data() + 8, (uint32_t)payload.size());
  put32(rec.data() + 12, crc32((const uint8_t*)payload.data(), payload.size()));
  memcpy(rec.data() + kHeader, payload.data(), payload.size());
  if (!hal_.storeWrite(slot, rec.data(), rec.size())) return false;
  std::vector<uint8_t> back(rec.size() + 1);
  long n = hal_.storeRead(slot, back.data(), back.size());
  if (n != (long)rec.size() || memcmp(back.data(), rec.data(), rec.size()) != 0) return false;
  slot_ = slot;
  seq_ = seq;
  return true;
}

bool ConfigStore::load() {
  has_ = false;
  slot_ = -1;
  seq_ = 0;
  cal_.clear();
  json_.clear();
  std::vector<uint8_t> buf(kHeader + kStoreMaxPayload + 64);
  int bestSlot = -1;
  uint32_t bestSeq = 0;
  std::string bestPayload;
  for (int s = 0; s < 2; s++) {
    long n = hal_.storeRead(s, buf.data(), buf.size());
    if (n < (long)kHeader || memcmp(buf.data(), "IGC1", 4) != 0) continue;
    uint32_t seq = get32(buf.data() + 4), len = get32(buf.data() + 8), crc = get32(buf.data() + 12);
    if ((long)len != n - (long)kHeader || crc32(buf.data() + kHeader, len) != crc) continue;  // torn or corrupt
    if (bestSlot < 0 || seq > bestSeq) {
      bestSlot = s;
      bestSeq = seq;
      bestPayload.assign((const char*)buf.data() + kHeader, len);
    }
  }
  if (bestSlot < 0) return false;
  slot_ = bestSlot;
  seq_ = bestSeq;
  JsonDocument d;
  if (deserializeJson(d, bestPayload)) return false;
  if (d["cleared"] | false) return false;
  RunConfig c;
  std::string path, reason;
  if (!parseConfig(d["config"].as<JsonObjectConst>(), &c, &path, &reason)) return false;
  cfg_ = c;
  if (!rawMember(bestPayload.data(), bestPayload.size(), "config", &json_)) serializeJson(d["config"], json_);
  autostart_ = d["autostart"] | false;
  for (JsonPairConst kv : d["cal"].as<JsonObjectConst>()) {
    Calibration cal;
    if (cfg_.findDevice(kv.key().c_str()) >= 0 && calFromJson(kv.value().as<JsonObjectConst>(), &cal)) cal_.push_back({kv.key().c_str(), cal});
  }
  has_ = true;
  return true;
}

bool ConfigStore::save(const RunConfig& c, const std::string& json, bool autostart, const char** code) {
  std::vector<std::pair<std::string, Calibration>> keep;
  if (has_ && cfg_.planHash == c.planHash)
    for (const auto& e : cal_)
      if (c.findDevice(e.first) >= 0) keep.push_back(e);
  std::string payload = payloadFor(json, autostart, keep);
  if (payload.size() > kStoreMaxPayload) {
    *code = "E_CONFIG_INVALID";
    return false;
  }
  if (!writeRecord(payload)) {
    *code = "E_STORAGE";
    return false;
  }
  cfg_ = c;
  json_ = json;
  autostart_ = autostart;
  cal_ = keep;
  has_ = true;
  return true;
}

bool ConfigStore::clear() {
  if (!writeRecord("{\"cleared\":true}")) return false;
  has_ = false;
  cfg_ = RunConfig();
  json_.clear();
  cal_.clear();
  return true;
}

bool ConfigStore::saveCalibration(const std::string& ref, const Calibration& cal) {
  std::vector<std::pair<std::string, Calibration>> next;
  for (const auto& e : cal_)
    if (e.first != ref) next.push_back(e);
  next.push_back({ref, cal});
  std::string payload = payloadFor(json_, autostart_, next);
  if (payload.size() > kStoreMaxPayload || !writeRecord(payload)) return false;
  cal_ = next;
  return true;
}

const Calibration* ConfigStore::calibration(const std::string& ref) const {
  for (const auto& e : cal_)
    if (e.first == ref) return &e.second;
  return nullptr;
}

}  // namespace igor
