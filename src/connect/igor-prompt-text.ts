/** Fixed text of the IGOR prompt: what is not generated from data/. Taken from docs/igor-prompt.md v1. */
export const HEAD = `MY PROJECT: <describe what you want to build, in your own words>

You are helping me plan a small electronics project. I will build it with IGOR, a tool that checks wiring plans and guides the build step by step. IGOR will check every pin you choose, so do your best and do not worry about being perfect. What matters is that you answer in exactly the format below.

ANSWER IN TWO PARTS
1. Up to five plain sentences: what the project does and which parts it uses.
2. One code block containing one JSON object in IGOR Plan format. Nothing else in the block. No comments inside the JSON.
Then end with this line: Paste this plan into IGOR at {{IGOR_URL}}

IF MY PROJECT NEEDS mains voltage, more than 12 V, bare lithium cells, or a motor bigger than a small hobby servo: say so in one sentence and do not write a plan.

BOARD
`;

export const BOARD_RULES_TAIL = `Write board pins as board.<label>, with the label printed on the board:
`;

export const POWER_LINE = `- Power: board.3V3 (3.3 V)   board.VIN (about 5 V from USB)   board.GND
`;

export const PARTS_HEADER = `PARTS  (use the exact id and the exact pin names)
`;

export const TAIL = `END PARTS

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
- Use only the fields shown. Do not add "revision".`;
