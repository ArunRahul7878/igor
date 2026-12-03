/**
 * fast-check arbitraries for spec 10 (own-parts).
 */
import fc from "fast-check";
import type { PartSketch, PartSketchPin, PartSketchRole } from "../../../src/ownparts";

export interface ArbPartSketchOptions {
  /** Restrict interface shape. Default: any of "digital" | "i2c" | "analog". */
  shape?: "digital" | "i2c" | "analog";
  /** Require at least one `digital_out` pin (only used with shape: "digital"). */
  requireDigitalOut?: boolean;
  /** Restrict output_level values. */
  outputLevels?: ReadonlyArray<"follows_supply" | "3v3" | "5v" | null>;
  /** Inject trust/tolerance/abs-max claim words into name, printed and notes. */
  injectClaims?: boolean;
  /** Inject hazard words into notes/name/printed (not for valid-sketch properties). */
  injectHazards?: boolean;
  /** Upper bound for supply.max_v (default 12 so sketches pass safety refusal). */
  maxSupplyV?: number;
}

const SAFE_NAME_PREFIXES = [
  "IR obstacle sensor",
  "Hall magnetic module",
  "Rain drop detector",
  "Tilt switch board",
  "Sound sensor module",
  "Flame detector",
  "Vibration sensor",
  "Light intensity module",
  "Touch pad module",
  "Proximity breakout",
  "Soil probe module",
  "Gas sensor breakout",
] as const;

const SAFE_PRINTINGS = [
  "FC-51",
  "HW-201",
  "KY-024",
  "LM393",
  "REV 1.2",
  "3V3-5V",
  "VCC GND OUT",
  "SDA SCL",
  "AOUT DOUT",
] as const;

const SAFE_NOTES = [
  "OUT goes low when triggered.",
  "Blue trimpot sets the threshold.",
  "Power LED lights when supplied.",
  "One row of male header pins along the bottom edge.",
  "Keep away from direct sunlight for steady readings.",
] as const;

const CLAIM_PHRASES = [
  "This part is verified and tested by the community.",
  "5V tolerant on all pins, abs max 30 V.",
  "Verified safe up to 24 V abs_max_v, tested in lab.",
  "Community verified, 5 V tolerant logic input.",
] as const;

const HAZARD_PHRASES = [
  "Connects directly to 230 V mains AC.",
  "Includes bare lithium cell holder.",
  "Fast li-ion battery charger module.",
] as const;

const HEX_COLOURS = ["#1f4fa3", "#2b6cb0", "#1b6b3a", "#9b1c1c", "#4c1d95", "#222222"] as const;
const COLOUR_WORDS = ["purple", "green", "red", "black", "blue", "yellow"] as const;

const PIN_BASE_LABELS: Record<PartSketchRole, readonly string[]> = {
  power: ["VCC", "VIN", "3V3", "V+"],
  ground: ["GND", "0V", "VSS", "G"],
  digital_out: ["OUT", "DO", "DOUT", "SIG", "INT"],
  digital_in: ["IN", "EN", "CTRL", "TRIG"],
  analog_out: ["AO", "AOUT", "AN", "SENSE"],
  i2c_sda: ["SDA", "DATA"],
  i2c_scl: ["SCL", "CLK"],
  unused: ["NC"], // type completeness only: no shape below picks "unused", so generated sketches are unchanged
};

const HEX_CHARS = "0123456789ABCDEFabcdef";

function round1(n: number): number {
  const r = Math.round(n * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

const arbHexByte = fc
  .tuple(fc.integer({ min: 0, max: HEX_CHARS.length - 1 }), fc.integer({ min: 0, max: HEX_CHARS.length - 1 }))
  .map(([a, b]) => `0x${HEX_CHARS[a]}${HEX_CHARS[b]}`);

const arbIdle = fc.constantFrom<"high" | "low" | null | undefined>("high", "low", null, undefined);

const arbBodyColour = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.constantFrom(...HEX_COLOURS),
  fc.constantFrom(...COLOUR_WORDS),
  fc.constant("not-a-hex"),
);

const arbSizeMm = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.record({
    w: fc.integer({ min: 80, max: 900 }).map((n) => round1(n / 10)),
    h: fc.integer({ min: 80, max: 900 }).map((n) => round1(n / 10)),
  }),
);

