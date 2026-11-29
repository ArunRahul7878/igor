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
    const next = screen.getByRole("button", { name: /checks to go/ });
    expect((next as HTMLButtonElement).disabled).toBe(true);
    for (const b of screen.getAllByRole("button", { name: "Reading OK" })) await user.click(b);
    await user.click(screen.getByRole("button", { name: "Next stage" }));
    expect(screen.getByText(/Stage 2 of 6: Buzzer/)).toBeTruthy();
    // The wires of the stage are a numbered table; wire by wire is a drill-down.
    expect(screen.getByRole("table", { name: /Wires of this stage/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Guide me wire by wire" }));
    expect(screen.getByRole("button", { name: "Whole stage" })).toBeTruthy();
  });
});
