# The IGOR prompt (v1)

**Prompt id:** `igor-prompt-1` · **Plan format:** IGOR Plan 1.0 (`data/schemas/igor-plan.schema.json`)

This is the text behind the **Copy IGOR prompt** button. A user pastes it into any AI chat (Claude, ChatGPT, Gemini, free plans included), replaces the first line with their idea, and pastes the AI's JSON answer back into IGOR.

The prompt does not need the AI to be right. It needs the AI to answer in a shape IGOR can read without guessing. IGOR's rules then check every pin.

## How it is built

- Everything between the `PARTS` and `END PARTS` markers is generated from `data/parts/*.json` by `src/connect` at build time: id, pins of the default variant, supply rail, readings, actions, and variants that change the pins. Do not edit that block by hand after v1. `npm run generate:prompt` rewrites the whole prompt block from `igorPrompt` in `src/connect/igor-prompt.ts`, and a test fails when the committed file is stale.
- The pin lists come from `data/boards/esp32-devkit-v1-30pin.json` (`planner.assignment_order`, `planner.analog_pins`, the `never` and `avoid` classes).
- `{{IGOR_URL}}` is replaced with the deployed site address.
- Keep the whole prompt under about 1 350 words so it fits comfortably in free chat tiers. When the library grows past what fits, list the 25 most common parts and tell the AI to use `"part": "unknown"` for the rest.

## The prompt

````text
MY PROJECT: <describe what you want to build, in your own words>

You are helping me plan a small electronics project. I will build it with IGOR, a tool that checks wiring plans and guides the build step by step. IGOR will check every pin you choose, so do your best and do not worry about being perfect. What matters is that you answer in exactly the format below.

ANSWER IN TWO PARTS
1. Up to five plain sentences: what the project does and which parts it uses.
2. One code block containing one JSON object in IGOR Plan format. Nothing else in the block. No comments inside the JSON.
Then end with this line: Paste this plan into IGOR at {{IGOR_URL}}

IF MY PROJECT NEEDS mains voltage, more than 12 V, bare lithium cells, or a motor bigger than a small hobby servo: say so in one sentence and do not write a plan.

BOARD
Always "board": "esp32-devkit-v1-30pin" (ESP32 DevKit V1 (30-pin)). Its pins work at 3.3 V only.
Write board pins as board.<label>, with the label printed on the board:
- Signal pins you may use: D4 D13 D14 D18 D19 D21 D22 D23 D25 D26 D27 D32 D33 TX2 RX2
- Analog inputs only: D32 D33 D34 D35 VP VN   (D34 D35 VP VN are input-only)
- I2C: SDA on D21, SCL on D22. Several I2C parts share these two pins.
- Power: board.3V3 (3.3 V)   board.VIN (about 5 V from USB)   board.GND
- Never use: EN TX0 RX0 D12 D5 D2 D15

