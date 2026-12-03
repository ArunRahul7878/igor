// @vitest-environment jsdom
import { Activity } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EXAMPLES } from "../../app/check/examples";
import PasteFlow from "../../app/check/paste-flow";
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
    expect(screen.getByLabelText("What do you want to build?")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Make my plan" })).toBeNull();
    // Copy the prompt stays the main button, with the one-click example next to it.
    const actions = screen.getByTestId("main-actions");
    expect(within(actions).getByRole("button", { name: "Copy the prompt for my AI" })).toBeTruthy();
    expect(within(actions).getByRole("link", { name: "See IGOR fix an AI's wiring mistake" })).toBeTruthy();

    const waysIn = screen.getByRole("navigation", { name: "Ways in" });
    const links = Array.from(waysIn.querySelectorAll("a"));
    expect(links.map((a) => a.textContent)).toEqual([
      "I already have an AI's answer",
      "Pick from parts",
      "More examples",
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
    let proof = within(actions).getByRole("link", { name: "See IGOR fix an AI's wiring mistake" });
    expect(proof.getAttribute("href")).toBe("/sheets/ultrasonic-no-divider");
    unmount();

    render(<HomeClient prompt={prompt} aiEnabled={false} />);
    actions = screen.getByTestId("main-actions");
    proof = within(actions).getByRole("link", { name: "See IGOR fix an AI's wiring mistake" });
    expect(proof.getAttribute("href")).toBe("/sheets/ultrasonic-no-divider");
    // A plain link to a page that exists for that example: no typing, no AI call.
    expect(EXAMPLES.some((e) => `/sheets/${e.id}` === proof.getAttribute("href"))).toBe(true);
  });

  it("with AI on: three quiet links under the box, everything else in the footer, Copy the prompt out of the box", () => {
    render(<HomeClient prompt={prompt} aiEnabled={true} />);
    const waysIn = screen.getByRole("navigation", { name: "Ways in" });
    expect(Array.from(waysIn.querySelectorAll("a, button")).map((a) => a.textContent)).toEqual([
      "I already have an AI's answer",
      "Pick from parts",
      "More examples",
    ]);

    const footer = screen.getByRole("contentinfo");
    expect(Array.from(footer.querySelectorAll("a, button")).map((a) => a.textContent)).toEqual([
      "Connect a board",
      "Try the 30-second demo",
      "Copy the prompt for my own AI",
      "GitHub",
    ]);
    expect(within(footer).getByRole("link", { name: "Connect a board" }).getAttribute("href")).toBe("/connect");
    // Only one Copy the prompt control while IGOR's AI is working: the quiet one in the footer.
    expect(screen.getAllByRole("button", { name: "Copy the prompt for my own AI" }).length).toBe(1);
    // Between the header and the footer the page has the two buttons and the three links, nothing more.
    const main = screen.getByRole("main");
    const outsideFooter = Array.from(main.querySelectorAll("a, button")).filter(
      (el) => !footer.contains(el) && el.closest("header") === null,
    );
    expect(outsideFooter.map((el) => el.textContent)).toEqual([
      "Make my plan",
      "See IGOR fix an AI's wiring mistake",
      "I already have an AI's answer",
      "Pick from parts",
      "More examples",
    ]);
  });

  it("with AI on: the footer's Copy the prompt asks for a sentence first, like the box", async () => {
    const user = userEvent.setup();
    render(<HomeClient prompt={prompt} aiEnabled={true} />);
    await user.click(screen.getByRole("button", { name: "Copy the prompt for my own AI" }));
    expect(screen.getByTestId("project-error").textContent).toBe("Say what you want to build first.");
    expect(document.activeElement).toBe(screen.getByLabelText("What do you want to build?"));
  });

  it("shows the demo panel it is given beside the box", () => {
    render(<HomeClient prompt={prompt} aiEnabled={false} demoPanel={<p data-testid="panel-slot">panel</p>} />);
    expect(screen.getByTestId("panel-slot")).toBeTruthy();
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
    // The refusal says to copy the prompt, so the button is now in the box as well.
    expect(
      within(screen.getByLabelText("What do you want to build?").parentElement as HTMLElement).getByRole("button", {
        name: "Copy the prompt for my own AI",
      }),
    ).toBeTruthy();
  });

  it("keeps the 30-second demo as a footer link to the real walk-through and has no jargon on the page", () => {
    render(<HomeClient prompt={prompt} aiEnabled={false} />);
    const footer = screen.getByRole("contentinfo");
    expect(within(footer).getByRole("link", { name: "Try the 30-second demo" }).getAttribute("href")).toBe("/build/preview?demo=judge");
    expect(screen.queryByRole("link", { name: "Watch the 30-second demo" })).toBeNull();
    // With AI off the main button is Copy the prompt, so the footer does not repeat it.
    expect(within(footer).queryByRole("button")).toBeNull();
    expect(document.body.textContent).not.toMatch(/\b(fault|net|gate)s?\b/i);
  });
});

/**
 * Next.js keeps a page it navigates away from, hidden inside React's <Activity>, and shows it
 * again with its state when the person comes back. These tests hide and show the page the same way.
 */
function HomeInActivity({ mode, onNav }: { mode: "visible" | "hidden"; onNav?: () => void }) {
  return (
    <Activity mode={mode}>
      <HomeClient prompt={prompt} aiEnabled={true} onNavigateToSheets={onNav} />
    </Activity>
  );
}

