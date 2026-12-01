// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EXAMPLES } from "../../app/check/examples";
import HomeClient from "../../app/start/home-client";
import { loadIgorPrompt } from "../../app/start/prompt-source";
import { GUIDE_PLAN_KEY } from "../../src/render/build-link";

const prompt = loadIgorPrompt();
const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("home page (FIX-ROUND-2 item 8: one front door)", () => {
  it("with AI off: leads with the shared What do you want to build? box, Copy the prompt for my AI, and three quiet links", () => {
    render(<HomeClient prompt={prompt} aiEnabled={false} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/IGOR checks it, fixes it/);
    expect(screen.getByRole("img", { name: /Breadboard drawing/ })).toBeTruthy();
    expect(screen.getByLabelText("What do you want to build?")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Make my plan" })).toBeNull();
    expect(screen.getByRole("button", { name: "Copy the prompt for my AI" })).toBeTruthy();

    const waysIn = screen.getByRole("navigation", { name: "Ways in" });
    const links = Array.from(waysIn.querySelectorAll("a"));
    expect(links.map((a) => a.textContent)).toEqual([
      "I already have an AI's answer",
      "Pick from parts",
      "See an example",
    ]);
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/check#paste-plan",
      "/make",
      "/check#ex",
    ]);
  });

  it("the one-click proof sits next to the main action, AI on or off, and opens the 5 V example's wiring sheets", () => {
    const { unmount } = render(<HomeClient prompt={prompt} aiEnabled={true} />);
    let actions = screen.getByTestId("main-actions");
    expect(within(actions).getByRole("button", { name: "Make my plan" })).toBeTruthy();
    let proof = within(actions).getByRole("link", { name: "See IGOR catch a 5 V mistake" });
    expect(proof.getAttribute("href")).toBe("/sheets/ultrasonic-no-divider");
    unmount();

    render(<HomeClient prompt={prompt} aiEnabled={false} />);
    actions = screen.getByTestId("main-actions");
    proof = within(actions).getByRole("link", { name: "See IGOR catch a 5 V mistake" });
    expect(proof.getAttribute("href")).toBe("/sheets/ultrasonic-no-divider");
    // A plain link to a page that exists for that example: no typing, no AI call.
    expect(EXAMPLES.some((e) => `/sheets/${e.id}` === proof.getAttribute("href"))).toBe(true);
  });

  it("with AI on: shows Make my plan and goes straight to /sheets/plan on a valid answer", async () => {
    const safePlan = (EXAMPLES.find((e) => e.id === "blink-button") ?? EXAMPLES[0]).plan;
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, text: JSON.stringify(safePlan) }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;

    const onNav = vi.fn();
    const user = userEvent.setup();
    render(<HomeClient prompt={prompt} aiEnabled={true} onNavigateToSheets={onNav} />);

    await user.type(screen.getByLabelText("What do you want to build?"), "A button that lights an LED");
    await user.click(screen.getByRole("button", { name: "Make my plan" }));

    await waitFor(() => expect(onNav).toHaveBeenCalledTimes(1));
    expect(sessionStorage.getItem(GUIDE_PLAN_KEY)).not.toBeNull();
  });

  it("with AI on: shows the AI's refusal text on a no-JSON answer and keeps the typed sentence (FIX-ROUND-3 item 4)", async () => {
    const refusalText = "I cannot design a 24 V motor circuit because IGOR caps external supply at 12 V.";
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, text: refusalText }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<HomeClient prompt={prompt} aiEnabled={true} />);

    const box = screen.getByLabelText("What do you want to build?") as HTMLTextAreaElement;
    await user.type(box, "Run a 24 V workshop motor");
    await user.click(screen.getByRole("button", { name: "Make my plan" }));

    await waitFor(() => expect(screen.getByTestId("ai-plan-refusal")).toBeTruthy());
    const alert = screen.getByTestId("ai-plan-refusal");
    expect(alert.textContent).toContain("The AI did not write a plan. It said:");
    expect(alert.textContent).toContain(refusalText);
    expect(alert.textContent).toContain(
      "Change your description and try again, or copy the prompt for your own AI.",
    );
    expect(box.value).toBe("Run a 24 V workshop motor");
  });

  it("keeps the 30-second demo as a small link and has no jargon on the page", () => {
    render(<HomeClient prompt={prompt} aiEnabled={false} />);
    expect(screen.getByRole("link", { name: "Watch the 30-second demo" }).getAttribute("href")).toBe("/build/preview?demo=judge");
    expect(document.body.textContent).not.toMatch(/\b(fault|net|gate)s?\b/i);
  });
});
