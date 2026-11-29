/**
 * Per-document-type key order for the Canonical_Serializer (Requirement 8.2).
 *
 * The tables below were derived from data/schemas/*.schema.json: every object's
 * keys are listed in the order they appear in the schema's `properties`.
 * `$ref` targets become named entries in SHAPE_DEFS (named "<schema>/<def>").
 * Union branches carry `tags` (string `const` properties such as `type` or `do`)
 * so the serializer can pick the branch that matches the data.
 * Nodes with no nested object structure are omitted. Keys not listed for an
 * object are written after the listed keys in ascending code-point order.
 *
 * Pure data: no file access at runtime. Update these tables when a schema changes.
 */

export type DocKind = "part-card" | "board-profile" | "recipe" | "igor-plan";

export interface ObjectShape {
  /** Keys in schema order. */
  readonly keys: readonly string[];
  /** String `const` properties that identify this branch inside a union. */
  readonly tags?: Readonly<Record<string, string>>;
  /** Shapes of properties that contain nested objects or arrays. */
  readonly props?: Readonly<Record<string, Shape>>;
  /** Shape of values under keys not listed in `keys` (schema `additionalProperties`). */
  readonly extra?: Shape;
}

export type Shape =
  | { readonly ref: string }
  | { readonly object: ObjectShape }
  | { readonly array: Shape }
  | { readonly union: readonly Shape[] };

