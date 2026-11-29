/**
 * Pin policy of contract section 6, derived from a board profile (never typed
 * by hand). Pure.
 */
export interface PolicyPinLike {
  gpio: number | null;
  label?: string;
  class?: string;
  input_only?: boolean;
  internal_pull?: boolean;
  strapping?: object | null;
  adc?: object | null;
}
export interface PolicyProfileLike {
  id: string;
  mcu: { flash_gpio: number[]; strapping_gpio: number[] };
  pins: PolicyPinLike[];
  usb_serial?: { usb_ids?: { chip: string; vid: string; pid: string }[] };
}

export type PinClass = "forbidden" | "input_only" | "strapping" | "general";

export interface PinPolicy {
  readonly boardId: string;
  classOf(gpio: number): PinClass;
  hasAdc(gpio: number): boolean;
  /** True when the pin has internal pull-up and pull-down (never on input-only pins). */
  hasInternalPull(gpio: number): boolean;
  /** GPIOs that appear on the headers. */
  readonly headerGpios: ReadonlySet<number>;
  /** Every GPIO number in the given class, ascending. */
  list(cls: PinClass): number[];
}

export function buildPinPolicy(profile: PolicyProfileLike): PinPolicy {
  const header = new Set<number>();
  const classes = new Map<number, PinClass>();
  const adc = new Set<number>();
  const pull = new Set<number>();
  const flash = new Set(profile.mcu.flash_gpio);
  for (const p of profile.pins) {
    if (p.gpio === null) continue;
    header.add(p.gpio);
    let cls: PinClass = "general";
    if (p.class === "never" || flash.has(p.gpio)) cls = "forbidden";
    else if (p.input_only === true) cls = "input_only";
    else if (p.strapping !== null && p.strapping !== undefined) cls = "strapping";
    classes.set(p.gpio, cls);
    if (p.adc !== null && p.adc !== undefined) adc.add(p.gpio);
    if (p.internal_pull === true && p.input_only !== true) pull.add(p.gpio);
  }
  for (const g of flash) classes.set(g, "forbidden");
  return {
    boardId: profile.id,
    headerGpios: header,
    classOf(gpio) {
      // Anything off the headers (GPIO0 among them) is forbidden.
      if (!Number.isInteger(gpio) || gpio < 0) return "forbidden";
      return classes.get(gpio) ?? "forbidden";
    },
    hasAdc: (gpio) => adc.has(gpio) && classes.get(gpio) !== "forbidden",
    hasInternalPull: (gpio) => pull.has(gpio) && classes.get(gpio) !== "forbidden",
    list(cls) {
      return [...classes.entries()].filter(([, c]) => c === cls).map(([g]) => g).sort((a, b) => a - b);
    },
  };
}
