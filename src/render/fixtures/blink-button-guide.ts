/**
 * HAND-AUTHORED, TEMPORARY FIXTURE.
 *
 * Guided build for "Blink + button" on the 30-pin ESP32 DevKit V1, written by
 * hand (by Claude agents, 2026-11-29) so the breadboard view and the Virtual
 * Bench can be built before the planner (spec 3) exists. When the planner
 * produces a BuildGuide, delete this file and feed the page from the planner.
 *
 * Nothing here is verified. Every hole was chosen on paper and must be checked
 * on a real pair of breadboards with a real DevKit before anyone relies on it.
 *
 * Pins and resistor: what the real engine chooses for
 * `data/plans/examples/blink-button.igor.json` after `acceptFixes`: LED on D26
 * through R1 220R, button on D27 (asserted in the fixture test).
 *
 * Layout, all on the left breadboard (A). DevKit pins sit in column j of board
 * A and column a of board B, rows 5 to 19, antenna toward row 1; on the left
 * header D26 is row 13, D27 row 14, GND row 18.
 *   W1    black, f18 (GND strip) -> left − rail beside row 18
 *   R1    f13 (D26 strip) -> e13, across the centre channel
 *   LED1  A (long leg) c13, K (short leg, flat side) c15 (legs spread over row 14)
 *   W2    black, a15 -> left − rail beside row 15
 *   SW1   legs f23, e23 (pin A side) and f25, e25 (pin B side), across the channel
 *   W3    purple, g14 (D27 strip) -> g23
 *   W4    black, a25 -> left − rail beside row 25
 *
 * Gates probe a part's leg (`{ leg }`) where the person can touch the leg
 * itself, so a leg in the wrong hole or an LED turned round reads wrong.
 */
import type { IGORPlan } from "../../parts";
import type { FixtureGuide } from "../guide";

