// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapSketchToCard, MY_PARTS_KEY, saveOwnCard } from "../../src/ownparts";
import type { PartSketch } from "../../src/ownparts";
import { baseContext, notifyMyPartsChanged } from "../check/library";
import PasteFlow from "../check/paste-flow";
import MakeClient from "../make/make-client";
import MyPartsClient from "./my-parts-client";

const ROOT = resolve(__dirname, "..", "..");
const fc51Raw = readFileSync(
  join(ROOT, "tests", "fixtures", "own-parts", "fc-51.sketch.json"),
  "utf8",
);
const fc51Sketch = JSON.parse(fc51Raw) as PartSketch;
const fc51Card = mapSketchToCard({
  sketch: fc51Sketch,
  draftedOn: "2026-11-30",
  takenIds: new Set(baseContext.library.partCards.keys()),
});

beforeEach(() => {
  localStorage.clear();
  notifyMyPartsChanged();
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  localStorage.clear();
  notifyMyPartsChanged();
});

describe("MyPartsClient and links from /check and /make", () => {
  it("shows empty state when no parts are saved", () => {
    render(<MyPartsClient />);
    expect(screen.getByText(/have not saved any parts yet/i)).toBeTruthy();
  });

  it("lists saved Own_Cards with Part_Block, Not_Checked_Note, and Remove button", async () => {
    const user = userEvent.setup();
    saveOwnCard(fc51Card, baseContext.validator);
    notifyMyPartsChanged();

    render(<MyPartsClient />);
    expect(screen.getByTestId(`part-block-${fc51Card.id}`)).toBeTruthy();
    expect(screen.getByText("your part, not hand-checked")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /Remove IR obstacle sensor/i }));
    expect(screen.queryByTestId(`part-block-${fc51Card.id}`)).toBeNull();
    expect(screen.getByText(/have not saved any parts yet/i)).toBeTruthy();
  });

  it("shows the decode note when stored entries were skipped", () => {
    localStorage.setItem(MY_PARTS_KEY, JSON.stringify([fc51Card, { invalid: true }]));
    render(<MyPartsClient />);
    expect(screen.getByTestId("decode-note").textContent).toBe("IGOR could not read 1 saved part.");
    expect(screen.getByTestId(`part-block-${fc51Card.id}`)).toBeTruthy();
  });

  it("shows the session-only sentence when localStorage write fails", async () => {
    const user = userEvent.setup();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    render(<MyPartsClient />);
    fireEvent.change(screen.getByLabelText(/Paste the AI's part description/i), {
      target: { value: fc51Raw },
    });
    await user.click(screen.getByRole("button", { name: "Save part" }));

    expect(screen.getByTestId("session-note").textContent).toMatch(
      /gone when you close this page/i,
    );
    expect(screen.getByTestId(`part-block-${fc51Card.id}`)).toBeTruthy();
  });

  it("Check and Make pages each link to /parts", () => {
    const { unmount } = render(<PasteFlow prompt={null} />);
    const checkLink = screen.getByRole("link", { name: "My parts" });
    expect(checkLink.getAttribute("href")).toBe("/parts");
    unmount();

    render(<MakeClient />);
    const makeLink = screen.getByRole("link", { name: "My parts" });
    expect(makeLink.getAttribute("href")).toBe("/parts");
  });
});
