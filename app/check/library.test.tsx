// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findByText } from "../../src/parts";
import { mapSketchToCard, saveOwnCard } from "../../src/ownparts";
import type { PartSketch } from "../../src/ownparts";
import { baseContext, notifyMyPartsChanged, useLibraryContext } from "./library";

const ROOT = resolve(__dirname, "..", "..");
const fc51Sketch = JSON.parse(
  readFileSync(join(ROOT, "tests", "fixtures", "own-parts", "fc-51.sketch.json"), "utf8"),
) as PartSketch;

const fc51Card = mapSketchToCard({
  sketch: fc51Sketch,
  draftedOn: "2026-11-30",
  takenIds: new Set(baseContext.library.partCards.keys()),
});

function Probe() {
  const ctx = useLibraryContext();
  const fcMatches = findByText(ctx.library, "FC-51");
  return (
    <div>
      <span data-testid="count">{ctx.library.partCards.size}</span>
      <span data-testid="has-fc51">{ctx.library.partCards.has(fc51Card.id) ? "yes" : "no"}</span>
      <span data-testid="find-fc51">{fcMatches.map((m) => m.card.id).join(",")}</span>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  notifyMyPartsChanged();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  notifyMyPartsChanged();
});

describe("useLibraryContext", () => {
  it("equals baseContext cards when My_Parts store is empty", () => {
    render(<Probe />);
    expect(screen.getByTestId("count").textContent).toBe(
      String(baseContext.library.partCards.size),
    );
    expect(screen.getByTestId("has-fc51").textContent).toBe("no");
  });

  it("includes FC-51 from storage and finds it via findByText", () => {
    saveOwnCard(fc51Card, baseContext.validator);
    notifyMyPartsChanged();

    render(<Probe />);
    expect(screen.getByTestId("has-fc51").textContent).toBe("yes");
    expect(screen.getByTestId("find-fc51").textContent).toBe(fc51Card.id);
    expect(screen.getByTestId("count").textContent).toBe(
      String(baseContext.library.partCards.size + 1),
    );
  });

  it("picks up newly saved cards on the next render after my-parts-changed fires", () => {
    render(<Probe />);
    expect(screen.getByTestId("has-fc51").textContent).toBe("no");

    act(() => {
      saveOwnCard(fc51Card, baseContext.validator);
      notifyMyPartsChanged();
    });

    expect(screen.getByTestId("has-fc51").textContent).toBe("yes");
    expect(screen.getByTestId("find-fc51").textContent).toBe(fc51Card.id);
  });
});
