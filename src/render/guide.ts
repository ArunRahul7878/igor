/**
 * Shape of a guided build as the screen guide reads it.
 *
 * Guides on screen come from the planner (spec 3): `src/render/planner-guide.ts`
 * turns the planner's `BuildGuide` into this shape. The hand-authored fixture
 * (`src/render/fixtures/blink-button-guide.ts`) stays as a drawing-only
 * regression check (spec render-guide-print, 1.5).
 *
 * Shape: build -> stages -> items (steps and gates, in build order) -> fault signatures.
 * The physical layout (where each part leg and wire end goes) lives on the
 * steps, so the drawing is derived from the steps and can never disagree with them.
 *
 * Pure types and data. No electrical numbers here: expected readings come from
 * the rule check's gates (`ruleGate`) or from a part card, never typed in.
 */
import type { IGORPlan } from "../parts";

/** A breadboard hole id, for example `B.e5` or `B.R-18`. See `breadboard/geometry.ts`. */
export type HoleId = string;

/** Net name every wire end and part leg sits on. Used to prove no strip mixes two nets. */
export type NetName = string;

export interface DevkitPlacement {
  /** Board profile id; its headers give the pin labels and order. */
  board: string;
  /** Hole of each header's first pin (antenna end). Later pins go one row further each. */
  headers: { header: string; firstHole: HoleId }[];
  /** Which end of the rows the USB socket faces. */
  usbEnd: "bottom" | "top";
}

export type WireColour = "red" | "orange" | "black" | "signal";

export interface WirePlacement {
  id: string;
  from: HoleId;
  to: HoleId;
  colour: WireColour;
  /** The planner's colour name for a signal wire ("green", "white", ...), drawn by name. */
  named?: string;
  net: NetName;
  /** Index into the fixed signal palette when `colour` is `signal`. */
  signalIndex?: number;
  /** Route through the centre channel instead of a direct arc. */
  via?: "channel";
}

export interface LegPlacement {
  /** Part pin id from the card, for example `A`, `K`, `1`. */
  pin: string;
  hole: HoleId;
  net: NetName;
}

export interface PartPlacement {
  /** Ref in the plan, for example `LED1`. */
  ref: string;
  /** Card id, for example `led-5mm`. */
  part: string;
  legs: LegPlacement[];
  /** How the part sits: on its footprint (default) or as single lead ends (flying leads, off-board). */
  kind?: "footprint" | "lead-terminal";
  /** Short name to print on a generic drawing. */
  name?: string;
  /** Holes under the part's body (the planner's `covers`): drawn under the body, never used by a wire. */
  covers?: HoleId[];
}

export type StepAction =
  | { kind: "boards" }
  | { kind: "devkit"; devkit: DevkitPlacement }
  | { kind: "part"; part: PartPlacement }
  | { kind: "wire"; wire: WirePlacement }
  | { kind: "plug-usb" }
  | { kind: "alive" }
  /** USB comes out again at the start of a later stage. */
  | { kind: "unplug" }
  /** Words only: labels to read, a stage done. */
  | { kind: "note" }
  /**
   * A check that is not read on the virtual bench's meter: on the part alone, with power, or a board self-test.
   * `checks` lists every planner gate on the screen (several of one kind can share it, screens.ts), each
   * with its own words and its own answer.
   */
  | { kind: "check"; gate: string; phase: "part-alone" | "powered" | "self-test"; ref?: string | null; checks?: CheckLine[] };

/** One planner check on a check screen, in words, with the leg each probe touches when it is a part's. */
export interface CheckLine {
  gate: string;
  /** Lower-case title ("the buzzer is not a dead short"). */
  title: string;
  /** The planner's full sentence. */
  text: string;
  /** Meter setting ("beep", "ohms (Ω)", "DC volts"), or null for a self-test. */
  setting: string | null;
  red: string | null;
  black: string | null;
  /** What to see ("it should read more than 30 Ω"), or the self-test question. */
  expect: string;
  redLeg?: { ref: string; pin: string };
  blackLeg?: { ref: string; pin: string };
  /** False for a check offered only when something is not working (the planner's essential-checks rule); absent means required. */
  required?: boolean;
  /** On a check with power or a self-test: planner gate ids to offer if it fails, most likely first. */
  troubleshoot?: string[];
}

/**
 * What USB must be on a screen, from the acknowledgement steps (unplug, stage done, plug in) the
 * screen carries (screens.ts, rule 2): "unplugged" or "plugged", with one short instruction.
 */
export interface UsbBanner {
  usb: "unplugged" | "plugged";
  text: string;
}

/** The label check of a part, on its placement screen: the part drawn large with its labels as printed. */
export interface LabelCallout {
  /** Planner label-confirm gate ids. */
  gates: string[];
  text: string;
}

