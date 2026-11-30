// @vitest-environment jsdom
/**
 * The Workbench on Blink + button at 390 px (brief workbench): taps go through
 * the real tap path (a click on the board at the hole's drawn position).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("") }));

import BenchPage from "../../app/bench/bench-page";
import { holeXY } from "../../src/render/breadboard/geometry";
import type { IGORPlan } from "../../src/parts";
import { planVerdict } from "../../src/render/plan-verdict";
import { plannedBuild } from "../../src/render/planner-guide";
import { benchSpec, occupant, plannedAll, stripHoles } from "../../src/render/workbench";
import type { BenchSpec, Item } from "../../src/render/workbench";
import { EXAMPLES } from "../../app/check/examples";
import { context } from "../../app/check/library";

const W = 390;
const H = 430;

beforeAll(() => {
  // jsdom has no layout: give every element the phone board's size so the drawing maps taps the way a phone does.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ x: 0, y: 0, left: 0, top: 0, width: W, height: H, right: W, bottom: H, toJSON: () => ({}) }) as DOMRect,
  );
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

function board(): HTMLElement {
  return screen.getByTestId("board");
}

/** Clicks the board where `hole` is drawn under the current camera. */
function tapHole(hole: string): void {
  const [cx, cy, cw] = (board().dataset.camera ?? "").split(",").map(Number);
  const s = W / cw;
  const p = holeXY(hole);
  fireEvent.click(board(), { clientX: (p.x - cx) * s, clientY: (p.y - cy) * s });
}

function pick(id: string): void {
  const chip = document.querySelector(`[data-item="${id}"]`);
  if (chip === null) throw new Error(`no tray chip ${id}`);
  fireEvent.click(chip);
}

const tapButton = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const reaction = () => screen.getByTestId("reaction").textContent ?? "";

/** The planned build of the fixed Blink + button plan, from the planner (no holes typed in here). */
const SPEC: BenchSpec = (() => {
  const ex = EXAMPLES.find((e) => e.id === "blink-button");
  if (ex === undefined) throw new Error("no blink-button example");
  const plan = planVerdict(ex.plan as IGORPlan, context).plan;
  const built = plannedBuild("blink-button", plan, context);
  if (!built.ok) throw new Error(built.sentences.join(" "));
  const s = benchSpec("blink-button", plan, built.build.planner, context);
  if (!s.ok) throw new Error(s.reason);
  return s.spec;
})();
/** Holes to tap for each item: a part's first leg, a wire's two ends. */
const PLAN: Record<string, string[]> = Object.fromEntries(SPEC.items.map((i) => [i.id, i.kind === "part" ? [i.legs[0].hole] : [i.from, i.to]]));
const partOf = (ref: string) => SPEC.items.find((i) => i.kind === "part" && i.ref === ref) as Extract<Item, { kind: "part" }>;
const wireOn = (net: string) => SPEC.items.find((i) => i.kind === "wire" && i.net === net) as Extract<Item, { kind: "wire" }>;

async function start() {
  render(<BenchPage id="blink-button" />);
  await act(async () => {});
}

