/**
 * HAND-AUTHORED, TEMPORARY FIXTURE.
 *
 * Guided build for "Blink + button" on the 30-pin ESP32 DevKit V1, written by
 * hand (by a Claude agent, 2026-11-29) so the breadboard view can be built
 * before the planner (spec 3) exists. When the planner produces a BuildGuide,
 * delete this file and feed the page from the planner instead.
 *
 * Nothing here is verified. Every hole was chosen on paper and must be checked
 * on a real pair of breadboards with a real DevKit before anyone relies on it.
 *
 * Pin choice: `data/plans/examples/blink-button.igor.json` was not on main when
 * this was written, so the pins are D23 (LED) and D19 (button): the first two
 * entries of the board profile's `planner.assignment_order`. The plan below
 * passes `checkPlan` with no findings (see the fixture test).
 *
 * Layout, right breadboard (B) unless noted. DevKit pins sit in column j of
 * board A and column a of board B, rows 5 to 19, antenna toward row 1.
 *   R1    e5 (D23 strip) -> f5, across the centre channel
 *   LED1  A (long leg) h5, K (short leg, flat side) h7 (legs spread over row 6)
 *   W2    black, j7 -> right − rail beside row 7
 *   SW1   legs e23, f23 (pin A side) and e25, f25 (pin B side), across the channel
 *   W3    purple, d10 (D19 strip) -> d23, routed along the channel
 *   W4    black, j25 -> right − rail beside row 25
 *   W1    black, b18 (DevKit GND strip) -> right − rail beside row 18
 */
import type { IGORPlan } from "../../parts";
import type { BuildGuide } from "../guide";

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
    { from: "board.D23", to: "R1.1" },
    { from: "R1.2", to: "LED1.A" },
    { from: "LED1.K", to: "board.GND" },
    { from: "SW1.A", to: "board.D19", note: "Uses the internal pull-up." },
    { from: "SW1.B", to: "board.GND" },
  ],
  behavior: { summary: "Blink the LED every half second. While the button is held, keep it lit." },
} as IGORPlan;

