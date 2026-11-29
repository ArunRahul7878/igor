#!/usr/bin/env bash
# Builds and runs the firmware's native tests with plain g++ (no PlatformIO needed).
# The same tests run under PlatformIO with: pio test -d firmware -e native
# Needs ArduinoJson 7 headers: from PlatformIO's library folders, or ARDUINOJSON_SRC=<path to src>.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FW="$ROOT/firmware"
AJ="${ARDUINOJSON_SRC:-}"
if [ -z "$AJ" ]; then
  for cand in "$FW/.pio/libdeps/native/ArduinoJson/src" "$HOME/.platformio/lib/ArduinoJson/src"; do
    if [ -f "$cand/ArduinoJson.h" ]; then AJ="$cand"; break; fi
  done
fi
if [ -z "$AJ" ] || [ ! -f "$AJ/ArduinoJson.h" ]; then
  echo "ArduinoJson 7 not found. Run: pio pkg install -d firmware -e native   (or set ARDUINOJSON_SRC)" >&2
  exit 2
fi
OUT="$FW/.build-native"
mkdir -p "$OUT"
CXX="${CXX:-g++}"
"$CXX" -std=c++17 -O1 -g -Wall -Wextra -Werror -Wno-unused-parameter \
  -I"$FW/lib/igor_core" -I"$AJ" \
  "$FW"/lib/igor_core/*.cpp "$FW"/test/test_native/*.cpp \
  -o "$OUT/igor_native_tests"
IGOR_TRANSCRIPT_OUT="${IGOR_TRANSCRIPT_OUT-$FW/test/transcript.generated.json}" "$OUT/igor_native_tests"