describe("Workbench, Blink + button, 390 px", () => {
  it("a full correct build tapped out of order ends complete, passes every check and comes alive", async () => {
    await start();
    expect(screen.getByText(/Tap a part or wire below/)).toBeTruthy();
    // Any order: the planner's order reversed, then the first half swapped with the second.
    const rev = SPEC.items.map((i) => i.id).reverse();
    const order = [...rev.slice(Math.floor(rev.length / 2)), ...rev.slice(0, Math.floor(rev.length / 2))];
    for (const id of order) {
      pick(id);
      for (const h of PLAN[id]) tapHole(h);
      expect(reaction()).toMatch(/Right where it goes/);
      const ok = screen.queryByRole("button", { name: "OK" });
      if (ok !== null) fireEvent.click(ok);
    }
    expect(screen.getByText("Everything is in, and it matches the plan")).toBeTruthy();
    tapButton("Ready to power?");
    expect(screen.getByTestId("power-summary").textContent).toMatch(/Built as planned/);
    tapButton("Plug in USB");
    expect(screen.getByText(/It's alive!/)).toBeTruthy();
    expect(screen.getByTestId("run-state").textContent).toMatch(/LED: off/);
    const hold = screen.getAllByRole("button", { name: /^Hold / }).find((b) => b.tagName === "BUTTON") as HTMLElement;
    fireEvent.pointerDown(hold);
    expect(screen.getByTestId("run-state").textContent).toMatch(/LED: lit/);
  });

  it("a wrong placement gets IGOR's reaction, and Move it puts it right", async () => {
    await start();
    const led = partOf("LED1");
    pick(led.id);
    // The long leg in the short leg's planned hole: the LED one hole off, along its own legs.
    tapHole(led.legs[1].hole);
    expect(reaction()).toMatch(/^This (puts the LED's long leg \(\+\)|leaves|joins)/);
    expect(screen.getByText(/IGOR: that (would harm a part|will not work)/i)).toBeTruthy();
    tapButton("Move it");
    expect(screen.getByText(/The green strip is where it should go/)).toBeTruthy();
    tapHole(led.legs[0].hole);
    expect(reaction()).toMatch(/Right where it goes/);
  });

  it("a hole in the same strip is accepted and said so", async () => {
    await start();
    // A wire with both ends in breadboard strips (not a rail), each moved to another free hole of its strip.
    const all = plannedAll(SPEC);
    const w = SPEC.items.find((i) => i.kind === "wire" && !/[LR][+-]/.test(i.from) && !/[LR][+-]/.test(i.to)) as Extract<Item, { kind: "wire" }>;
    const free = (h: string) => stripHoles(SPEC, h).find((x) => x !== h && occupant(SPEC, all, x) === null) as string;
    pick(w.id);
    tapHole(free(w.from));
    tapHole(free(w.to));
    expect(reaction()).toBe("Same strip, same connection. Fine.");
  });

  it("the inspector opens on a part, a wire and an ESP32 pin", async () => {
    await start();
    const r1 = partOf("R1");
    const d26 = wireOn("board:D26");
    pick(r1.id);
    tapHole(r1.legs[0].hole);
    tapButton("OK");
    pick(d26.id);
    tapHole(d26.from);
    tapHole(d26.to);
    tapButton("OK");
    tapHole(r1.legs[1].hole);
    expect(screen.getByTestId("inspect-title").textContent).toMatch(/^Resistor/);
    expect(document.body.textContent).toMatch(/→ pin D26/);
    tapButton("Close");
    // The wire's middle, between its two ends.
    const [cx, cy, cw] = (board().dataset.camera ?? "").split(",").map(Number);
    const a = holeXY(d26.from);
    const b = holeXY(d26.to);
    const s = W / cw;
    fireEvent.click(board(), { clientX: ((a.x + b.x) / 2 - cx) * s, clientY: ((a.y + b.y) / 2 - cy) * s });
    expect(screen.getByTestId("inspect-title").textContent).toMatch(/ wire$/);
    expect(screen.getByText(/The plan joins pin D26 to one leg of the resistor/)).toBeTruthy();
    expect(screen.getByText(/Part of IGOR's fix/)).toBeTruthy();
    tapButton("Close");
    tapHole(SPEC.boardPins.find((p) => p.label === "D12")?.hole ?? "");
    expect(screen.getByTestId("inspect-title").textContent).toBe("Pin D12");
    expect(screen.getByText(/A boot pin/)).toBeTruthy();
    expect(screen.getByText(/IGOR kept it free/)).toBeTruthy();
  });

  it("the meter reads two holes on the bench as built", async () => {
    await start();
    const r1 = partOf("R1");
    pick(r1.id);
    tapHole(r1.legs[0].hole);
    tapButton("Meter");
    // A free hole beside each leg, in the leg's strip.
    const all = { [r1.id]: plannedAll(SPEC)[r1.id] };
    const beside = (h: string) => stripHoles(SPEC, h).find((x) => occupant(SPEC, all, x) === null) as string;
    // The meter starts on the whole board: the first tap zooms to the spot, the next picks the hole.
    for (const h of [beside(r1.legs[0].hole), beside(r1.legs[1].hole)]) {
      tapHole(h);
      tapHole(h);
    }
    expect(screen.getByTestId("meter-reading").textContent).toMatch(/220 Ω, no beep/);
    fireEvent.click(screen.getByRole("button", { name: "Ω" }));
    expect(screen.getByTestId("meter-reading").textContent).toBe("220 Ω");
    expect(screen.getByText(/Meter \(simulated\)/)).toBeTruthy();
  });

  it("places every remaining part and wire in one tap with 'Place everything for me', enables Ready to power, and reverts on one Undo", async () => {
    await start();

    // Place one part manually first, then let "Place everything for me" place the rest.
    const r1 = partOf("R1");
    pick(r1.id);
    tapHole(r1.legs[0].hole);
    tapButton("OK");
    expect(document.querySelectorAll("[data-item]").length).toBe(SPEC.items.length - 1);

    tapButton("Place everything for me");

    // Everything is placed cleanly and Ready to power? passes immediately.
    expect(document.querySelectorAll("[data-item]").length).toBe(0);
    expect(screen.getByText("Everything is in, and it matches the plan")).toBeTruthy();
    tapButton("Ready to power?");
    expect(screen.getByTestId("power-summary").textContent).toMatch(/Built as planned/);
    expect((screen.getByRole("button", { name: "Plug in USB" }) as HTMLButtonElement).disabled).toBe(false);

    // Close power sheet and tap Undo once: takes the whole batch back, keeping R1 placed.
    tapButton("Close");
    tapButton("Undo");
    expect(document.querySelectorAll("[data-item]").length).toBe(SPEC.items.length - 1);
    expect(screen.getByRole("button", { name: "Place everything for me" })).toBeTruthy();
  });

  it("scrolls the parts tray sideways with visible scrollbar, arrow buttons, and edge fades", async () => {
    await start();

    const list = screen.getByTestId("bench-tray-list") as HTMLUListElement;
    // Scrollbar is never hidden via scrollbarWidth: none.
    expect(list.style.scrollbarWidth).not.toBe("none");
    expect(list.className).toContain("bench-tray-scroll");

    // Simulate desktop overflow so scroll arrows and edge fades activate.
    Object.defineProperty(list, "scrollWidth", { value: 960, configurable: true });
    Object.defineProperty(list, "clientWidth", { value: 300, configurable: true });
    let pos = 0;
    Object.defineProperty(list, "scrollLeft", {
      get: () => pos,
      set: (v: number) => {
        pos = Math.max(0, Math.min(660, v));
      },
      configurable: true,
    });
    list.scrollBy = ((opts: ScrollToOptions) => {
      pos = Math.max(0, Math.min(660, pos + (opts.left ?? 0)));
    }) as typeof list.scrollBy;

    fireEvent.scroll(list);
    expect(screen.getByTestId("tray-fade-right")).toBeTruthy();

    const rightBtn = screen.getByRole("button", { name: "Scroll tray right" }) as HTMLButtonElement;
    const leftBtn = screen.getByRole("button", { name: "Scroll tray left" }) as HTMLButtonElement;
    expect(leftBtn.disabled).toBe(true);
    expect(rightBtn.disabled).toBe(false);

    fireEvent.click(rightBtn);
    expect(pos).toBeGreaterThan(0);
    expect(screen.getByTestId("tray-fade-left")).toBeTruthy();
    expect(leftBtn.disabled).toBe(false);

    fireEvent.click(leftBtn);
    expect(pos).toBe(0);
  });
});