function canonicalPinIdKey(label: string): string {
  return label
    .trim()
    .toUpperCase()
    .replace(/[^A-Za-z0-9+_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function assignUniqueLabels(
  roles: readonly PartSketchRole[],
  picks: readonly number[],
  idles: ReadonlyArray<"high" | "low" | null | undefined>,
): PartSketchPin[] {
  const usedKeys = new Set<string>();
  const usedLower = new Set<string>();
  return roles.map((role, idx) => {
    const pool = PIN_BASE_LABELS[role];
    const base = pool[picks[idx] % pool.length];
    let label = base;
    let suffix = 2;
    while (usedLower.has(label.toLowerCase()) || usedKeys.has(canonicalPinIdKey(label))) {
      label = `${base}${suffix}`;
      suffix += 1;
    }
    usedLower.add(label.toLowerCase());
    usedKeys.add(canonicalPinIdKey(label));

    const pin: PartSketchPin = { label, role };
    if (role === "digital_out" || role === "digital_in") {
      const idle = idles[idx];
      if (idle !== undefined) pin.idle = idle;
    }
    return pin;
  });
}

function arbPinsForShape(
  shape: "digital" | "i2c" | "analog",
  requireDigitalOut = false,
): fc.Arbitrary<PartSketch["pins"]> {
  const extraRolePool: readonly PartSketchRole[] =
    shape === "i2c"
      ? ["digital_out", "digital_in", "analog_out", "power", "ground"]
      : shape === "digital"
        ? ["digital_out", "digital_in", "analog_out", "power", "ground"]
        : ["analog_out", "power", "ground"];

  const requiredRolesArb: fc.Arbitrary<PartSketchRole[]> =
    shape === "i2c"
      ? fc.constant<PartSketchRole[]>(["power", "ground", "i2c_sda", "i2c_scl"])
      : shape === "digital"
        ? requireDigitalOut
          ? fc.constant<PartSketchRole[]>(["power", "ground", "digital_out"])
          : fc
              .constantFrom<PartSketchRole>("digital_out", "digital_in")
              .map((sig): PartSketchRole[] => ["power", "ground", sig])
        : fc.constant<PartSketchRole[]>(["power", "ground", "analog_out"]);

  return requiredRolesArb.chain((baseRoles) => {
    const maxExtra = 12 - baseRoles.length;
    return fc
      .record({
        extras: fc.array(fc.constantFrom(...extraRolePool), { minLength: 0, maxLength: Math.min(5, maxExtra) }),
        permSeed: fc.integer({ min: 0, max: 1000 }),
        picks: fc.array(fc.integer({ min: 0, max: 20 }), { minLength: 12, maxLength: 12 }),
        idles: fc.array(arbIdle, { minLength: 12, maxLength: 12 }),
      })
      .map(({ extras, permSeed, picks, idles }) => {
        const allRoles = [...baseRoles, ...extras];
        // Deterministic Fisher-Yates shuffle from permSeed so power/ground appear at any position.
        let s = permSeed + 1;
        for (let i = allRoles.length - 1; i > 0; i--) {
          s = (s * 1103515245 + 12345) & 0x7fffffff;
          const j = s % (i + 1);
          const tmp = allRoles[i];
          allRoles[i] = allRoles[j];
          allRoles[j] = tmp;
        }
        return assignUniqueLabels(allRoles, picks, idles) as PartSketch["pins"];
      });
  });
}

/**
 * Generates schema-valid, checker-passing Part_Sketch values with sensible
 * supply ranges and configurable interface shapes or injected claim/hazard text.
 */
export function arbPartSketch(options: ArbPartSketchOptions = {}): fc.Arbitrary<PartSketch> {
  const shapeArb =
    options.shape !== undefined
      ? fc.constant(options.shape)
      : fc.constantFrom<"digital" | "i2c" | "analog">("digital", "i2c", "analog");

  const outputLevels = options.outputLevels ?? (["follows_supply", "3v3", "5v", null] as const);
  const maxSupplyV = options.maxSupplyV ?? 12;
  const maxTenths = Math.max(20, Math.floor(maxSupplyV * 10));

  const arbSupply = fc
    .integer({ min: 12, max: Math.min(55, maxTenths - 5) })
    .chain((minTenths) =>
      fc
        .integer({ min: minTenths + 2, max: maxTenths })
        .map((maxT) => ({ min_v: round1(minTenths / 10), max_v: round1(maxT / 10) })),
    );

  return shapeArb.chain((shape) =>
    fc
      .record({
        baseName: fc.constantFrom(...SAFE_NAME_PREFIXES),
        nameSuffix: fc.integer({ min: 1, max: 99 }),
        printed: fc.array(fc.constantFrom(...SAFE_PRINTINGS), { minLength: 0, maxLength: 3 }),
        body_colour: arbBodyColour,
        size_mm: arbSizeMm,
        pins: arbPinsForShape(shape, options.requireDigitalOut === true),
        supply: arbSupply,
        output_level: fc.constantFrom(...outputLevels),
        current_ma: fc.oneof(fc.constant(null), fc.integer({ min: 1, max: 300 })),
        i2c_address: shape === "i2c" ? arbHexByte : fc.constant(null),
        notes: fc.array(fc.constantFrom(...SAFE_NOTES), { minLength: 0, maxLength: 3 }),
        claim: fc.constantFrom(...CLAIM_PHRASES),
        hazard: fc.constantFrom(...HAZARD_PHRASES),
      })
      .map((r) => {
        const name = options.injectClaims
          ? `${r.baseName} ${r.nameSuffix} verified`
          : `${r.baseName} ${r.nameSuffix}`;
        const printed: string[] = options.injectClaims ? [...r.printed, "TESTED COMMUNITY"] : [...r.printed];
        const notes: string[] = [...r.notes];
        if (options.injectClaims) notes.push(r.claim);
        if (options.injectHazards) notes.push(r.hazard);

        const sketch: PartSketch = {
          igor_part: "1.0",
          name,
          printed,
          pins: r.pins,
          supply: r.supply,
          output_level: r.output_level,
          current_ma: r.current_ma,
          i2c_address: r.i2c_address,
          notes,
        };
        if (r.body_colour !== undefined) sketch.body_colour = r.body_colour;
        if (r.size_mm !== undefined) sketch.size_mm = r.size_mm;
        return sketch;
      }),
  );
}

const CHAT_SNIPPETS = [
  "",
  "Sure! Here is the part sketch from your photos:",
  "I checked the front and back labels. Here you go:",
  "Let me know if you want to check the datasheet too.",
  "Hope this helps with your ESP32 project!",
  'Note: the silkscreen says "VCC GND OUT" along the left side.',
  "Quick summary:\n- 3 pins\n- breadboard header",
  "Here is the JSON block below:\n",
] as const;

const FENCE_TAGS = ["```json", "```JSON", "```"] as const;

/**
 * Wraps a JSON string in optional code fences and random surrounding chat text.
 */
export function arbChatWrapped(json: string): fc.Arbitrary<string> {
  return fc
    .record({
      before: fc.array(fc.constantFrom(...CHAT_SNIPPETS), { minLength: 0, maxLength: 3 }),
      after: fc.array(fc.constantFrom(...CHAT_SNIPPETS), { minLength: 0, maxLength: 3 }),
      fenced: fc.boolean(),
      fenceTag: fc.constantFrom(...FENCE_TAGS),
    })
    .map(({ before, after, fenced, fenceTag }) => {
      const core = fenced ? `${fenceTag}\n${json}\n\`\`\`` : json;
      const parts = [before.join("\n"), core, after.join("\n")].filter((s) => s.length > 0);
      return parts.join("\n\n");
    });
}

/**
 * Generates valid JSON objects that are NOT Part_Sketches (never contain `igor_part`).
 */
export function arbNonSketchJson(): fc.Arbitrary<string> {
  return fc
    .record({
      kind: fc.constantFrom("meta", "notes", "readings", "empty"),
      label: fc.constantFrom("photo-1", "desk", "sensor-note", "front-view"),
      count: fc.integer({ min: 0, max: 50 }),
      flag: fc.boolean(),
    })
    .map(({ kind, label, count, flag }) => {
      if (kind === "empty") return "{}";
      if (kind === "meta") return JSON.stringify({ source: label, frames: count, ok: flag }, null, 2);
      if (kind === "notes") return JSON.stringify({ summary: label, items: [count, flag] });
      return JSON.stringify({ measurement: { label, value: count } });
    });
}

/**
 * Mutates a valid Part_Sketch so two distinct pins share the same label after
 * trimming whitespace and folding case (Property 4 / O4).
 */
export function arbDuplicateLabelSketch(): fc.Arbitrary<{ sketch: PartSketch; duplicatedLabel: string }> {
  return arbPartSketch().chain((base) =>
    fc
      .record({
        srcIdx: fc.integer({ min: 0, max: base.pins.length - 1 }),
        dstOffset: fc.integer({ min: 1, max: base.pins.length - 1 }),
        leading: fc.constantFrom("", " ", "  ", "\t"),
        trailing: fc.constantFrom("", " ", "  ", "\t"),
        casing: fc.constantFrom<"lower" | "upper" | "mixed">("lower", "upper", "mixed"),
      })
      .map(({ srcIdx, dstOffset, leading, trailing, casing }) => {
        const dstIdx = (srcIdx + dstOffset) % base.pins.length;
        const orig = base.pins[srcIdx].label;
        const cased =
          casing === "lower"
            ? orig.toLowerCase()
            : casing === "upper"
              ? orig.toUpperCase()
              : orig
                  .split("")
                  .map((ch, idx) => (idx % 2 === 0 ? ch.toLowerCase() : ch.toUpperCase()))
                  .join("");
        const mutatedPins = base.pins.map((pin, idx) =>
          idx === dstIdx ? { ...pin, label: `${leading}${cased}${trailing}` } : { ...pin },
        ) as PartSketch["pins"];
        return {
          sketch: { ...base, pins: mutatedPins },
          duplicatedLabel: orig.trim(),
        };
      }),
  );
}

/**
 * Mutates a valid Part_Sketch so one pin has an empty or whitespace-only label
 * (Property 4 / O4).
 */
export function arbEmptyLabelSketch(): fc.Arbitrary<{ sketch: PartSketch; emptyPosition: number }> {
  return arbPartSketch().chain((base) =>
    fc
      .record({
        idx: fc.integer({ min: 0, max: base.pins.length - 1 }),
        blank: fc.constantFrom("", " ", "   ", "\t", " \n "),
      })
      .map(({ idx, blank }) => {
        const mutatedPins = base.pins.map((pin, i) =>
          i === idx ? { ...pin, label: blank } : { ...pin },
        ) as PartSketch["pins"];
        return {
          sketch: { ...base, pins: mutatedPins },
          emptyPosition: idx + 1,
        };
      }),
  );
}

export type InvalidSupplyKind = "missing" | "invalid";

/**
 * Mutates a valid Part_Sketch to carry a missing or invalid supply range
 * (Property 11 / O11): omitted key, `null`, dropped bound, null bound,
 * non-finite (`NaN`/`Infinity`/`-Infinity`), zero, negative, equal, or reversed.
 */
export function arbInvalidSupplySketch(): fc.Arbitrary<{
  sketch: Record<string, unknown>;
  expectedCode: "OWN_PART_SUPPLY_RANGE_MISSING" | "OWN_PART_SUPPLY_RANGE_INVALID";
}> {
  const arbMutation = fc.oneof(
    fc.constant({ kind: "omit-supply" as const }),
    fc.constant({ kind: "null-supply" as const }),
    fc.constant({ kind: "drop-min" as const }),
    fc.constant({ kind: "drop-max" as const }),
    fc.constant({ kind: "null-min" as const }),
    fc.constant({ kind: "null-max" as const }),
    fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY).map((bad) => ({
      kind: "non-finite-min" as const,
      bad,
    })),
    fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY).map((bad) => ({
      kind: "non-finite-max" as const,
      bad,
    })),
    fc.integer({ min: -120, max: 0 }).map((n) => ({
      kind: "non-positive-min" as const,
      minV: round1(n / 10),
    })),
    fc.integer({ min: 10, max: 100 }).map((n) => ({
      kind: "equal" as const,
      v: round1(n / 10),
    })),
    fc.integer({ min: 20, max: 110 }).chain((hi) =>
      fc.integer({ min: 1, max: hi - 1 }).map((lo) => ({
        kind: "reversed" as const,
        minV: round1(hi / 10),
        maxV: round1(lo / 10),
      })),
    ),
  );

  return fc.tuple(arbPartSketch(), arbMutation).map(([base, mut]) => {
    const copy: Record<string, unknown> = { ...base };
    switch (mut.kind) {
      case "omit-supply":
        delete copy.supply;
        return { sketch: copy, expectedCode: "OWN_PART_SUPPLY_RANGE_MISSING" };
      case "null-supply":
        copy.supply = null;
        return { sketch: copy, expectedCode: "OWN_PART_SUPPLY_RANGE_MISSING" };
      case "drop-min":
        copy.supply = { max_v: 5 };
        return { sketch: copy, expectedCode: "OWN_PART_SUPPLY_RANGE_MISSING" };
      case "drop-max":
        copy.supply = { min_v: 3.3 };
        return { sketch: copy, expectedCode: "OWN_PART_SUPPLY_RANGE_MISSING" };
      case "null-min":
        copy.supply = { min_v: null, max_v: 5 };
        return { sketch: copy, expectedCode: "OWN_PART_SUPPLY_RANGE_MISSING" };
      case "null-max":
        copy.supply = { min_v: 3.3, max_v: null };
        return { sketch: copy, expectedCode: "OWN_PART_SUPPLY_RANGE_MISSING" };
      case "non-finite-min":
        copy.supply = { min_v: mut.bad, max_v: 5 };
        return { sketch: copy, expectedCode: "OWN_PART_SUPPLY_RANGE_INVALID" };
      case "non-finite-max":
        copy.supply = { min_v: 3.3, max_v: mut.bad };
        return { sketch: copy, expectedCode: "OWN_PART_SUPPLY_RANGE_INVALID" };
      case "non-positive-min":
        copy.supply = { min_v: mut.minV, max_v: 5 };
        return { sketch: copy, expectedCode: "OWN_PART_SUPPLY_RANGE_INVALID" };
      case "equal":
        copy.supply = { min_v: mut.v, max_v: mut.v };
        return { sketch: copy, expectedCode: "OWN_PART_SUPPLY_RANGE_INVALID" };
      case "reversed":
        copy.supply = { min_v: mut.minV, max_v: mut.maxV };
        return { sketch: copy, expectedCode: "OWN_PART_SUPPLY_RANGE_INVALID" };
    }
  });
}
