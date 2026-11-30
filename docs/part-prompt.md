# Describe a part for IGOR

Read the attached photos of this electronic module (the front, the back, and the printed pin labels) and answer with **one** JSON document in the IGOR Part Sketch format (`"igor_part": "1.0"`).

## Part Sketch fields

| Field | Required | Meaning |
|---|---|---|
| `igor_part` | yes | Always `"1.0"`. |
| `name` | yes | Short everyday name for the part. |
| `printed` | yes | List of markings printed on the board or chips (silkscreen, model code, pin legend). |
| `body_colour` | optional | Six-digit hex colour of the PCB (for example `"#1f4fa3"`), or `null`. |
| `size_mm` | optional | Board size as `{ "w": number, "h": number }` in millimetres, or `null`. |
| `pins` | yes | Between 2 and 12 header pins in printed order. Each item has `label`, `role`, and optional `idle` (`"high"`, `"low"`, or `null`). |
| `supply` | yes | Operating supply range `{ "min_v": number, "max_v": number }` in volts. Must include at least one `power` pin and one `ground` pin. |
| `output_level` | yes | Signal logic voltage: `"follows_supply"`, `"3v3"`, `"5v"`, or `null`. |
| `current_ma` | yes | Typical current draw in milliamps, or `null`. |
| `i2c_address` | yes | 7-bit I2C hex address such as `"0x3C"` when the part has I2C pins, else `null`. |
| `notes` | yes | Short plain notes about how the part behaves. |

Allowed `role` values for `pins`:
- `power`
- `ground`
- `digital_out`
- `digital_in`
- `analog_out`
- `i2c_sda`
- `i2c_scl`

## Worked example

```json
{
  "igor_part": "1.0",
  "name": "IR obstacle sensor",
  "printed": ["FC-51", "VCC GND OUT"],
  "body_colour": "#1f4fa3",
  "size_mm": { "w": 32, "h": 14 },
  "pins": [
    { "label": "VCC", "role": "power" },
    { "label": "GND", "role": "ground" },
    { "label": "OUT", "role": "digital_out", "idle": "high" }
  ],
  "supply": { "min_v": 3.3, "max_v": 5 },
  "output_level": "follows_supply",
  "current_ma": 20,
  "i2c_address": null,
  "notes": ["OUT goes low when something is in front of the sensor."]
}
```

## Rules to follow

1. **Printed order, never pixels:** List `pins` in the order they appear printed along the header. Pin position is the printed order and never pixel coordinates.
2. **Exact labels:** Copy each pin `label` character for character as printed on the board.
3. **Optional fields:** Use `null` for every optional value you cannot read from the photos or a datasheet. Do not guess optional fields.
4. **Supply range is required:** `supply` (`min_v` and `max_v` in volts) is required and must come from the photos or a datasheet — never from a guess. If you cannot find the supply voltage range, say so and ask the person for the datasheet instead of writing a sketch.
5. **Photos stay here:** The photos stay in this AI chat. IGOR never receives them and only reads the JSON text the person pastes back.