export interface Step {
  type: "step";
  id: string;
  /** One plain instruction. */
  text: string;
  /** Optional second line: a tip or a reason. */
  hint?: string;
  action: StepAction;
  /** Holes to name on the drawing for this step. */
  callouts: HoleId[];
  /** USB instruction this screen carries (planner guides). */
  banner?: UsbBanner;
  /** On a part's placement screen: its label check (planner guides). */
  labels?: LabelCallout;
  /** Every planner step id this screen stands for (planner guides). */
  plannerSteps?: string[];
}

/** What a fault signature points at on the drawing. */
export type Suspect =
  | { kind: "wire"; id: string }
  | { kind: "part"; ref: string }
  | { kind: "rail"; hole: HoleId }
  | { kind: "pin"; label: string };

export interface FaultSignature {
  id: string;
  /** What the person sees on the meter, in their words. */
  reading: string;
  /** Likely cause and what to do. Either typed here (layout faults) or taken from a card. */
  text?: string;
  /** Take `likely` and `fix` from a card's meter check `if_fail` entry instead of `text`. */
  fromCard?: { part: string; check: string; index: number };
  suspect: Suspect;
  /** The correct hole, shown on the drawing beside the suspect. */
  shouldBe?: HoleId;
  /** Where the faulty end sits (planner faults). */
  movedTo?: HoleId;
  /** Requirement 10.5 rank of the fault kind (planner faults). */
  rank?: number;
}

/**
 * Where a probe goes: a hole, a DevKit pin (`right.GND`), or a part's leg
 * (`{ leg: { ref: "LED1", pin: "A" } }`: the person touches the leg itself,
 * wherever it actually is, so a leg in the wrong hole shows up on the meter).
 */
export type ProbeAt = { hole: HoleId } | { pin: string } | { leg: { ref: string; pin: string } };

export interface Gate {
  type: "gate";
  id: string;
  title: string;
  /** Unpowered gates come before the USB step. */
  phase: "unpowered";
  mode: "continuity" | "resistance" | "diode";
  /** One plain sentence: meter setting, probes, reading (planner gates). */
  text?: string;
  /** The planner gate id this screen reads (planner guides). */
  plannerGate?: string;
  red: ProbeAt;
  black: ProbeAt;
  /** Words for where each probe goes. */
  redText: string;
  blackText: string;
  /**
   * Where the expected reading comes from:
   * - `rule`: the gate with this id in `checkPlan(plan).gates`;
   * - `layout`: a fact of the breadboard layout itself (rails, strips);
   * - `planner`: the planner's own expectation for the gate (from the rule check).
   */
  expectFrom:
    | { rule: string }
    | { layout: "continuity" | "no-continuity" }
    | { planner: { state: "continuity" | "no-continuity" } | { min: number; max: number; unit: string } };
  /** Part ref whose card gives the tolerance shown with a resistance reading. */
  toleranceFrom?: string;
  why: string;
  /** Part ref the person holds down while reading (a push button). */
  hold?: string;
  faults: FaultSignature[];
  /** False for a check offered only when something is not working (the planner's essential-checks rule); absent means required. */
  required?: boolean;
  /**
   * Gates of one kind that share this screen (screens.ts, rule 3), this one first; each keeps
   * its own probes, reading and pass or fail. Absent for a screen with one gate.
   */
  members?: Gate[];
  /** USB instruction this screen carries (planner guides). */
  banner?: UsbBanner;
  /** Every planner step id this screen stands for (planner guides). */
  plannerSteps?: string[];
}

/** The gates read on a gate screen: its members, or the gate alone. */
export function gateMembers(g: Gate): Gate[] {
  return g.members !== undefined && g.members.length > 0 ? g.members : [g];
}

export type GuideItem = Step | Gate;

export interface Stage {
  id: string;
  name: string;
  items: GuideItem[];
}

/** The fixture's guide: its "alive" moment always exists and blinks. */
export type FixtureGuide = BuildGuide & { alive: { blinkMs: number; buttonRef: string; ledRef: string; whilePressed: "on" } };

export interface BuildGuide {
  id: string;
  title: string;
  /** The plan this build realises. Its rule check gives the gate readings. */
  plan: IGORPlan;
  /** Set while the guide is a hand-made fixture rather than planner output. */
  provenance: "hand-authored-fixture" | "planner";
  /** One line about trust, shown on the page. */
  trustNote: string;
  stages: Stage[];
  /**
   * Behaviour shown in the final "it's alive" moment: a button that lights an
   * LED while held (from the plan's behaviour rules), or null when the plan's
   * behaviour is not one the drawing can act out. `blinkMs` only for the fixture.
   */
  alive: { blinkMs?: number; buttonRef: string; ledRef: string; whilePressed: "on" } | null;
  /** The plan's behaviour summary, shown on the last screen. */
  aliveText?: string;
  /**
   * The 30-second judge path: the screen it starts on (an item id) and the
   * fault already injected, by its id from `src/lab/faults.ts`.
   */
  judgeDemo?: { startAt: string; faultId: string };
}