export const BLINK_BUTTON_GUIDE: BuildGuide = {
  id: "blink-button-preview",
  title: "Blink + button",
  plan,
  provenance: "hand-authored-fixture",
  trustNote:
    "Draft layout. Every hole here was planned on paper and has not yet been checked on a real board.",
  alive: { blinkMs: 500, buttonRef: "SW1", ledRef: "LED1", whilePressed: "on" },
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
          text: "Black wire: from row 18, column b (beside the GND pin) to the − rail on the right edge.",
          hint: "The − rail has the blue line. Any hole in it level with row 18 will do.",
          action: {
            kind: "wire",
            wire: { id: "W1", from: "B.b18", to: "B.R-18", colour: "black", net: "GND" },
          },
          callouts: ["B.b18", "B.R-18"],
        },
        {
          type: "gate",
          id: "gate-gnd-rail",
          title: "Ground reaches the whole rail",
          phase: "unpowered",
          mode: "continuity",
          red: { pin: "right.GND" },
          black: { hole: "B.R-61" },
          redText: "Red probe on the ESP32's GND pin, right side, row 18.",
          blackText: "Black probe in the − rail at the far end, beside row 61.",
          expectFrom: { layout: "continuity" },
          why: "Every black wire later lands on this rail. If ground does not reach the far end, nothing below it will work.",
          faults: [
            {
              id: "gnd-row-off",
              reading: "No beep",
              text: "This wire may be one hole off: its top end should be in row 18, beside GND, not row 17 or 19.",
              suspect: { kind: "wire", id: "W1" },
              shouldBe: "B.b18",
            },
            {
              id: "gnd-plus-rail",
              reading: "Still no beep",
              text: "The rail end may be in the + rail (red line). Move it one hole out, into the − rail with the blue line.",
              suspect: { kind: "wire", id: "W1" },
              shouldBe: "B.R-18",
            },
            {
              id: "gnd-split-rail",
              reading: "Beeps near row 18, silent at row 61",
              text: "Some breadboards split each rail in the middle: look for a break in the blue line. Bridge the two halves with a short black wire.",
              suspect: { kind: "rail", hole: "B.R-31" },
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
          text: "Resistor: one leg into row 5, column e, the other into row 5, column f, across the middle channel.",
          hint: "Either way round. Bands read red, red, brown, gold.",
          action: {
            kind: "part",
            part: {
              ref: "R1",
              part: "resistor",
              legs: [
                { pin: "1", hole: "B.e5", net: "D23" },
                { pin: "2", hole: "B.f5", net: "LED1.A" },
              ],
            },
          },
          callouts: ["B.e5", "B.f5"],
        },
        {
          type: "step",
          id: "led1",
          text: "LED: push the long leg into row 5, column h, and the short leg into row 7, column h.",
          hint: "Spread the legs a little so they skip row 6. The short leg is on the side where the rim is flat.",
          action: {
            kind: "part",
            part: {
              ref: "LED1",
              part: "led-5mm",
              legs: [
                { pin: "A", hole: "B.h5", net: "LED1.A" },
                { pin: "K", hole: "B.h7", net: "GND" },
              ],
            },
          },
          callouts: ["B.h5", "B.h7"],
        },
        {
          type: "step",
          id: "w-led-gnd",
          text: "Black wire: from row 7, column j to the − rail beside row 7.",
          action: {
            kind: "wire",
            wire: { id: "W2", from: "B.j7", to: "B.R-7", colour: "black", net: "GND" },
          },
          callouts: ["B.j7", "B.R-7"],
        },
        {
          type: "gate",
          id: "gate-r1",
          title: "The resistor is 220 Ω",
          phase: "unpowered",
          mode: "resistance",
          red: { hole: "B.e5" },
          black: { hole: "B.f5" },
          redText: "Red probe on the resistor leg in row 5, column e.",
          blackText: "Black probe on the other leg, row 5, column f.",
          expectFrom: { rule: "resistor:R1" },
          toleranceFrom: "R1",
          why: "220 Ω and 2.2 kΩ differ by one colour band. Too small a resistor can burn out the LED or the pin.",
          faults: [
            {
              id: "r1-ten-times",
              reading: "About 2.2 kΩ or about 22 Ω",
              fromCard: { part: "resistor", check: "value", index: 0 },
              suspect: { kind: "part", ref: "R1" },
            },
            {
              id: "r1-same-strip",
              reading: "Near 0 Ω, or the meter beeps",
              text: "Both legs may be on the same side of the channel. One leg must be in column e, the other in column f.",
              suspect: { kind: "part", ref: "R1" },
              shouldBe: "B.f5",
            },
            {
              id: "r1-fingers",
              reading: "Drifts, or a little low",
              fromCard: { part: "resistor", check: "value", index: 1 },
              suspect: { kind: "part", ref: "R1" },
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
                { pin: "A", hole: "B.e23", net: "D19" },
                { pin: "A", hole: "B.f23", net: "D19" },
                { pin: "B", hole: "B.e25", net: "GND" },
                { pin: "B", hole: "B.f25", net: "GND" },
              ],
            },
          },
          callouts: ["B.e23", "B.f25"],
        },
        {
          type: "step",
          id: "w-d19",
          text: "Purple wire: from row 10, column d (beside D19) down to row 23, column d.",
          hint: "Run it along the middle channel so it stays clear of the ESP32's pins.",
          action: {
            kind: "wire",
            wire: { id: "W3", from: "B.d10", to: "B.d23", colour: "signal", signalIndex: 0, net: "D19", via: "channel" },
          },
          callouts: ["B.d10", "B.d23"],
        },
        {
          type: "step",
          id: "w-sw-gnd",
          text: "Black wire: from row 25, column j to the − rail beside row 25.",
          action: {
            kind: "wire",
            wire: { id: "W4", from: "B.j25", to: "B.R-25", colour: "black", net: "GND" },
          },
          callouts: ["B.j25", "B.R-25"],
        },
        {
          type: "gate",
          id: "gate-sw1-open",
          title: "The button is open until pressed",
          phase: "unpowered",
          mode: "continuity",
          red: { pin: "right.D19" },
          black: { pin: "right.GND" },
          redText: "Red probe on the ESP32's D19 pin, right side, row 10.",
          blackText: "Black probe on its GND pin, row 18. Do not press the button.",
          expectFrom: { rule: "card:SW1:open-when-released" },
          why: "If it beeps now, D19 is tied to ground all the time and the button will never be seen.",
          faults: [
            {
              id: "sw1-quarter-turn",
              reading: "Beeps without pressing",
              fromCard: { part: "push-button", check: "open-when-released", index: 0 },
              suspect: { kind: "part", ref: "SW1" },
            },
            {
              id: "sw1-wire-row",
              reading: "Still beeps",
              text: "The purple wire may be one hole off: its lower end should be in row 23, not row 25 where ground is.",
              suspect: { kind: "wire", id: "W3" },
              shouldBe: "B.d23",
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
