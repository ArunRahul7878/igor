// Argument validation helpers. Every failure becomes E_BAD_PARAM with detail.param and detail.reason.
#pragma once
#include <ArduinoJson.h>
#include <math.h>
#include <string.h>

#include "core.h"

namespace igor {

// Integer in [lo, hi]. Missing: default (or error when required). Floats with a fraction are a type error.
inline bool argInt(Reply& r, JsonObjectConst q, const char* name, bool required, long lo, long hi, long def, long* out) {
  JsonVariantConst v = q[name];
  if (v.isNull()) {
    if (required) {
      r.failParam(name, "missing");
      return false;
    }
    *out = def;
    return true;
  }
  if (!v.is<long long>() || v.is<bool>()) {
    r.failParam(name, "type");
    return false;
  }
  long long x = v.as<long long>();
  if (x < lo || x > hi) {
    JsonObject d = r.failParam(name, "range");
    d["min"] = lo;
    d["max"] = hi;
    return false;
  }
  *out = (long)x;
  return true;
}

// String option. Returns the index into opts.
inline bool argEnum(Reply& r, JsonObjectConst q, const char* name, bool required, const char* const* opts, int n, int def, int* out) {
  JsonVariantConst v = q[name];
  if (v.isNull()) {
    if (required) {
      r.failParam(name, "missing");
      return false;
    }
    *out = def;
    return true;
  }
  if (!v.is<const char*>()) {
    r.failParam(name, "type");
    return false;
  }
  const char* s = v.as<const char*>();
  for (int i = 0; i < n; i++) {
    if (strcmp(s, opts[i]) == 0) {
      *out = i;
      return true;
    }
  }
  r.failParam(name, "value");
  return false;
}

inline bool argBool(Reply& r, JsonObjectConst q, const char* name, bool def, bool* out) {
  JsonVariantConst v = q[name];
  if (v.isNull()) {
    *out = def;
    return true;
  }
  if (!v.is<bool>()) {
    r.failParam(name, "type");
    return false;
  }
  *out = v.as<bool>();
  return true;
}

// "0x.." hex string, value in [0, max].
inline bool parseHex(const char* s, long max, long* out) {
  if (s == nullptr || strlen(s) < 3 || strlen(s) > 6 || s[0] != '0' || (s[1] != 'x' && s[1] != 'X')) return false;
  long v = 0;
  for (const char* p = s + 2; *p; p++) {
    char c = *p;
    int d;
    if (c >= '0' && c <= '9') d = c - '0';
    else if (c >= 'a' && c <= 'f') d = c - 'a' + 10;
    else if (c >= 'A' && c <= 'F') d = c - 'A' + 10;
    else return false;
    v = v * 16 + d;
  }
  if (v > max) return false;
  *out = v;
  return true;
}

inline bool argHex(Reply& r, JsonObjectConst q, const char* name, bool required, long max, long def, long* out) {
  JsonVariantConst v = q[name];
  if (v.isNull()) {
    if (required) {
      r.failParam(name, "missing");
      return false;
    }
    *out = def;
    return true;
  }
  if (!v.is<const char*>()) {
    r.failParam(name, "type");
    return false;
  }
  if (!parseHex(v.as<const char*>(), max, out)) {
    r.failParam(name, "value");
    return false;
  }
  return true;
}

// Array of 7-bit "0x.." addresses, 1..maxN entries, no duplicates.
inline bool argAddrList(Reply& r, JsonObjectConst q, const char* name, int maxN, std::vector<uint8_t>* out) {
  JsonVariantConst v = q[name];
  if (v.isNull()) {
    r.failParam(name, "missing");
    return false;
  }
  if (!v.is<JsonArrayConst>()) {
    r.failParam(name, "type");
    return false;
  }
  JsonArrayConst a = v.as<JsonArrayConst>();
  if (a.size() < 1 || (int)a.size() > maxN) {
    r.failParam(name, "range");
    return false;
  }
  for (JsonVariantConst e : a) {
    long x;
    if (!e.is<const char*>() || !parseHex(e.as<const char*>(), 0x7F, &x)) {
      r.failParam(name, "value");
      return false;
    }
    for (uint8_t y : *out)
      if (y == x) {
        r.failParam(name, "duplicate");
        return false;
      }
    out->push_back((uint8_t)x);
  }
  return true;
}

inline void hexStr(char* buf, unsigned v) {
  static const char* h = "0123456789abcdef";  // lower case, as the bridge sends (B-06)
  buf[0] = '0';
  buf[1] = 'x';
  buf[2] = h[(v >> 4) & 15];
  buf[3] = h[v & 15];
  buf[4] = 0;
}

// Rounds to one decimal place and stores it as a JSON number with exactly that precision.
inline double round1(double x) { return floor(x * 10.0 + 0.5) / 10.0; }

}  // namespace igor
