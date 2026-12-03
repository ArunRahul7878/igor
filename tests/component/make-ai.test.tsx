// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXAMPLES } from "../../app/check/examples";
import { baseContext, notifyMyPartsChanged } from "../../app/check/library";
import MakeClient from "../../app/make/make-client";
import { mapSketchToCard, saveOwnCard } from "../../src/ownparts";
import { GUIDE_PLAN_KEY } from "../../src/render/build-link";

const originalFetch = globalThis.fetch;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  notifyMyPartsChanged();
});

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  localStorage.clear();
  sessionStorage.clear();
  notifyMyPartsChanged();
  vi.restoreAllMocks();
});

describe("/make own parts group and hosted AI box (FIX-ROUND-2 item 5)", () => {
  it("puts 'Your parts' with saved parts and 'Add a part' tile above 'IGOR's parts'", () => {
    const waterCard = mapSketchToCard({
      sketch: {
        igor_part: "1.0",
        name: "Water level sensor",
        printed: ["+ - S"],
        body_colour: "#c0392b",
        size_mm: { w: 20, h: 60 },
        pins: [
          { label: "+", role: "power" },
          { label: "-", role: "ground" },
          { label: "S", role: "analog_out" },
        ],
        supply: { min_v: 3.3, max_v: 5 },
        output_level: "follows_supply",
        current_ma: 20,
        i2c_address: null,
        notes: [],
      },
      draftedOn: "2026-12-01",
      takenIds: new Set(baseContext.library.partCards.keys()),
    });
    saveOwnCard(waterCard, baseContext.validator);
    notifyMyPartsChanged();

    render(<MakeClient aiEnabled={false} />);

    const ownGroup = screen.getByTestId("shelf-own-parts");
    const builtInGroup = screen.getByTestId("shelf-builtin-parts");
    expect(ownGroup.compareDocumentPosition(builtInGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(within(ownGroup).getByText("Your parts")).toBeTruthy();
    expect(within(ownGroup).getByRole("button", { name: "Add Water level sensor" })).toBeTruthy();
    expect(within(ownGroup).getByRole("link", { name: /Add a part/i }).getAttribute("href")).toBe("/parts");
    expect(within(builtInGroup).getByText("IGOR's parts")).toBeTruthy();
    expect(within(builtInGroup).getByRole("button", { name: "Add LED" })).toBeTruthy();

    // All 8 built-in parts from the parts pack appear under "IGOR's parts" with readable names.
    for (const label of [
      "motion sensor",
      "rain sensor",
      "water sensor",
      "light sensor",
      "touch sensor",
      "sound sensor",
      "vibration sensor",
      "relay",
    ]) {
      expect(within(builtInGroup).getByRole("button", { name: `Add ${label}` })).toBeTruthy();
      expect(within(ownGroup).queryByRole("button", { name: `Add ${label}` })).toBeNull();
    }
  });

  it("with AI on: leads What should it do? with text box, sends picked parts to /api/ai, goes to /sheets/plan, and keeps rules closed below", async () => {
    const safePlan = (EXAMPLES.find((e) => e.id === "blink-button") ?? EXAMPLES[0]).plan;
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, text: JSON.stringify(safePlan) }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const onNav = vi.fn();
    const user = userEvent.setup();
    render(<MakeClient aiEnabled={true} onNavigateToSheets={onNav} />);

    await user.click(screen.getByRole("button", { name: "Add LED" }));
    await user.click(screen.getByRole("button", { name: "Add button" }));

    const ideaBox = screen.getByLabelText("Say what it should do") as HTMLTextAreaElement;
    expect(ideaBox.placeholder).toContain("buzz when there is no water");

    const rulesFold = screen.getByTestId("make-rules-by-hand") as HTMLDetailsElement;
    expect(rulesFold.open).toBe(false);
    expect(within(rulesFold).getByText("Set the rules by hand")).toBeTruthy();

    await user.type(ideaBox, "light the LED while the button is pressed");
    await user.click(screen.getByRole("button", { name: "Make my plan" }));

    await waitFor(() => expect(onNav).toHaveBeenCalledTimes(1));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/ai");
    const sent = JSON.parse(String(init.body)) as {
      job: string;
      project: string;
      parts: string[];
    };
    expect(sent.job).toBe("plan");
    expect(sent.project).toBe("light the LED while the button is pressed");
    expect(sent.parts).toEqual(["led-5mm", "push-button"]);
    expect(sessionStorage.getItem(GUIDE_PLAN_KEY)).not.toBeNull();
  });
});
