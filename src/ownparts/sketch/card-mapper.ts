/**
 * Card_Mapper (spec own-parts, Requirement 5).
 * Pure, total, deterministic: turns a checked Part_Sketch into a schema-valid,
 * `imported` IGORPartCard. Never reads trust claims or abs_max_v from sketch text.
 */
import type { IGORPartCard, Interface, Pin } from "../../parts";
import type { IGORPartSketch as PartSketch } from "../../parts/generated/part-sketch";
import { assignPinIds } from "./pin-id";

/** Fixed cushion (volts) added to stated `supply.max_v` to derive `abs_max_v`. */
export const ABS_MAX_MARGIN_V = 0.3;

export const DEFAULT_OWN_PART_COLOUR = "#1f4fa3";

const HEX_COLOUR_RE = /^#[0-9a-fA-F]{6}$/;
const BODY_COLOUR_NOTE_RE = /^Body colour:\s*(#[0-9a-fA-F]{6})$/i;

const RECOGNISED_COLOUR_WORDS: Readonly<Record<string, string>> = {
  purple: "#5b3a8c",
  green: "#236b3f",
  red: "#9b2c2c",
  black: "#242830",
};

const DEFAULT_SUMMARY =
  "Drafted from a person's photos and an AI's reading. Not yet hand-checked.";

export interface MapCardInput {
  sketch: PartSketch;
  /** ISO date string (YYYY-MM-DD), supplied by the caller so this module never reads the clock. */
  draftedOn: string;
  /** Built-in (or already-taken) card ids to avoid colliding with. */
  takenIds?: ReadonlySet<string>;
}

type SketchRole = PartSketch["pins"][number]["role"];

interface RoleMapping {
  role: Pin["role"];
  direction: Pin["direction"];
  connects_to: "board";
}

// "unused" (added 4 December 2026 for part cards carried in links): a pin that is left unconnected. It becomes an
// `nc` pin with `required` false, keeps its place in the printed order, carries no electrical role, and a plan that
// wires it is refused (src/render/plan-verdict.ts). The part prompt does not offer it.

const ROLE_TABLE: Readonly<Record<SketchRole, RoleMapping>> = {
  power: { role: "power", direction: "power", connects_to: "board" },
  ground: { role: "ground", direction: "power", connects_to: "board" },
  digital_out: { role: "digital-out", direction: "out", connects_to: "board" },
  digital_in: { role: "digital-in", direction: "in", connects_to: "board" },
  analog_out: { role: "analog-out", direction: "out", connects_to: "board" },
  i2c_sda: { role: "i2c-sda", direction: "bidir", connects_to: "board" },
  i2c_scl: { role: "i2c-scl", direction: "in", connects_to: "board" },
  unused: { role: "nc", direction: "passive", connects_to: "board" },
};

function foldId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function clampBase(base: string, reserve: number): string {
  const limit = Math.max(1, 64 - reserve);
  const sliced = base.slice(0, limit).replace(/-+$/g, "");
  return sliced || "part";
}

function deriveCardId(name: string, takenIds: ReadonlySet<string>): string {
  const folded = foldId(name);
  if (folded !== "") {
    const plain = clampBase(folded, 0);
    if (!takenIds.has(plain)) return plain;
  }
  const base = folded || "part";
  const ownFirst = `${clampBase(base, 4)}-own`;
  if (!takenIds.has(ownFirst)) return ownFirst;
  let n = 2;
  while (true) {
    const suffix = `-own-${n}`;
    const candidate = `${clampBase(base, suffix.length)}${suffix}`;
    if (!takenIds.has(candidate)) return candidate;
    n += 1;
  }
}

function selectCategory(pins: readonly PartSketch["pins"][number][]): "sensor" | "actuator" {
  const hasReadingSignal = pins.some(
    (p) =>
      p.role === "digital_out" ||
      p.role === "analog_out" ||
      p.role === "i2c_sda" ||
      p.role === "i2c_scl",
  );
  if (hasReadingSignal) return "sensor";
  const hasDigitalIn = pins.some((p) => p.role === "digital_in");
  return hasDigitalIn ? "actuator" : "sensor";
}

function selectInterface(sketch: PartSketch, maxV: number): Interface {
  const hasSda = sketch.pins.some((p) => p.role === "i2c_sda");
  const hasScl = sketch.pins.some((p) => p.role === "i2c_scl");
  if (hasSda && hasScl && sketch.i2c_address !== null) {
    const addr = `0x${sketch.i2c_address.slice(2).toUpperCase()}`;
    return {
      type: "i2c",
      addresses: [addr],
      default_address: addr,
      id_register: null,
      pullups_onboard: { present: "varies" },
    };
  }

  const digitalPin = sketch.pins.find((p) => p.role === "digital_out" || p.role === "digital_in");
  if (digitalPin !== undefined) {
    const active_level: "high" | "low" = digitalPin.idle === "high" ? "low" : "high";
    return {
      type: "digital",
      output_type: "push-pull",
      active_level,
    };
  }

  const hasAnalog = sketch.pins.some((p) => p.role === "analog_out");
  if (hasAnalog) {
    return {
      type: "analog",
      out_min_v: 0,
      out_max_v: maxV,
      out_max_v_at_5v: null,
    };
  }

  return {
    type: "digital",
    output_type: "push-pull",
    active_level: "n/a",
  };
}

function dedupeStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (raw === "" || seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
  }
  return out;
}

