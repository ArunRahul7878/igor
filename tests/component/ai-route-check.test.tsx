// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EXAMPLES } from "../../app/check/examples";
import PasteFlow from "../../app/check/paste-flow";
import { loadIgorPrompt } from "../../app/start/prompt-source";

const prompt = loadIgorPrompt();
const originalFetch = globalThis.fetch;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe("/check hosted AI flow (phase 2)", () => {
  it("with AI off: shows no Make my plan button and keeps the local privacy line", () => {
    render(<PasteFlow prompt={prompt} aiEnabled={false} />);
    expect(screen.queryByRole("button", { name: "Make my plan" })).toBeNull();
    expect(screen.getByRole("button", { name: "Copy the prompt for my AI" })).toBeTruthy();
    expect(screen.getByTestId("privacy-line").textContent).toBe("Nothing leaves your browser.");
  });

  it("with AI on: empty project box shows warning, focuses the box, and sends no request", async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const user = userEvent.setup();

    render(<PasteFlow prompt={prompt} aiEnabled={true} />);
    expect(screen.getByTestId("privacy-line").textContent).toBe(
      "Make my plan sends your sentence to IGOR's server and an AI service. Nothing is stored. Everything else stays in your browser.",
    );
    expect(screen.getByRole("button", { name: "Copy the prompt for my own AI" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Make my plan" }));
    expect(screen.getByTestId("project-error").textContent).toBe(
      "Say what you want to build first.",
    );
    expect(document.activeElement).toBe(screen.getByLabelText(/What do you want to build/i));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("with AI on: shows waiting status, sends sentence to /api/ai, and lands on the verdict and sheets", async () => {
    const safeExample = EXAMPLES.find((e) => e.id === "button-led") ?? EXAMPLES[0];
    let resolveFetch!: (res: Response) => void;
    const fetchSpy = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const user = userEvent.setup();

    const onNav = vi.fn();
    render(<PasteFlow prompt={prompt} aiEnabled={true} onNavigateToSheets={onNav} />);
    await user.type(
      screen.getByLabelText(/What do you want to build/i),
      "A button that lights up an LED",
    );
    await user.click(screen.getByRole("button", { name: "Make my plan" }));

    expect(screen.getByTestId("ai-waiting-stage").textContent).toBe("Asking the AI for a plan");
    expect(screen.getByRole("progressbar")).toBeTruthy();
    expect(screen.getByTestId("ai-waiting-elapsed").textContent).toMatch(/^\d+s$/);
    expect((screen.getByRole("button", { name: "Make my plan" }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/ai");
    expect(init.method).toBe("POST");
    const sent = JSON.parse(String(init.body)) as {
      job: string;
      project: string;
      ownParts: unknown[];
    };
    expect(sent.job).toBe("plan");
    expect(sent.project).toBe("A button that lights up an LED");
    expect(Array.isArray(sent.ownParts)).toBe(true);

    resolveFetch(
      new Response(JSON.stringify({ ok: true, text: JSON.stringify(safeExample.plan) }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await waitFor(() => expect(onNav).toHaveBeenCalledTimes(1));
    expect(sessionStorage.getItem("igor.guide-plan")).not.toBeNull();
  });

  it("on AI failure: shows one plain sentence and keeps the copy-prompt fallback working", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: false, reason: "busy" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;

    const user = userEvent.setup();
    const copied: string[] = [];
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => {
      copied.push(t);
    });
    render(<PasteFlow prompt={prompt} aiEnabled={true} />);
    await user.type(screen.getByLabelText(/What do you want to build/i), "A desk temperature alarm");
    await user.click(screen.getByRole("button", { name: "Make my plan" }));

    await waitFor(() => expect(screen.getByTestId("ai-fallback")).toBeTruthy());
    expect(screen.getByTestId("ai-fallback").textContent).toMatch(/busy/i);

    await user.click(screen.getByRole("button", { name: "Copy the prompt for my own AI" }));
    expect(copied).toHaveLength(1);
    expect(copied[0].startsWith("MY PROJECT: A desk temperature alarm\n")).toBe(true);
  });

  it("on timeout with no second provider: shows the plain timeout sentence and keeps the typed sentence (FIX-ROUND-3 item 3)", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: false, reason: "timeout" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} aiEnabled={true} />);
    const box = screen.getByLabelText(/What do you want to build/i) as HTMLTextAreaElement;
    await user.type(box, "A greenhouse monitor with fan and buzzer");
    await user.click(screen.getByRole("button", { name: "Make my plan" }));

    await waitFor(() => expect(screen.getByTestId("ai-fallback")).toBeTruthy());
    expect(screen.getByTestId("ai-fallback").textContent).toBe(
      "The AI took too long this time. Try again, or copy the prompt for your own AI.",
    );
    expect(box.value).toBe("A greenhouse monitor with fan and buzzer");
  });

  it("renders model output strictly as text, never as HTML markup", async () => {
    const rawHtmlPayload =
      "<img src=x onerror=alert(1)><script>window.__xss=1</script><a href=\"https://evil.example\">click</a> https://example.com";
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, text: rawHtmlPayload }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;

    const user = userEvent.setup();
    const { container } = render(<PasteFlow prompt={prompt} aiEnabled={true} />);
    await user.type(screen.getByLabelText(/What do you want to build/i), "An LED blinker");
    await user.click(screen.getByRole("button", { name: "Make my plan" }));

    await waitFor(() => expect(screen.getByTestId("ai-plan-refusal")).toBeTruthy());
    const refusal = screen.getByTestId("ai-plan-refusal");
    expect(refusal.textContent).toContain("The AI did not write a plan. It said:");
    expect(refusal.textContent).toContain(rawHtmlPayload);
    expect(refusal.textContent).toContain(
      "Change your description and try again, or copy the prompt for your own AI.",
    );
    expect((screen.getByLabelText("The AI's answer") as HTMLTextAreaElement).value).toBe(
      rawHtmlPayload,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(refusal.querySelector("a")).toBeNull();
  });

  it("shows the AI's safety refusal as plain text, trims long answers to 600 chars with ellipsis, and keeps the typed sentence (FIX-ROUND-3 item 4)", async () => {
    const longRefusal =
      "I cannot write a wiring plan for 240 V AC mains voltage because touching mains can kill. " +
      "A".repeat(700);
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, text: longRefusal }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<PasteFlow prompt={prompt} aiEnabled={true} />);
    const ideaBox = screen.getByLabelText(/What do you want to build/i) as HTMLTextAreaElement;
    await user.type(ideaBox, "Switch a 240 V kettle with an ESP32");
    await user.click(screen.getByRole("button", { name: "Make my plan" }));

    await waitFor(() => expect(screen.getByTestId("ai-plan-refusal")).toBeTruthy());
    expect(screen.getByTestId("ai-plan-refusal").textContent).toContain(
      "The AI did not write a plan. It said:",
    );
    const shownText = screen.getByTestId("ai-plan-refusal-text").textContent ?? "";
    expect(shownText.endsWith("…")).toBe(true);
    expect(shownText.length).toBe(601);
    expect(shownText.startsWith("I cannot write a wiring plan for 240 V AC mains voltage")).toBe(
      true,
    );
    expect(screen.getByTestId("ai-plan-refusal").textContent).toContain(
      "Change your description and try again, or copy the prompt for your own AI.",
    );
    expect(ideaBox.value).toBe("Switch a 240 V kettle with an ESP32");
  });
});
