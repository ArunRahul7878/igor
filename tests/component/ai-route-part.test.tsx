// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifyMyPartsChanged } from "../../app/check/library";
import { AddPartFlow } from "../../app/parts/add-flow";
import type { AiImageInput } from "../../src/ai";

const ROOT = resolve(__dirname, "..", "..");
const fc51Raw = readFileSync(
  join(ROOT, "tests", "fixtures", "own-parts", "fc-51.sketch.json"),
  "utf8",
);
const originalFetch = globalThis.fetch;

function makePhotoFile(name: string): File {
  return new File(["fake-image-bytes"], name, { type: "image/jpeg" });
}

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

describe("AddPartFlow hosted AI photo path (phase 3)", () => {
  it("with AI off: renders no file upload, no <img>, and makes zero network requests", () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    render(<AddPartFlow draftedOn="2026-11-30" aiEnabled={false} />);
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(document.querySelector("img")).toBeNull();
    expect(screen.queryByText(/Take or choose photos/i)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("with AI on: shrinks chosen photos, posts job=part, shows PartBlock preview, stores no photos, and saves", async () => {
    const shrinkStub = vi.fn(
      async (file: File): Promise<AiImageInput> => ({
        mediaType: "image/jpeg",
        base64: btoa(file.name),
      }),
    );
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, text: fc51Raw }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(
      <AddPartFlow
        draftedOn="2026-11-30"
        aiEnabled={true}
        shrinkPhoto={shrinkStub}
        onSaved={onSaved}
      />,
    );

    const fileInput = screen.getByLabelText(/Take or choose photos/i) as HTMLInputElement;
    await user.upload(fileInput, [makePhotoFile("front.jpg"), makePhotoFile("back.jpg")]);
    expect(screen.getByTestId("photo-count").textContent).toBe("2 photos chosen");
    expect(document.querySelector("img")).toBeNull();

    await user.type(screen.getByLabelText(/Optional note/i), "FC-51 sensor");
    await user.click(screen.getByRole("button", { name: "Read my photos" }));

    await waitFor(() => expect(screen.getByTestId("sketch-preview")).toBeTruthy());

    expect(shrinkStub).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/ai");
    const sent = JSON.parse(String(init.body)) as {
      job: string;
      images: AiImageInput[];
      note: string;
    };
    expect(sent.job).toBe("part");
    expect(sent.note).toBe("FC-51 sensor");
    expect(sent.images).toHaveLength(2);
    expect(sent.images[0].mediaType).toBe("image/jpeg");

    // No photos stored anywhere in browser storage or rendered as <img>.
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.querySelector("img")).toBeNull();

    const preview = screen.getByTestId("sketch-preview");
    expect(within(preview).getByText("IR obstacle sensor")).toBeTruthy();
    expect(within(preview).getByText("Check every label against your real part.")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Save part" }));
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("rejects more than 3 photos without making a network request", async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const user = userEvent.setup();

    render(<AddPartFlow draftedOn="2026-11-30" aiEnabled={true} />);
    const fileInput = screen.getByLabelText(/Take or choose photos/i) as HTMLInputElement;
    await user.upload(fileInput, [
      makePhotoFile("1.jpg"),
      makePhotoFile("2.jpg"),
      makePhotoFile("3.jpg"),
      makePhotoFile("4.jpg"),
    ]);

    expect(screen.getByTestId("ai-part-fallback").textContent).toMatch(/at most 3 photos/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("shows the AI's decline reason with the Item 4 heading strictly as plain text, trims long replies, and keeps the pasted-answer path unchanged (FIX-ROUND-3 item 4)", async () => {
    const declineText =
      'I cannot see the printed supply voltage on this module (<img src=x onerror=alert(1)><a href="https://evil.example">link</a>). ' +
      "B".repeat(650);
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, text: declineText }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;

    const user = userEvent.setup();
    const { container } = render(
      <AddPartFlow
        draftedOn="2026-11-30"
        aiEnabled={true}
        shrinkPhoto={async () => ({ mediaType: "image/jpeg", base64: "AAAA" })}
      />,
    );

    const noteInput = screen.getByLabelText(/Optional note/i) as HTMLInputElement;
    await user.type(noteInput, "3-pin mystery sensor");
    await user.upload(
      screen.getByLabelText(/Take or choose photos/i) as HTMLInputElement,
      makePhotoFile("blurry.jpg"),
    );
    await user.click(screen.getByRole("button", { name: "Read my photos" }));

    await waitFor(() => expect(screen.getByTestId("ai-part-decline")).toBeTruthy());
    const box = screen.getByTestId("ai-part-decline");
    expect(box.textContent).toContain("The AI could not describe this part. It said:");
    expect(box.textContent).toContain(
      "Change your description and try again, or copy the prompt for your own AI.",
    );
    const shownText = screen.getByTestId("ai-part-decline-text").textContent ?? "";
    expect(shownText.startsWith("I cannot see the printed supply voltage")).toBe(true);
    expect(shownText.endsWith("…")).toBe(true);
    expect(shownText.length).toBe(601);
    expect(container.querySelector("img")).toBeNull();
    expect(box.querySelector("a")).toBeNull();
    expect(noteInput.value).toBe("3-pin mystery sensor");

    // Manual paste path keeps its present message rather than the AI refusal heading.
    const pasteBox = screen.getByLabelText(/Paste the AI's part description/i);
    await user.clear(pasteBox);
    await user.type(pasteBox, "just plain chat text");
    expect(screen.queryByTestId("ai-part-decline")).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(/found no part description/i);
  });

  it("shows a plain fallback sentence on busy and keeps the copy-prompt path available", async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: false, reason: "busy" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(
      <AddPartFlow
        draftedOn="2026-11-30"
        aiEnabled={true}
        shrinkPhoto={async () => ({ mediaType: "image/jpeg", base64: "AAAA" })}
      />,
    );

    await user.upload(
      screen.getByLabelText(/Take or choose photos/i) as HTMLInputElement,
      makePhotoFile("front.jpg"),
    );
    await user.click(screen.getByRole("button", { name: "Read my photos" }));

    await waitFor(() => expect(screen.getByTestId("ai-part-fallback")).toBeTruthy());
    expect(screen.getByTestId("ai-part-fallback").textContent).toMatch(/busy/i);
    expect(screen.getByRole("button", { name: "Copy the part prompt" })).toBeTruthy();
  });
});