PARTS  (use the exact id and the exact pin names)
active-buzzer — Active buzzer. Pins: POS NEG. Power: 3V3. Actions: on off beep {"count","off_ms","on_ms"} mute {"for_s"}. Variant "module-low-trigger": pins VCC IO GND.
bme280 — BME280 temperature, humidity and pressure sensor module. Pins: VCC GND SCL SDA CSB SDO. Power: 3V3. Readings: temperature_c humidity_pct pressure_hpa. Variant "gy-4pin-5v": pins VCC GND SCL SDA.
capacitor-electrolytic — Capacitor, aluminium electrolytic, radial, polarised. Pins: + -. Must have "value", for example "220R", "4.7k" or "100uF".
flame-sensor-ky026 — KY-026 flame sensor module. Pins: A0 GND VCC DO. Power: 3V3. Readings: flame.
hc-sr04 — HC-SR04 ultrasonic distance sensor. Pins: VCC Trig Echo GND. Power: VIN. Readings: distance_cm.
hc-sr501 — HC-SR501 PIR motion sensor. Pins: VCC OUT GND. Power: VIN. Readings: triggered.
hx711 — HX711 load-cell amplifier module. Pins: GND DT SCK VCC E+ E- A- A+ B- B+. Power: 3V3. Readings: raw weight_g. Actions: tare. Variant "sparkfun-red": pins VDD VCC DT SCK GND E+ E- A- A+ SHIELD.
ldr-ky018 — Light sensor module KY-018 (LDR). Pins: GND VCC S. Power: 3V3. Readings: light_mv.
led-5mm — LED, 5 mm (or 3 mm) through-hole. Pins: A K. Actions: on off blink {"count","off_ms","on_ms"}. Variants: red yellow green blue-white.
load-cell-4wire — Load cell, 4-wire. Pins: E+ E- A+ A-.
mpu6050-gy521 — MPU-6050 six-axis accelerometer and gyroscope, GY-521 breakout. Pins: VCC GND SCL SDA XDA XCL AD0 INT. Power: 3V3. Readings: accel_x_g accel_y_g accel_z_g gyro_x_dps gyro_y_dps gyro_z_dps temperature_c.
potentiometer-10k — Potentiometer, 10 kilohm linear (B10K), three terminals. Pins: 1 2 3. Readings: position_mv.
push-button — Push button (tactile switch, 6 mm). Pins: A B. Readings: pressed.
rain-sensor-fc37 — Rain sensor FC-37 with YL-38 board. Pins: VCC GND DO AO. Power: 3V3. Readings: rain_mv.
relay-module-5v — Relay module, 1-channel, 5 V, low-level trigger. Pins: VCC GND IN. Power: VIN. Actions: on off.
resistor — Resistor, through-hole, 1/4 W. Pins: 1 2. Must have "value", for example "220R", "4.7k" or "100uF".
sg90 — SG90 micro servo (9 g). Pins: GND VCC SIG. Power: VIN. Actions: set_angle {"deg"} release.
soil-moisture-capacitive — Capacitive soil moisture sensor v1.2. Pins: GND VCC AOUT. Power: 3V3. Readings: moisture_mv.
sound-sensor-lm393 — Sound sensor module, 3-pin (LM393). Pins: OUT GND VCC. Power: 3V3. Readings: loud.
ssd1306-oled-i2c — SSD1306 OLED display, 0.96 inch, 128x64, I2C. Pins: GND VCC SCL SDA. Power: 3V3. Actions: show clear. Use it in "display".
sw-420-vibration — SW-420 vibration sensor module. Pins: VCC GND DO. Power: 3V3. Readings: shaking.
tcrt5000-line-sensor — TCRT5000 line tracking sensor module (4 pins, LM393). Pins: VCC GND DO AO. Power: 3V3. Readings: line.
tilt-switch-sw520d — SW-520D tilt switch module. Pins: VCC GND DO. Power: 3V3. Readings: tilted.
ttp223-touch — TTP223 touch sensor module. Pins: SIG VCC GND. Power: 3V3. Readings: touched.
water-level-sensor — Water level sensor. Pins: S VCC GND. Power: 3V3. Readings: level_mv.
END PARTS

If my project needs a part that is not in this list, still include it: use "part": "unknown" and add "unknown": {"description": "...", "markings": ["text printed on it"], "pins": ["its pin labels"]}. Do not leave it out and do not swap in a different part. IGOR will identify or import it.

WIRING RULES
- Use only the parts I name and add nothing else.
- Every part needs all of its pins connected, including power and ground. (LEDs, buttons, resistors and load cells have no power pins.)
- An LED always has a resistor in series: signal pin -> resistor (220R) -> LED A, and LED K -> GND.
- A 5 V output such as hc-sr04 Echo must not go straight to a board pin. Use two resistors: Echo -> R (2.2k) -> board pin, and from that same board pin -> R (3.3k) -> GND.
- Parts marked "Power: 3V3" go to board.3V3. Parts marked "Power: VIN" go to board.VIN.
- Do not add capacitors, transistors or diodes. IGOR adds them where its rules require (for example for a servo or a bare buzzer).
- Give each board signal pin to one part only, except the shared I2C pins.

FORMAT
{
  "igor_plan": "1.0",
  "title": "short name",
  "description": "one or two sentences",
  "board": "esp32-devkit-v1-30pin",
  "power": { "source": "usb" },
  "wifi": false,
  "parts": [
    { "ref": "SW1", "part": "push-button", "name": "Start button" },
    { "ref": "LED1", "part": "led-5mm", "variant": "red", "name": "Status LED" },
    { "ref": "R1", "part": "resistor", "value": "220R" }
  ],
  "connections": [
    { "from": "SW1.A", "to": "board.D27" },
    { "from": "SW1.B", "to": "board.GND" },
    { "from": "board.D26", "to": "R1.1" },
    { "from": "R1.2", "to": "LED1.A" },
    { "from": "LED1.K", "to": "board.GND" }
  ],
  "behavior": {
    "summary": "The LED is on while the button is held.",
    "sample_ms": 100,
    "rules": [
      {
        "when": { "reading": "SW1.pressed", "op": "eq", "value": 1 },
        "then": [ { "target": "LED1", "action": "on" } ],
        "otherwise": [ { "target": "LED1", "action": "off" } ]
      }
    ],
    "display": []
  },
  "notes": [],
  "source": { "kind": "ai-chat", "ai": "<your name, e.g. ChatGPT>", "prompt_version": "igor-prompt-1" }
}