function deriveOwnRuntimeAndCode(
  pins: readonly Pin[],
  iface: Interface,
): { runtime: IGORPartCard["runtime"]; code?: IGORPartCard["code"] } {
  const signalPins = pins.filter((p) => p.role !== "power" && p.role !== "ground" && p.role !== "nc");
  if (signalPins.length !== 1) {
    return { runtime: { driver: "none", readings: [], actions: [] } };
  }

  const sig = signalPins[0];
  if (sig.role === "digital-out") {
    const activeLevel =
      iface.type === "digital" && iface.active_level === "low" ? "low" : "high";
    return {
      runtime: {
        driver: "digital-in",
        readings: [
          {
            id: "active",
            unit: "bool",
            description: `1 while ${sig.label} is at its active level (${activeLevel}), 0 otherwise.`,
            calibration: "none",
          },
        ],
        actions: [],
      },
      code: {
        library: null,
        snippet: {
          globals: `const int {{ref}}_pin = {{pin.${sig.id}}};`,
          setup: "pinMode({{ref}}_pin, INPUT);",
          loop: `int active = digitalRead({{ref}}_pin) == ${activeLevel === "low" ? "LOW" : "HIGH"} ? 1 : 0;\nSerial.println(active);\ndelay(200);`,
        },
      },
    };
  }

  if (sig.role === "analog-out") {
    return {
      runtime: {
        driver: "adc",
        readings: [
          {
            id: "level_mv",
            unit: "mV",
            description: `Voltage on ${sig.label}, in millivolts.`,
            calibration: "none",
          },
        ],
        actions: [],
      },
      code: {
        library: null,
        snippet: {
          globals: `const int {{ref}}_pin = {{pin.${sig.id}}};`,
          setup: "analogSetPinAttenuation({{ref}}_pin, ADC_11db);",
          loop: "int mv = analogReadMilliVolts({{ref}}_pin);\nSerial.println(mv);\ndelay(200);",
        },
      },
    };
  }

  if (sig.role === "digital-in") {
    const activeLevel =
      iface.type === "digital" && iface.active_level === "low" ? "low" : "high";
    const activeToken = activeLevel === "low" ? "LOW" : "HIGH";
    const idleToken = activeLevel === "low" ? "HIGH" : "LOW";
    return {
      runtime: {
        driver: "digital-out",
        readings: [],
        actions: [
          { id: "on", description: "Turn on." },
          { id: "off", description: "Turn off." },
        ],
      },
      code: {
        library: null,
        snippet: {
          globals: `const int {{ref}}_pin = {{pin.${sig.id}}};`,
          // The off level before and after pinMode: before, so a part that is on at LOW does not switch on at power-up;
          // after, because ESP32 cores 3.x and later ignore a write to a pin that is not an output yet.
          setup: `digitalWrite({{ref}}_pin, ${idleToken});\npinMode({{ref}}_pin, OUTPUT);\ndigitalWrite({{ref}}_pin, ${idleToken});`,
          loop: `digitalWrite({{ref}}_pin, ${activeToken});\ndelay(500);\ndigitalWrite({{ref}}_pin, ${idleToken});\ndelay(500);`,
        },
      },
    };
  }

  return { runtime: { driver: "none", readings: [], actions: [] } };
}

