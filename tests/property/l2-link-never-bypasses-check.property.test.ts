// @vitest-environment jsdom
// Feature: mcp-sheets, Property L2: A link never bypasses a check
// **Validates: Requirements 14.2, 14.3, 14.7, 22.3**
//
// Each generated plan is opened twice in PasteFlow: once through a #plan= link and once pasted and
// submitted with the "Check it" button. What the page shows (problems, fixes, unknown-part prompts,
// refusals), whether it hands off to the sheets, and what it stores for them must be identical.
// The findings are not recomputed here: the pasted path is the reference.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import fc from "fast-check";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import PasteFlow from "../../app/check/paste-flow";
import { encodePlanLink } from "../../src/connect/plan-link";
import type { IGORPlan } from "../../src/parts";
import { arbAnyPlan } from "./arbitraries/mcp-inputs";
import { arbFault } from "./arbitraries/rule-plan";
import { fcParams } from "./helpers/fc-config";

interface Outcome {
  html: string;
  navigated: number;
  stored: Array<[string, string | null]>;
}

const STORE_KEYS = () =>
  Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i) as string).sort();

function reset(): void {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, "", "/check");
}

function snapshot(container: HTMLElement, navigated: number): Outcome {
  return {
    html: container.innerHTML,
    navigated,
    stored: STORE_KEYS().map((k) => [k, sessionStorage.getItem(k)] as [string, string | null]),
  };
}

function viaLink(linkText: string): Outcome {
  reset();
  window.history.replaceState(null, "", `/check#plan=${linkText}`);
  let navigated = 0;
  const { container } = render(
    createElement(PasteFlow, { prompt: null, onNavigateToSheets: () => void navigated++ }),
  );
  // The link is read once on mount and removed afterwards.
  expect(window.location.hash).toBe("");
  return snapshot(container, navigated);
}

function viaPaste(plan: IGORPlan): Outcome {
  reset();
  let navigated = 0;
  const { container } = render(
    createElement(PasteFlow, { prompt: null, onNavigateToSheets: () => void navigated++ }),
  );
  fireEvent.change(screen.getByLabelText("The AI's answer"), {
    target: { value: JSON.stringify(plan, null, 2) },
  });
  act(() => {
    fireEvent.click(screen.getByRole("button", { name: "Check it" }));
  });
  return snapshot(container, navigated);
}

const arbFaulted = arbAnyPlan.chain((plan) => arbFault(plan).map((f) => f.plan));
// The generator's own bound: plans too long for a link are not link inputs (the codec refuses them).
const arbLinkable = fc
  .oneof(arbAnyPlan, arbFaulted)
  .filter((plan) => encodePlanLink(plan).ok);

afterEach(reset);

describe("Property L2: a link never bypasses a check", () => {
  it("a plan opened from #plan= shows what the same plan pasted shows", { timeout: 1_800_000 }, () => {
    fc.assert(
      fc.property(arbLinkable, (plan) => {
        const encoded = encodePlanLink(plan);
        if (!encoded.ok) return;
        const linked = viaLink(encoded.text);
        const pasted = viaPaste(JSON.parse(JSON.stringify(plan)) as IGORPlan);
        expect(linked).toEqual(pasted);
      }),
      fcParams(),
    );
  });
});
