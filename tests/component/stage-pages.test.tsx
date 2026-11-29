// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// No module mock here: the fast tier shares modules between files (isolate: false), so the
// page is rendered straight from its build with an empty query.
import GuidedBuild from "../../app/build/guided-build";
import { EXAMPLES } from "../../app/check/examples";
import { context } from "../../app/check/library";
import type { IGORPlan } from "../../src/parts";
import { planVerdict } from "../../src/render/plan-verdict";
import { plannedBuild } from "../../src/render/planner-guide";

function plantAlarm() {
  const example = EXAMPLES.find((e) => e.id === "plant-alarm");
  if (example === undefined) throw new Error("no plant-alarm example");
  const r = plannedBuild("plant-alarm", planVerdict(example.plan as IGORPlan, context).plan, context);
  if (!r.ok) throw new Error(r.codes.join(", "));
  return r.build;
}

afterEach(cleanup);

describe("stage pages: the default view of a build", () => {
  it("plant alarm is six pages; a page is answered check by check, then the next stage opens", async () => {
    const user = userEvent.setup();
    render(<GuidedBuild build={plantAlarm()} params={new URLSearchParams("")} />);
    expect(screen.getByText("page 1 / 6")).toBeTruthy();
    expect(screen.getByText(/Stage 1 of 6: Power rails/)).toBeTruthy();
    // Only the required checks count: one on the power rails page.
    const next = screen.getByRole("button", { name: "1 check to go" });
    expect((next as HTMLButtonElement).disabled).toBe(true);
    for (const b of screen.getAllByRole("button", { name: "Reading OK" })) await user.click(b);
    await user.click(screen.getByRole("button", { name: "Next stage" }));
    expect(screen.getByText(/Stage 2 of 6: Buzzer/)).toBeTruthy();
    // The wires of the stage are a numbered table; wire by wire is a drill-down.
    expect(screen.getByRole("table", { name: /Wires of this stage/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Guide me wire by wire" }));
    expect(screen.getByRole("button", { name: "Whole stage" })).toBeTruthy();
  });

  it("asks for the required checks only; the rest wait in a fold; a failed self-test opens the likely checks", async () => {
    const user = userEvent.setup();
    render(<GuidedBuild build={plantAlarm()} params={new URLSearchParams("page=4")} />);
    expect(screen.getByText(/Stage 4 of 6: Button/)).toBeTruthy();
    // The label line and the self-test: two checks, not nine.
    expect(screen.getByRole("button", { name: "2 checks to go" })).toBeTruthy();
    expect(screen.getByText(/More checks if something is not working \(\d+\)/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "They match" }));
    const power = screen.getByRole("region", { name: "Checks with power" });
    const failBtn = power.querySelector('button[aria-label="Not what I see"]') as HTMLButtonElement;
    await user.click(failBtn);
    expect(screen.getByText(/most likely first/)).toBeTruthy();
    // The first suggestion is the planner's first troubleshooting gate for the button's self-test.
    expect(screen.getByText(/the button's other side to the board's GND pin/)).toBeTruthy();
  });

  it("the virtual bench reads through the lab: nothing wrong on the correct build, an undecidable check never shown as passed", async () => {
    const user = userEvent.setup();
    render(<GuidedBuild build={plantAlarm()} params={new URLSearchParams("page=3")} />);
    expect(screen.getByText(/then 1 label check, 3 meter checks and 1 check with USB in/)).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: /No hardware: virtual bench/ }));
    const before = screen.getByRole("region", { name: "Checks before power" });
    expect(before.textContent).not.toMatch(/wrong/i);
    // Each required meter check either passes (perhaps on an assumed-healthy part) or says it cannot be simulated.
    const rows = before.querySelectorAll("li");
    for (const r of rows) expect(r.textContent).toMatch(/pass|cannot simulate/i);
    for (const r of rows) if (/cannot simulate/i.test(r.textContent ?? "")) expect(r.textContent).not.toMatch(/\bpass\b/i);
  });
});