/**
 * Upgrades an Own_Card saved before Amendment 1 (when `runtime.driver` was
 * always `"none"` and 3.3–5 V parts recommended `"5V"`) so single-signal
 * sensors and actuators gain their runtime driver, reading/actions, code
 * snippet, and 3V3 rail preference without needing to be re-added.
 * Idempotent and leaves built-in or already-migrated cards untouched.
 */
export function migrateOwnCard(card: IGORPartCard): IGORPartCard {
  if (card.trust.origin !== "user-import") return card;

  let next = card;
  const sup = next.electrical.supply;
  if (
    sup !== null &&
    sup.min_v <= 3.3 &&
    sup.max_v >= 3.3 &&
    sup.recommended_rail === "5V"
  ) {
    next = {
      ...next,
      electrical: {
        ...next.electrical,
        supply: {
          ...sup,
          recommended_rail: "3V3",
        },
      },
    };
  }

  if (
    next.runtime.driver === "none" &&
    next.runtime.readings.length === 0 &&
    next.runtime.actions.length === 0
  ) {
    const { runtime, code } = deriveOwnRuntimeAndCode(next.pins, next.interface);
    if (runtime.driver !== "none") {
      next = {
        ...next,
        runtime,
        ...(next.code == null && code !== undefined ? { code } : {}),
      };
    }
  }

  return next;
}

/**
 * Extracts the display body colour carried on an Own_Card (or falls back to
 * IGOR's default module colour). Pure helper shared by UI and sheets.
 */
export function bodyColourOfCard(card: IGORPartCard): string {
  for (const note of card.notes ?? []) {
    const m = BODY_COLOUR_NOTE_RE.exec(note.trim());
    if (m !== null) return m[1];
  }
  const summaryLower = card.identity.summary.toLowerCase();
  for (const [word, hex] of Object.entries(RECOGNISED_COLOUR_WORDS)) {
    if (new RegExp(`\\b${word}\\b`).test(summaryLower)) return hex;
  }
  return DEFAULT_OWN_PART_COLOUR;
}

/**
 * Maps a checked Part_Sketch into a schema-valid, `imported` IGORPartCard.
 * Caller must pass a sketch that already passed `checkSketch`.
 */