const plan: IGORPlan = {
  igor_plan: "1.0",
  title: "Blink + button",
  description: "Blinks a red LED. Hold the button and the LED stays lit.",
  board: "esp32-devkit-v1-30pin",
  power: { source: "usb" },
  wifi: false,
  parts: [
    { ref: "LED1", part: "led-5mm", variant: "red", name: "LED" },
    { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
    { ref: "SW1", part: "push-button", variant: "four-leg", name: "Button" },
  ],
  connections: [
    { from: "board.D26", to: "R1.1" },
    { from: "R1.2", to: "LED1.A" },
    { from: "LED1.K", to: "board.GND" },
    { from: "SW1.A", to: "board.D27", note: "Uses the internal pull-up." },
    { from: "SW1.B", to: "board.GND" },
  ],
  behavior: { summary: "Blink the LED every half second. While the button is held, keep it lit." },
} as IGORPlan;

export const BLINK_BUTTON_GUIDE: FixtureGuide = {
  id: "blink-button-preview",
  title: "Blink + button",
  plan,
  provenance: "hand-authored-fixture",
  trustNote:
    "Draft layout. Every hole here was planned on paper and has not yet been checked on a real board.",
  alive: { blinkMs: 500, buttonRef: "SW1", ledRef: "LED1", whilePressed: "on" },
  judgeDemo: { startAt: "w-sw-gnd", faultId: "wire:W3:to:A.g24" },
  stages: [
    {
      id: "board",
      name: "Board and ground rail",
      items: [
        {
          type: "step",
          id: "boards",
          text: "Put two breadboards side by side, touching, with row 1 at the top.",
          hint: "The ESP32 is too wide for one breadboard. It will bridge the two.",
          action: { kind: "boards" },
          callouts: [],
        },
        {
          type: "step",
          id: "devkit",
          text: "Press the ESP32 in: left pins into column j of the left board, right pins into column a of the right board, rows 5 to 19.",
          hint: "Antenna end toward row 1, USB socket toward you. Leave the USB cable unplugged.",
          action: {
            kind: "devkit",
            devkit: {
              board: "esp32-devkit-v1-30pin",
              headers: [
                { header: "left", firstHole: "A.j5" },
                { header: "right", firstHole: "B.a5" },
              ],
              usbEnd: "bottom",
            },
          },
          callouts: ["A.j5", "B.a5"],
        },
        {
          type: "step",
          id: "w-gnd",
          text: "Black wire: from row 18, column f (in line with the GND pin) to the − rail on the left edge.",
          hint: "The − rail has the blue line. Any hole in it level with row 18 will do.",
          action: {
            kind: "wire",
            wire: { id: "W1", from: "A.f18", to: "A.L-18", colour: "black", net: "GND" },
          },
          callouts: ["A.f18", "A.L-18"],
        },
        {
          type: "gate",
          id: "gate-gnd-rail",
          title: "Ground reaches the whole rail",
          phase: "unpowered",
          mode: "continuity",
          red: { pin: "left.GND" },
          black: { hole: "A.L-61" },
          redText: "Red probe on the ESP32's GND pin, left side, row 18.",
          blackText: "Black probe in the − rail at the far end, beside row 61.",
          expectFrom: { layout: "continuity" },
          why: "Every black wire later lands on this rail. If ground does not reach the far end, nothing below it will work.",
          faults: [
            {
              id: "gnd-row-off",
              reading: "No beep (OL)",
              text: "The black wire's top end may be one hole off. It belongs in row 18, column f, in line with GND.",
              suspect: { kind: "wire", id: "W1" },
              shouldBe: "A.f18",
            },
            {
              id: "gnd-plus-rail",
              reading: "Still no beep",
              text: "The rail end may be in the + rail (red line). Move it one hole over, into the − rail with the blue line.",
              suspect: { kind: "wire", id: "W1" },
              shouldBe: "A.L-18",
            },
            {
              id: "gnd-wire-missing",
              reading: "Still no beep",
              text: "The black wire may be missing, or not pushed fully into its holes.",
              suspect: { kind: "wire", id: "W1" },
            },
            {
              id: "gnd-split-rail",
              reading: "Beeps near row 18, silent at row 61",
              text: "Some breadboards split each rail in the middle: look for a break in the blue line. Bridge the two halves with a short black wire.",
              suspect: { kind: "rail", hole: "A.L-31" },
            },
          ],
        },
      ],
    },
    {
      id: "led",
      name: "LED",
      items: [
        {
          type: "step",
          id: "r1",
          text: "Resistor: one leg into row 13, column f (the D26 row), the other into row 13, column e, across the middle channel.",
          hint: "Either way round. Bands read red, red, brown, gold.",
          action: {
            kind: "part",
            part: {
              ref: "R1",
              part: "resistor",
              legs: [
                { pin: "1", hole: "A.f13", net: "D26" },
                { pin: "2", hole: "A.e13", net: "LED1.A" },
              ],
            },
          },
          callouts: ["A.f13", "A.e13"],
        },
        {
          type: "step",
          id: "led1",
          text: "LED: push the long leg into row 13, column c, and the short leg into row 15, column c.",
          hint: "Spread the legs a little so they skip row 14. The short leg is on the side where the rim is flat.",
          action: {
            kind: "part",
            part: {
              ref: "LED1",
              part: "led-5mm",
              legs: [
                { pin: "A", hole: "A.c13", net: "LED1.A" },
                { pin: "K", hole: "A.c15", net: "GND" },
              ],
            },
          },
          callouts: ["A.c13", "A.c15"],
        },
        {
          type: "step",
          id: "w-led-gnd",
          text: "Black wire: from row 15, column a to the − rail beside row 15.",
          action: {
            kind: "wire",
            wire: { id: "W2", from: "A.a15", to: "A.L-15", colour: "black", net: "GND" },
          },
          callouts: ["A.a15", "A.L-15"],
        },
        {
          type: "gate",
          id: "gate-r1",
          title: "220 Ω from D26 to the LED",
          phase: "unpowered",
          mode: "resistance",
          red: { pin: "left.D26" },
          black: { leg: { ref: "LED1", pin: "A" } },
          redText: "Red probe on the ESP32's D26 pin, left side, row 13.",
          blackText: "Black probe on the LED's long leg.",
          expectFrom: { rule: "resistor:R1" },
          toleranceFrom: "R1",
          why: "This proves the resistor is 220 Ω and sits between D26 and the LED. 220 Ω and 2.2 kΩ differ by one colour band.",
          faults: [
            {
              id: "r1-pin-row",
              reading: "OL",
              text: "The resistor's leg near the ESP32 may be one hole off. It belongs in row 13, column f, the D26 row.",
              suspect: { kind: "part", ref: "R1" },
              shouldBe: "A.f13",
            },
            {
              id: "r1-led-row",
              reading: "OL",
              text: "The resistor's other leg may be one hole off. It belongs in row 13, column e, the LED's row.",
              suspect: { kind: "part", ref: "R1" },
              shouldBe: "A.e13",
            },
            {
              id: "led-long-leg",
              reading: "OL",
              text: "The LED's long leg may be one hole off. It belongs in row 13, column c, in line with the resistor.",
              suspect: { kind: "part", ref: "LED1" },
              shouldBe: "A.c13",
            },
            {
              id: "led-reversed",
              reading: "OL",
              text: "The LED may be the wrong way round: the long leg goes in row 13, toward the resistor; the flat side faces row 15.",
              suspect: { kind: "part", ref: "LED1" },
            },
            {
              id: "r1-ten-times",
              reading: "About 2.2 kΩ or about 22 Ω",
              fromCard: { part: "resistor", check: "value", index: 0 },
              suspect: { kind: "part", ref: "R1" },
            },
            {
              id: "r1-same-strip",
              reading: "Near 0 Ω, or the meter beeps",
              text: "Both resistor legs may be on the same side of the channel. One leg must be in column f, the other in column e.",
              suspect: { kind: "part", ref: "R1" },
            },
            {
              id: "r1-fingers",
              reading: "Drifts, or a little low",
              fromCard: { part: "resistor", check: "value", index: 1 },
              suspect: { kind: "part", ref: "R1" },
            },
          ],
        },
        {
          type: "gate",
          id: "gate-led-gnd",
          title: "The LED's short leg reaches ground",
          phase: "unpowered",
          mode: "continuity",
          red: { leg: { ref: "LED1", pin: "K" } },
          black: { pin: "left.GND" },
          redText: "Red probe on the LED's short leg.",
          blackText: "Black probe on the ESP32's GND pin, left side, row 18.",
          expectFrom: { rule: "gnd-cont:LED1.K:GND" },
          why: "The LED's current comes back through this path. Without it the LED never lights.",
          faults: [
            {
              id: "led-short-leg",
              reading: "No beep (OL)",
              text: "The LED's short leg may be one hole off. It belongs in row 15, column c.",
              suspect: { kind: "part", ref: "LED1" },
              shouldBe: "A.c15",
            },
            {
              id: "w2-row-off",
              reading: "No beep",
              text: "The black wire's end may be one hole off. It belongs in row 15, column a, the LED's short-leg row.",
              suspect: { kind: "wire", id: "W2" },
              shouldBe: "A.a15",
            },
            {
              id: "w2-plus-rail",
              reading: "No beep",
              text: "The black wire may be in the + rail (red line). Move it into the − rail with the blue line.",
              suspect: { kind: "wire", id: "W2" },
              shouldBe: "A.L-15",
            },
            {
              id: "w2-missing",
              reading: "No beep",
              text: "The black wire may be missing, or not pushed fully into its holes.",
              suspect: { kind: "wire", id: "W2" },
            },
          ],
        },
      ],
    },
    {
      id: "button",
      name: "Button",
      items: [
        {
          type: "step",
          id: "sw1",
          text: "Button: press it across the middle channel, legs in rows 23 and 25, columns e and f.",
          hint: "Push firmly; the bent legs resist at first.",
          action: {
            kind: "part",
            part: {
              ref: "SW1",
              part: "push-button",
              legs: [
                { pin: "A", hole: "A.e23", net: "D27" },
                { pin: "A", hole: "A.f23", net: "D27" },
                { pin: "B", hole: "A.e25", net: "GND" },
                { pin: "B", hole: "A.f25", net: "GND" },
              ],
            },
          },
          callouts: ["A.e23", "A.f25"],
        },
        {
          type: "step",
          id: "w-d27",
          text: "Purple wire: from row 14, column g (the D27 row) down to row 23, column g.",
          hint: "It lands in line with the button's top legs.",
          action: {
            kind: "wire",
            wire: { id: "W3", from: "A.g14", to: "A.g23", colour: "signal", signalIndex: 0, net: "D27" },
          },
          callouts: ["A.g14", "A.g23"],
        },
        {
          type: "step",
          id: "w-sw-gnd",
          text: "Black wire: from row 25, column a to the − rail beside row 25.",
          action: {
            kind: "wire",
            wire: { id: "W4", from: "A.a25", to: "A.L-25", colour: "black", net: "GND" },
          },
          callouts: ["A.a25", "A.L-25"],
        },
        {
          type: "gate",
          id: "gate-sw1-open",
          title: "The button is open until pressed",
          phase: "unpowered",
          mode: "continuity",
          red: { pin: "left.D27" },
          black: { pin: "left.GND" },
          redText: "Red probe on the ESP32's D27 pin, left side, row 14.",
          blackText: "Black probe on its GND pin, row 18. Do not press the button.",
          expectFrom: { rule: "card:SW1:open-when-released" },
          why: "If it beeps now, D27 is tied to ground all the time and the button will never be seen.",
          faults: [
            {
              id: "sw1-quarter-turn",
              reading: "Beeps without pressing",
              fromCard: { part: "push-button", check: "open-when-released", index: 0 },
              suspect: { kind: "part", ref: "SW1" },
            },
          ],
        },
        {
          type: "gate",
          id: "gate-sw1-pressed",
          title: "The button closes when pressed",
          phase: "unpowered",
          mode: "continuity",
          red: { pin: "left.D27" },
          black: { pin: "left.GND" },
          redText: "Red probe on the ESP32's D27 pin, left side, row 14.",
          blackText: "Black probe on its GND pin, row 18. Hold the button down.",
          expectFrom: { rule: "card:SW1:closed-when-pressed" },
          hold: "SW1",
          why: "A beep while pressed proves both wires reach the button. Without it, pressing does nothing.",
          faults: [
            {
              id: "w3-row-off",
              reading: "No beep while pressed (OL)",
              text: "The purple wire's lower end may be one row off. It belongs in row 23, in line with the button's top legs.",
              suspect: { kind: "wire", id: "W3" },
              shouldBe: "A.g23",
            },
            {
              id: "sw1-not-seated",
              reading: "No beep while pressed",
              fromCard: { part: "push-button", check: "closed-when-pressed", index: 0 },
              suspect: { kind: "part", ref: "SW1" },
            },
            {
              id: "w3-pin-row",
              reading: "No beep while pressed",
              text: "The purple wire's top end may be one hole off. It belongs in row 14, column g, the D27 row.",
              suspect: { kind: "wire", id: "W3" },
              shouldBe: "A.g14",
            },
            {
              id: "w3-missing",
              reading: "No beep while pressed",
              text: "The purple wire may be missing, or not pushed fully into its holes.",
              suspect: { kind: "wire", id: "W3" },
            },
            {
              id: "w4-row-off",
              reading: "No beep while pressed",
              text: "The black wire's end may be one hole off. It belongs in row 25, column a, the button's bottom row.",
              suspect: { kind: "wire", id: "W4" },
              shouldBe: "A.a25",
            },
            {
              id: "w4-plus-rail",
              reading: "No beep while pressed",
              text: "The black wire may be in the + rail (red line). Move it into the − rail with the blue line.",
              suspect: { kind: "wire", id: "W4" },
              shouldBe: "A.L-25",
            },
            {
              id: "w4-missing",
              reading: "No beep while pressed",
              text: "The black wire from the button may be missing, or not pushed fully in.",
              suspect: { kind: "wire", id: "W4" },
            },
            {
              id: "sw1-leg-top",
              reading: "No beep while pressed",
              text: "The button's top-right leg may be one hole off. It belongs in row 23, column f, in line with the purple wire.",
              suspect: { kind: "part", ref: "SW1" },
              shouldBe: "A.f23",
            },
            {
              id: "sw1-leg-bottom",
              reading: "No beep while pressed",
              text: "The button's bottom-left leg may be one hole off. It belongs in row 25, column e, in line with the black wire.",
              suspect: { kind: "part", ref: "SW1" },
              shouldBe: "A.e25",
            },
          ],
        },
      ],
    },
    {
      id: "power",
      name: "Power on",
      items: [
        {
          type: "step",
          id: "plug-usb",
          text: "All checks passed. Now plug the USB cable into the ESP32.",
          hint: "The red power light on the ESP32 should come on.",
          action: { kind: "plug-usb" },
          callouts: [],
        },
        {
          type: "step",
          id: "alive",
          text: "It's alive! The LED blinks. Hold the button and it stays lit.",
          hint: "Try it on the drawing: press and hold the button.",
          action: { kind: "alive" },
          callouts: [],
        },
      ],
    },
  ],
};