function answerWith(text: string): void {
  globalThis.fetch = vi.fn(async () =>
    new Response(JSON.stringify({ ok: true, text }), { status: 200, headers: { "Content-Type": "application/json" } }),
  ) as unknown as typeof fetch;
}

describe("home page: coming back to / shows a fresh box (stale state bug)", () => {
  it("after a plan was made: no progress card from the last run, and an empty box", async () => {
    answerWith(JSON.stringify((EXAMPLES.find((e) => e.id === "blink-button") ?? EXAMPLES[0]).plan));
    const onNav = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<HomeInActivity mode="visible" onNav={onNav} />);

    await user.type(screen.getByLabelText("What do you want to build?"), "A button that lights an LED");
    await user.click(screen.getByRole("button", { name: "Make my plan" }));
    await waitFor(() => expect(onNav).toHaveBeenCalledTimes(1));
    // While the sheets open, the progress card is what the page shows.
    expect(screen.getByTestId("opening-sheets").textContent).toContain("Drawing your wiring sheets");
    expect(screen.getByRole("link", { name: "Get the wiring sheets" })).toBeTruthy();

    // The person is now on /sheets/plan; the home page is hidden. Then they click the IGOR logo.
    rerender(<HomeInActivity mode="hidden" onNav={onNav} />);
    rerender(<HomeInActivity mode="visible" onNav={onNav} />);

    expect(screen.queryByTestId("opening-sheets")).toBeNull();
    expect(screen.queryByText("Drawing your wiring sheets")).toBeNull();
    expect(screen.queryByRole("link", { name: "Get the wiring sheets" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Start again" })).toBeNull();
    const box = screen.getByLabelText("What do you want to build?") as HTMLTextAreaElement;
    expect(box.value).toBe("");
    expect((screen.getByRole("button", { name: "Make my plan" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("after a run that failed: the message is gone but the typed sentence is kept", async () => {
    answerWith("I cannot design a 24 V motor circuit because IGOR caps external supply at 12 V.");
    const user = userEvent.setup();
    const { rerender } = render(<HomeInActivity mode="visible" />);

    await user.type(screen.getByLabelText("What do you want to build?"), "Run a 24 V workshop motor");
    await user.click(screen.getByRole("button", { name: "Make my plan" }));
    await waitFor(() => expect(screen.getByTestId("ai-plan-refusal")).toBeTruthy());

    rerender(<HomeInActivity mode="hidden" />);
    rerender(<HomeInActivity mode="visible" />);

    expect(screen.queryByTestId("ai-plan-refusal")).toBeNull();
    expect((screen.getByLabelText("What do you want to build?") as HTMLTextAreaElement).value).toBe(
      "Run a 24 V workshop motor",
    );
  });

  it("after a plan IGOR could not make safe: the result is gone and the sentence is back in the box", async () => {
    const unknownPart = {
      igor_plan: "1.0",
      title: "Mystery sensor",
      board: "esp32-devkit-v1-30pin",
      power: { source: "usb" },
      wifi: false,
      parts: [{ ref: "U1", part: "unknown", name: "Mystery sensor", unknown: { description: "A board with three pins" } }],
      connections: [
        { from: "U1.VCC", to: "board.3V3" },
        { from: "U1.GND", to: "board.GND" },
      ],
    };
    answerWith(JSON.stringify(unknownPart));
    const user = userEvent.setup();
    const { rerender } = render(<HomeInActivity mode="visible" />);

    await user.type(screen.getByLabelText("What do you want to build?"), "Read my mystery sensor");
    await user.click(screen.getByRole("button", { name: "Make my plan" }));
    await waitFor(() => expect(screen.getByTestId("check-blockers")).toBeTruthy());

    rerender(<HomeInActivity mode="hidden" />);
    rerender(<HomeInActivity mode="visible" />);

    expect(screen.queryByTestId("check-blockers")).toBeNull();
    expect((screen.getByLabelText("What do you want to build?") as HTMLTextAreaElement).value).toBe(
      "Read my mystery sensor",
    );
  });

  it("Start again after a plan was made also gives an empty box", async () => {
    answerWith(JSON.stringify((EXAMPLES.find((e) => e.id === "blink-button") ?? EXAMPLES[0]).plan));
    const onNav = vi.fn();
    const user = userEvent.setup();
    render(<HomeInActivity mode="visible" onNav={onNav} />);
    await user.type(screen.getByLabelText("What do you want to build?"), "A button that lights an LED");
    await user.click(screen.getByRole("button", { name: "Make my plan" }));
    await waitFor(() => expect(onNav).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole("button", { name: "Start again" }));
    expect((screen.getByLabelText("What do you want to build?") as HTMLTextAreaElement).value).toBe("");
  });

  it("/check: coming back after the sheets opened shows the paste form, not the last run's progress card", async () => {
    const onNav = vi.fn();
    const user = userEvent.setup();
    const Check = ({ mode }: { mode: "visible" | "hidden" }) => (
      <Activity mode={mode}>
        <PasteFlow prompt={prompt} onNavigateToSheets={onNav} />
      </Activity>
    );
    const { rerender } = render(<Check mode="visible" />);
    await user.click(screen.getByRole("button", { name: "LED + button" }));
    expect(onNav).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("opening-sheets")).toBeTruthy();

    rerender(<Check mode="hidden" />);
    rerender(<Check mode="visible" />);
    expect(screen.queryByTestId("opening-sheets")).toBeNull();
    expect(screen.getByRole("button", { name: "Check it" })).toBeTruthy();
  });
});