export const SHAPE_DEFS: Readonly<Record<string, Shape>> = {
  "board-profile/boardPin": {
    object: {
      keys: ["label", "gpio", "kind", "header", "position", "class", "roles", "adc", "input_only", "internal_pull", "strapping", "boot_behaviour", "reserved_for", "other_functions", "notes"],
      props: {
        adc: { object: { keys: ["unit", "channel"] } },
        strapping: { object: { keys: ["must_be_at_boot", "default_pull", "effect"] } },
      },
    },
  },
  "common/expectation": {
    union: [
      { object: { keys: ["min", "max", "unit"] } },
      { object: { keys: ["state"] } },
    ],
  },
  "common/failureHint": {
    object: { keys: ["reading", "likely", "fix"] },
  },
  "common/handCheck": {
    object: { keys: ["id", "what", "how", "expect", "affects", "safety", "done", "result"] },
  },
  "common/meterCheck": {
    object: {
      keys: ["id", "title", "phase", "mode", "red", "black", "expect", "expect_by_variant", "user_action", "why", "protects_against", "if_fail"],
      props: {
        expect: { ref: "common/expectation" },
        expect_by_variant: { object: { keys: [], extra: { ref: "common/expectation" } } },
        if_fail: { array: { ref: "common/failureHint" } },
      },
    },
  },
  "common/source": {
    object: { keys: ["title", "url", "kind", "accessed", "licence", "note"] },
  },
  "common/trust": {
    object: {
      keys: ["level", "verified", "verified_by", "verified_on", "origin", "drafted_by", "builds_passed", "sources", "hand_checks"],
      props: {
        sources: { array: { ref: "common/source" } },
        hand_checks: { array: { ref: "common/handCheck" } },
      },
    },
  },
  "igor-plan/behavior": {
    object: {
      keys: ["summary", "sample_ms", "rules", "display"],
      props: {
        rules: {
          array: {
            object: {
              keys: ["when", "then", "otherwise"],
              props: {
                when: { ref: "igor-plan/condition" },
                then: { array: { ref: "igor-plan/command" } },
                otherwise: { array: { ref: "igor-plan/command" } },
              },
            },
          },
        },
        display: { array: { object: { keys: ["target", "lines"] } } },
      },
    },
  },
  "igor-plan/command": {
    object: { keys: ["target", "action", "params"] },
  },
  "igor-plan/condition": {
    union: [
      { object: { keys: ["reading", "op", "value", "for_ms"] } },
      { object: { keys: ["all"], props: { all: { array: { ref: "igor-plan/condition" } } } } },
      { object: { keys: ["any"], props: { any: { array: { ref: "igor-plan/condition" } } } } },
    ],
  },
  "igor-plan/connection": {
    object: { keys: ["from", "to", "note"] },
  },
  "igor-plan/part": {
    object: {
      keys: ["ref", "part", "variant", "name", "value", "params", "unknown"],
      props: {
        unknown: { object: { keys: ["description", "markings", "link", "pins"] } },
      },
    },
  },
  "part-card/electrical": {
    object: {
      keys: ["supply", "logic", "current_ma", "surge"],
      props: {
        supply: { object: { keys: ["min_v", "typ_v", "max_v", "abs_max_v", "recommended_rail", "note"] } },
        logic: { object: { keys: ["family", "input_high_min_v", "input_low_max_v", "output_high_max_v", "tolerant_5v", "note"] } },
        current_ma: { object: { keys: ["idle", "typ", "max", "note"] } },
        surge: { object: { keys: ["peak_ma", "bulk_cap_uf_min", "reason"] } },
      },
    },
  },
  "part-card/interface": {
    union: [
      {
        object: {
          keys: ["type", "addresses", "default_address", "address_select", "address_pin", "id_register", "pullups_onboard", "max_khz", "note"],
          tags: { type: "i2c" },
          props: {
            address_pin: { object: { keys: ["pin", "low", "high"] } },
            id_register: { object: { keys: ["reg", "expect", "other_values"] } },
            pullups_onboard: { object: { keys: ["present", "ohms", "to"] } },
          },
        },
      },
      { object: { keys: ["type", "mode", "max_mhz", "note"], tags: { type: "spi" } } },
      { object: { keys: ["type", "baud", "identity_sentence", "note"], tags: { type: "uart" } } },
      {
        object: {
          keys: ["type", "out_min_v", "out_max_v", "out_max_v_at_5v", "ratiometric", "note"],
          tags: { type: "analog" },
        },
      },
      {
        object: {
          keys: ["type", "output_type", "active_level", "needs_pullup", "debounce_ms", "protocol", "note"],
          tags: { type: "digital" },
        },
      },
      {
        object: {
          keys: ["type", "pulse_kind", "output_type", "trigger", "pulse_min_us", "pulse_max_us", "timeout_us", "max_hz", "note"],
          tags: { type: "pulse" },
          props: {
            trigger: { object: { keys: ["pin", "pulse_us", "level"] } },
          },
        },
      },
      { object: { keys: ["type", "family_code", "note"], tags: { type: "onewire" } } },
      {
        object: {
          keys: ["type", "freq_hz", "pulse_min_us", "pulse_max_us", "neutral_us", "note"],
          tags: { type: "pwm-in" },
        },
      },
      {
        object: {
          keys: ["type", "load_kind", "current_ma", "inductive", "polarized", "needs_series_resistor", "forward_voltage_v", "drive", "active_level", "note"],
          tags: { type: "load" },
          props: {
            forward_voltage_v: { object: { keys: ["min", "typ", "max"] } },
          },
        },
      },
      {
        object: {
          keys: ["type", "passive_kind", "value_required", "nominal_value", "tolerance_pct", "power_rating_w", "bridge_ohm", "rated_output_mv_per_v", "note"],
          tags: { type: "passive" },
          props: {
            bridge_ohm: { object: { keys: ["min", "max"] } },
          },
        },
      },
    ],
  },
  "part-card/pin": {
    object: { keys: ["id", "label", "label_variants", "role", "direction", "connects_to", "required", "wire_color", "notes"] },
  },
  "part-card/selfTest": {
    object: {
      keys: ["method", "command", "params", "pass", "needs_user", "prompt", "via_host", "if_fail"],
      props: {
        if_fail: { array: { ref: "common/failureHint" } },
      },
    },
  },
  "part-card/variant": {
    object: {
      keys: ["id", "name", "how_to_tell", "default", "pin_order", "pins", "electrical", "interface", "recipes", "notes"],
      props: {
        pins: { array: { ref: "part-card/pin" } },
      },
    },
  },
  "recipe/action": {
    union: [
      { object: { keys: ["do", "rail", "code", "message"], tags: { do: "require-supply" } } },
      {
        object: {
          keys: ["do", "pin", "board_pin_class", "not_strapping", "needs_internal_pull", "code", "message"],
          tags: { do: "constrain-pin" },
        },
      },
      {
        object: {
          keys: ["do", "ref_prefix", "part", "value", "between", "code", "message"],
          tags: { do: "add-component" },
        },
      },
      { object: { keys: ["do", "gate"], tags: { do: "add-gate" }, props: { gate: { ref: "common/meterCheck" } } } },
      { object: { keys: ["do", "key", "value"], tags: { do: "set-runtime" } } },
      { object: { keys: ["do", "question", "options", "sets"], tags: { do: "ask-user" } } },
      { object: { keys: ["do", "severity", "code", "message"], tags: { do: "raise" } } },
    ],
  },
  "recipe/condition": {
    union: [
      { object: { keys: ["always"] } },
      { object: { keys: ["all"], props: { all: { array: { ref: "recipe/condition" } } } } },
      { object: { keys: ["any"], props: { any: { array: { ref: "recipe/condition" } } } } },
      { object: { keys: ["not"], props: { not: { ref: "recipe/condition" } } } },
      { object: { keys: ["fact", "op", "value"] } },
    ],
  },
};

