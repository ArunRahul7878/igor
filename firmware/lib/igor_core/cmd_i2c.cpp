// Contract section 8.3: i2c_scan, i2c_id, i2c_read, oled_pattern.
#include "core.h"
#include "devices.h"
#include "params.h"
#include "i2c_bus.h"

namespace igor {

static constexpr uint32_t kSettleUs = 100;

const char* i2cBusCheck(Core& c, int sda, int scl) {
  // Released lines (internal pulls off) must read high. The internal pull-down is used as the
  // "pull-ups off" state so a floating line cannot read high by chance.
  c.gIn(sda, Pull::Up);
  c.gIn(scl, Pull::Up);
  c.hal().delayUs(kSettleUs);
  int sUp = c.gRead(sda), cUp = c.gRead(scl);
  c.gIn(sda, Pull::Down);
  c.gIn(scl, Pull::Down);
  c.hal().delayUs(kSettleUs);
  int sDn = c.gRead(sda), cDn = c.gRead(scl);
  c.gReset(sda);
  c.gReset(scl);
  if (sUp == 0) return "sda_low";
  if (cUp == 0) return "scl_low";
  if (sDn == 0 || cDn == 0) return "no_pullups";
  return "ok";
}

bool i2cOpen(Core& c, int sda, int scl, uint32_t khz, const char* bus) {
  if (strcmp(bus, "no_pullups") == 0 && khz > 100) khz = 100;
  c.markPeripheral(sda);
  c.markPeripheral(scl);
  return c.hal().i2cBegin((uint8_t)sda, (uint8_t)scl, khz * 1000);
}

// sda, scl, optional khz. Returns false when the reply failed.
static bool busArgs(Core& c, JsonObjectConst q, Reply& r, int* sda, int* scl, long* khz, bool withKhz) {
  bool strap;
  if (!argBool(r, q, "allow_strapping", false, &strap)) return false;
  if (!c.argPin(r, q, "sda", USE_OUT | USE_PULL, strap, sda)) return false;
  if (!c.argPin(r, q, "scl", USE_OUT | USE_PULL, strap, scl)) return false;
  if (*sda == *scl) {
    r.failParam("scl", "same_pin");
    return false;
  }
  *khz = 100;
  if (withKhz && !argInt(r, q, "khz", false, 10, 400, 100, khz)) return false;
  return true;
}

static void addrArray(JsonArray a, const std::vector<uint8_t>& v) {
  char h[5];
  for (uint8_t x : v) {
    hexStr(h, x);
    a.add(h);
  }
}

void cmdI2cScan(Core& c, JsonObjectConst q, Reply& r) {
  int sda, scl;
  long khz;
  if (!busArgs(c, q, r, &sda, &scl, &khz, true)) return;
  const char* bus = i2cBusCheck(c, sda, scl);
  std::vector<uint8_t> found;
  if (strcmp(bus, "sda_low") != 0 && strcmp(bus, "scl_low") != 0) {
    if (!i2cOpen(c, sda, scl, (uint32_t)khz, bus)) {
      r.fail("E_INTERNAL", "I2C driver failed to start")["reason"] = "i2c_begin";
      return;
    }
    for (int a = 0x08; a <= 0x77; a++) {
      if (c.hal().i2cProbe((uint8_t)a) == 0) found.push_back((uint8_t)a);
      if (!c.service()) {
        JsonObject d = r.fail("E_CANCELLED", "cancelled");
        d["bus"] = bus;
        addrArray(d["found"].to<JsonArray>(), found);
        return;
      }
    }
  }
  JsonObject o = r.res();
  addrArray(o["found"].to<JsonArray>(), found);
  o["bus"] = bus;
}

void cmdI2cId(Core& c, JsonObjectConst q, Reply& r) {
  int sda, scl;
  long khz, reg, len;
  std::vector<uint8_t> addrs;
  if (!busArgs(c, q, r, &sda, &scl, &khz, true)) return;
  if (!argAddrList(r, q, "addresses", 8, &addrs)) return;
  if (!argHex(r, q, "reg", true, 0xFF, 0, &reg)) return;
  if (!argInt(r, q, "len", false, 1, 4, 1, &len)) return;
  const char* bus = i2cBusCheck(c, sda, scl);
  std::vector<uint8_t> found;
  uint8_t data[4];
  bool haveData = false;
  if (strcmp(bus, "sda_low") != 0 && strcmp(bus, "scl_low") != 0) {
    if (!i2cOpen(c, sda, scl, (uint32_t)khz, bus)) {
      r.fail("E_INTERNAL", "I2C driver failed to start")["reason"] = "i2c_begin";
      return;
    }
    for (uint8_t a : addrs)
      if (c.hal().i2cProbe(a) == 0) found.push_back(a);
    if (!found.empty()) {
      uint8_t rg = (uint8_t)reg;
      haveData = c.hal().i2cTransfer(found[0], &rg, 1, data, (size_t)len) == 0;
    }
  }
  JsonObject o = r.res();
  o["bus"] = bus;
  addrArray(o["found"].to<JsonArray>(), found);
  char h[5];
  if (found.empty()) {
    o["address"] = nullptr;
  } else {
    hexStr(h, found[0]);
    o["address"] = h;
  }
  if (haveData) {
    JsonArray d = o["data"].to<JsonArray>();
    for (long i = 0; i < len; i++) {
      hexStr(h, data[i]);
      d.add(h);
    }
  } else {
    o["data"] = nullptr;
  }
}

void cmdI2cRead(Core& c, JsonObjectConst q, Reply& r) {
  int sda, scl;
  long khz, addr, reg, len;
  if (!busArgs(c, q, r, &sda, &scl, &khz, false)) return;
  if (!argHex(r, q, "address", true, 0x7F, 0, &addr)) return;
  if (!argHex(r, q, "reg", true, 0xFF, 0, &reg)) return;
  if (!argInt(r, q, "len", true, 1, 32, 1, &len)) return;
  const char* bus = i2cBusCheck(c, sda, scl);
  uint8_t data[32];
  bool ok = false;
  if (strcmp(bus, "sda_low") != 0 && strcmp(bus, "scl_low") != 0) {
    if (!i2cOpen(c, sda, scl, (uint32_t)khz, bus)) {
      r.fail("E_INTERNAL", "I2C driver failed to start")["reason"] = "i2c_begin";
      return;
    }
    uint8_t rg = (uint8_t)reg;
    ok = c.hal().i2cTransfer((uint8_t)addr, &rg, 1, data, (size_t)len) == 0;
  }
  JsonObject o = r.res();
  o["bus"] = bus;
  if (ok) {
    JsonArray d = o["data"].to<JsonArray>();
    char h[5];
    for (long i = 0; i < len; i++) {
      hexStr(h, data[i]);
      d.add(h);
    }
  } else {
    o["data"] = nullptr;  // no answer is a result, not an error
  }
}

void oledBlank(Core& c, int sda, int scl, uint8_t addr) {
  if (!i2cOpen(c, sda, scl, 100, "ok")) return;
  Ssd1306 d(c.hal(), addr, 128, 64);
  d.command(0xAE);  // display off
  c.hal().i2cEnd();
}

void cmdOledPattern(Core& c, JsonObjectConst q, Reply& r) {
  static const char* const kPatterns[] = {"border-and-text", "checker", "blank"};
  int sda, scl, pattern;
  long khz, width, height, hold;
  std::vector<uint8_t> addrs;
  if (!busArgs(c, q, r, &sda, &scl, &khz, false)) return;
  if (!argAddrList(r, q, "addresses", 8, &addrs)) return;
  if (!argInt(r, q, "width", false, 64, 128, 128, &width)) return;
  if (width != 64 && width != 128) {
    r.failParam("width", "value");
    return;
  }
  if (!argInt(r, q, "height", false, 32, 64, 64, &height)) return;
  if (height != 32 && height != 64) {
    r.failParam("height", "value");
    return;
  }
  if (!argEnum(r, q, "pattern", false, kPatterns, 3, 0, &pattern)) return;
  if (!argInt(r, q, "hold_ms", false, 0, 60000, 0, &hold)) return;
  const char* bus = i2cBusCheck(c, sda, scl);
  std::vector<uint8_t> found;
  bool drawn = false;
  if (strcmp(bus, "sda_low") != 0 && strcmp(bus, "scl_low") != 0) {
    if (!i2cOpen(c, sda, scl, 100, bus)) {
      r.fail("E_INTERNAL", "I2C driver failed to start")["reason"] = "i2c_begin";
      return;
    }
    for (uint8_t a : addrs)
      if (c.hal().i2cProbe(a) == 0) found.push_back(a);
    if (!found.empty()) {
      Ssd1306* d = new Ssd1306(c.hal(), found[0], (int)width, (int)height);
      d->clear();
      if (pattern == 0) {
        d->rect(0, 0, (int)width, (int)height);
        int scale = height >= 64 ? 2 : 1;
        const char* t = "IGOR";
        int tw = d->textWidth(t, scale);
        d->text(((int)width - tw) / 2, ((int)height - 11 * scale) / 2, t, scale);
      } else if (pattern == 1) {
        d->checker(8);
      }
      drawn = d->init() && d->flush();
      delete d;
    }
  }
  JsonObject o = r.res();
  o["bus"] = bus;
  addrArray(o["found"].to<JsonArray>(), found);
  char h[5];
  if (found.empty()) {
    o["address"] = nullptr;
  } else {
    hexStr(h, found[0]);
    o["address"] = h;
  }
  o["drawn"] = drawn;
  if (drawn && hold > 0) c.setOledTimer(sda, scl, found[0], (uint32_t)hold);
}

}  // namespace igor