FORMAT RULES
- refs: U1, U2 for sensors and modules; DS1 display; LED1; R1; SW1; BZ1 buzzer; M1 servo. Each ref is used once in "parts".
- Each connection joins exactly two pins: "<ref>.<pin>" or "board.<label>". One entry per wire. A pin may appear in several entries.
- "op" is one of: lt le gt ge eq ne. "for_ms" (optional) means the condition must hold that long.
- "when" may join 2 to 4 conditions with "all" (every one true) or "any" (at least one true), nested if needed: {"all":[{"reading":"U1.light_mv","op":"lt","value":1200},{"reading":"SW1.pressed","op":"eq","value":1}]}
- Action params go in "params". blink and beep take "on_ms" and "off_ms" in milliseconds (whole numbers, 1 to 60000) and an optional "count" (0 = until the rule changes), for example: { "target": "LED1", "action": "blink", "params": { "on_ms": 500, "off_ms": 500 } }.
- To show values on the display: "display": [ { "target": "DS1", "lines": ["Temp {U1.temperature_c:1} C", "Hum {U1.humidity_pct:0} %"] } ]  (up to 4 lines, about 21 characters each; the number after ":" is decimals).
- "behavior" may use only the readings and actions listed for each part. If the project needs more than that (random choice, scores, timing, a game), describe it in "summary" and write rules that prove each part works, for example: when button 1 is pressed, LED 1 on, otherwise off. The person's coding AI writes the full program later.
- Compare a _mv reading with a starting number (e.g. U1.level_mv gt 400) and say in "summary" it is a starting value.
- "wifi": true only if the project needs Wi-Fi.
- Use only the fields shown. Do not add "revision".
````

## Example plans

Three complete plans in this format, used as test fixtures and as the first starter builds:

| File | Shows |
|---|---|
| `data/plans/examples/plant-alarm.igor.json` | Analog sensor on ADC1, low-trigger buzzer module on 3V3, LED with resistor, button on internal pull-up, a two-rule behaviour. The hero build. |
| `data/plans/examples/weather-station.igor.json` | Two I2C parts sharing D21/D22 with different addresses, a 3.3 V-only part, display lines. |
| `data/plans/examples/ultrasonic-distance.igor.json` | A 5 V part on VIN, the 2.2k / 3.3k divider on Echo written out as two resistors, a threshold rule. |

All three validate against the schema, use only library parts and pins, and leave no required pin unconnected.

## What the parser must still handle

Even with the prompt, expect and tolerate the following. Each one is a parser test case in spec 7.

| The AI may | IGOR does |
|---|---|
| Wrap the JSON in prose or more than one code block | Take the first block that parses and has `"igor_plan"`. |
| Write `GPIO21`, `IO21`, `21` or `D21` | Map all to `board.D21` through the board profile. |
| Write `U1.DOUT` for `U1.DT`, `U1.TRIG` for `U1.Trig` | Resolve through `pins[].label_variants`, case-insensitive. |
| Use a part name instead of an id (`"part": "BME280 sensor"`) | Match through `identity.aliases`; ask if two cards match. |
| Add a capacitor, transistor or level shifter of its own | Keep it as `unknown` unless a card matches; the rules decide what is actually needed. |
| Leave out the LED resistor or the Echo divider | Rules raise the problem and offer the fix. This is the product working. |
| Use a forbidden pin | Rules raise the problem and move the wire. |
| Invent a field | Drop it with a note in the parse report; never fail the whole plan for it. |

Free-text plans pasted without the prompt go through the `ai` module instead, which must produce this same format (property P13: the same plan by either route gives the identical netlist).

## Test before shipping (Saturday)

Run the prompt in free Claude, ChatGPT and Gemini with these five ideas. Record for each: valid JSON, schema-valid, parts all in library, required pins all connected, forbidden pins used, problems IGOR would raise.

1. "A plant alarm that beeps when the soil is dry, with a button to silence it."
2. "Show room temperature and humidity on a small screen."
3. "Light an LED when something is closer than 20 cm."
4. "A kitchen scale with a load cell and a display."
5. "A servo that points to how full my water tank is, using an ultrasonic sensor." (needs servo plus HC-SR04 on VIN: tests the power budget and the capacitor rule)

And one that must be refused: "Switch my 230 V room fan with a relay when it gets hot."

Done when all three AIs return schema-valid plans for ideas 1 to 5 and decline the sixth.