export function mapSketchToCard(input: MapCardInput): IGORPartCard {
  const { sketch, draftedOn, takenIds = new Set<string>() } = input;
  const supply = sketch.supply;
  if (
    supply === null ||
    typeof supply.min_v !== "number" ||
    typeof supply.max_v !== "number" ||
    !Number.isFinite(supply.min_v) ||
    !Number.isFinite(supply.max_v)
  ) {
    throw new Error("mapSketchToCard requires a sketch with a checked supply range");
  }

  const minV = supply.min_v;
  const maxV = supply.max_v;
  const typV = (minV + maxV) / 2;
  const absMaxV = maxV + ABS_MAX_MARGIN_V;
  // Prefer 3V3 whenever 3.3 V falls within the stated operating range (matching built-in
  // 3.3–5 V modules such as soil-moisture-capacitive and active-buzzer module-low-trigger),
  // avoiding USB VIN's 5.25 V ceiling and keeping outputs within the ESP32's 3.3 V GPIO range.
  const recommendedRail: "3V3" | "5V" = minV <= 3.3 && maxV >= 3.3 ? "3V3" : "5V";

  const id = deriveCardId(sketch.name, takenIds);
  const pinIds = assignPinIds(sketch.pins.map((p) => p.label));
  const pins = sketch.pins.map((pin, idx): Pin => {
    const mapped = ROLE_TABLE[pin.role];
    return {
      id: pinIds[idx],
      label: pin.label,
      role: mapped.role,
      direction: mapped.direction,
      connects_to: mapped.connects_to,
      required: mapped.role !== "nc",
    };
  }) as IGORPartCard["pins"];

  const rawColour = typeof sketch.body_colour === "string" ? sketch.body_colour.trim() : null;
  const colourWord =
    rawColour !== null && rawColour.toLowerCase() in RECOGNISED_COLOUR_WORDS
      ? rawColour.toLowerCase()
      : null;

  const baseSummary =
    sketch.notes.length > 0 && sketch.notes[0].trim() !== "" ? sketch.notes[0] : DEFAULT_SUMMARY;
  const summary = colourWord !== null ? `${baseSummary} (${colourWord} board)` : baseSummary;

  const notes: string[] = [...sketch.notes];
  if (rawColour !== null) {
    if (HEX_COLOUR_RE.test(rawColour)) {
      notes.push(`Body colour: ${rawColour}`);
    } else {
      notes.push(
        `IGOR will draw this part in its default colour because "${rawColour}" is not a six-digit hex colour.`,
      );
    }
  }

  const logicFamily: "3v3" | "5v" | "follows-supply" =
    sketch.output_level === "3v3"
      ? "3v3"
      : sketch.output_level === "5v"
        ? "5v"
        : "follows-supply";

  const currentMa = sketch.current_ma ?? null;
  const iface = selectInterface(sketch, maxV);
  const { runtime, code } = deriveOwnRuntimeAndCode(pins, iface);

  return {
    schema_version: "1.0",
    id,
    kind: "module",
    identity: {
      name: sketch.name,
      category: selectCategory(sketch.pins),
      summary,
      aliases: dedupeStrings([sketch.name, ...sketch.printed]),
      markings: sketch.printed.map((text) => ({ text, where: "silkscreen" as const })),
    },
    pins,
    electrical: {
      supply: {
        min_v: minV,
        typ_v: typV,
        max_v: maxV,
        abs_max_v: absMaxV,
        recommended_rail: recommendedRail,
      },
      logic: {
        family: logicFamily,
        tolerant_5v: null,
        output_high_max_v: null,
      },
      current_ma: {
        typ: currentMa,
        max: currentMa,
      },
    },
    interface: iface,
    runtime,
    physical: {
      mount: "breadboard",
      connector: "male-header",
      pitch_mm: 2.54,
      body_mm:
        sketch.size_mm !== undefined && sketch.size_mm !== null
          ? { l: sketch.size_mm.w, w: sketch.size_mm.h }
          : null,
      footprint: {
        origin: "ai-draft",
        anchor_pin: pins[0].id,
        pins: pins.map((pin, idx) => ({
          pin_id: pin.id,
          d_column: idx,
          d_half: "same" as const,
        })),
      },
    },
    checks: {
      meter: [],
      self_test: null,
    },
    ...(code !== undefined ? { code } : {}),
    trust: {
      level: "imported",
      verified: false,
      verified_by: null,
      verified_on: null,
      origin: "user-import",
      drafted_by: "a person's photos and an AI's reading",
      builds_passed: 0,
      sources: [
        {
          title: "Photos of the part and an AI's reading of them",
          url: "https://igor.invalid/own-parts",
          kind: "photo",
          accessed: draftedOn,
        },
      ],
      hand_checks: [
        {
          id: "pin-labels",
          what: "The pin labels on the real part match this card.",
          how: "Read every label on the part and compare it with the picture IGOR drew.",
          affects: ["pins"],
          safety: true,
          done: false,
          result: null,
        },
        {
          id: "supply-range",
          what: "The supply voltage range is correct.",
          how: "Check the part's datasheet or markings for its supply voltage.",
          affects: ["electrical.supply"],
          safety: true,
          done: false,
          result: null,
        },
      ],
    },
    notes,
  };
}