export const ROOT_SHAPES: Readonly<Record<DocKind, Shape>> = {
  "part-card": {
    object: {
      keys: ["schema_version", "id", "kind", "identity", "variants", "pins", "electrical", "interface", "hosts", "runtime", "physical", "checks", "recipes", "identify_tree", "code", "hazard", "off_at_power_up", "trust", "notes"],
      props: {
        identity: {
          object: {
            keys: ["name", "category", "summary", "aliases", "markings", "lookalikes", "image"],
            props: {
              markings: { array: { object: { keys: ["text", "where", "note"] } } },
              lookalikes: { array: { object: { keys: ["name", "how_to_tell", "part"] } } },
            },
          },
        },
        variants: { array: { ref: "part-card/variant" } },
        pins: { array: { ref: "part-card/pin" } },
        electrical: { ref: "part-card/electrical" },
        interface: { ref: "part-card/interface" },
        hosts: { array: { object: { keys: ["passive_kind", "pin_map", "note"] } } },
        runtime: {
          object: {
            keys: ["driver", "readings", "actions"],
            props: {
              readings: { array: { object: { keys: ["id", "unit", "description", "calibration"] } } },
              actions: { array: { object: { keys: ["id", "description", "params"] } } },
            },
          },
        },
        physical: {
          object: {
            keys: ["mount", "connector", "pitch_mm", "body_mm", "note"],
            props: {
              body_mm: { object: { keys: ["l", "w", "h"] } },
            },
          },
        },
        checks: {
          object: {
            keys: ["meter", "self_test"],
            props: {
              meter: { array: { ref: "common/meterCheck" } },
              self_test: { ref: "part-card/selfTest" },
            },
          },
        },
        code: {
          object: {
            keys: ["library", "snippet"],
            props: {
              library: { object: { keys: ["name", "include", "url", "depends_on"] } },
              snippet: { object: { keys: ["globals", "setup", "loop"] } },
            },
          },
        },
        trust: { ref: "common/trust" },
      },
    },
  },
  "board-profile": {
    object: {
      keys: ["schema_version", "id", "identity", "mcu", "usb_serial", "power", "gpio_electrical", "headers", "pins", "buses", "onboard", "planner", "physical", "trust", "notes"],
      props: {
        identity: { object: { keys: ["name", "aliases", "markings", "image", "orientation"] } },
        mcu: { object: { keys: ["chip", "module", "flash_gpio", "strapping_gpio", "wifi", "firmware_target"] } },
        usb_serial: {
          object: {
            keys: ["chip", "candidates", "connector", "auto_reset", "usb_ids", "driver_note"],
            props: {
              usb_ids: { array: { object: { keys: ["chip", "vid", "pid"] } } },
            },
          },
        },
        power: {
          object: {
            keys: ["usb", "regulator", "board_draw_ma", "rails"],
            props: {
              usb: { object: { keys: ["min_v", "typ_v", "max_v", "port_limit_ma"] } },
              regulator: { object: { keys: ["part", "out_v", "out_tolerance_pct", "max_ma", "dropout_v", "note"] } },
              board_draw_ma: { object: { keys: ["typ", "peak", "note"] } },
              rails: {
                array: {
                  object: {
                    keys: ["pin", "provides", "min_v", "typ_v", "max_v", "external_budget_ma", "as_input", "note"],
                    props: {
                      as_input: { object: { keys: ["min_v", "max_v", "note"] } },
                    },
                  },
                },
              },
            },
          },
        },
        gpio_electrical: {
          object: {
            keys: ["vdd_v", "abs_max_v", "abs_min_v", "vih_min_v", "vil_max_v", "voh_min_v", "vol_max_v", "source_datasheet_ma", "sink_datasheet_ma", "design_limit_ma", "total_design_limit_ma", "pullup_ohm_typ", "pulldown_ohm_typ", "adc"],
            props: {
              adc: { object: { keys: ["bits", "attenuation_db", "usable_min_mv", "usable_max_mv", "note"] } },
            },
          },
        },
        headers: { array: { object: { keys: ["id", "reading_order", "pins"] } } },
        pins: { array: { ref: "board-profile/boardPin" } },
        buses: {
          object: {
            keys: ["i2c", "uart", "spi"],
            props: {
              i2c: { object: { keys: ["sda", "scl", "khz", "internal_pullups_sufficient"] } },
              uart: { array: { object: { keys: ["id", "tx", "rx", "reserved", "note"] } } },
              spi: { object: { keys: ["sck", "mosi", "miso", "cs", "note"] } },
            },
          },
        },
        onboard: { array: { object: { keys: ["what", "pin", "active", "note"] } } },
        planner: {
          object: {
            keys: ["assignment_order", "analog_pins", "wifi_blocks_adc2", "rules"],
            props: {
              rules: { array: { object: { keys: ["id", "text", "pins", "severity"] } } },
            },
          },
        },
        physical: {
          object: {
            keys: ["pin_count", "pitch_mm", "row_spacing_mm", "body_mm", "breadboard"],
            props: {
              body_mm: { object: { keys: ["l", "w"] } },
              breadboard: { object: { keys: ["fits_single", "breadboards_needed", "note"] } },
            },
          },
        },
        trust: { ref: "common/trust" },
      },
    },
  },
  recipe: {
    object: {
      keys: ["schema_version", "id", "title", "applies_to", "priority", "params", "when", "actions", "explain", "tests", "trust"],
      props: {
        applies_to: { object: { keys: ["parts", "variants"] } },
        params: {
          object: {
            keys: [],
            extra: { object: { keys: ["type", "enum", "default", "description"] } },
          },
        },
        when: { ref: "recipe/condition" },
        actions: { array: { ref: "recipe/action" } },
        explain: { object: { keys: ["why", "source"] } },
        tests: {
          array: {
            object: {
              keys: ["name", "given", "expect"],
              props: {
                expect: { object: { keys: ["fires", "problem_codes", "adds_components", "adds_gates"] } },
              },
            },
          },
        },
        trust: { ref: "common/trust" },
      },
    },
  },
  "igor-plan": {
    object: {
      keys: ["igor_plan", "title", "description", "board", "power", "wifi", "parts", "connections", "behavior", "notes", "source", "revision"],
      props: {
        power: { object: { keys: ["source", "external_v"] } },
        parts: { array: { ref: "igor-plan/part" } },
        connections: { array: { ref: "igor-plan/connection" } },
        behavior: { ref: "igor-plan/behavior" },
        source: { object: { keys: ["kind", "ai", "prompt_version"] } },
        revision: { object: { keys: ["rev", "based_on", "changes"] } },
      },
    },
  },
};
