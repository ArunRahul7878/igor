// @vitest-environment jsdom
/**
 * /check opened from a link that carries part cards (built by a Claude agent on 4 December 2026, outside any Kiro
 * spec). The site here is the public site: its library does not have the scratch card. Covers the consent click
 * (3d), the own-parts path (3c, 3e), library cards never replaced (3a), cards for other ids ignored (3b), the hash
 * removed (3f) and a broken parts value never breaking the plan (3g).
 */
import { deflateRawSync } from "node:zlib";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notifyMyPartsChanged } from "../../app/check/library";
import PasteFlow from "../../app/check/paste-flow";
import { encodePartsLink } from "../../src/connect/parts-link";
import { encodePlanLink } from "../../src/connect/plan-link";
import { MY_PARTS_KEY, printSketch, sketchFromCard } from "../../src/ownparts";
import type { IGORPartCard, IGORPlan } from "../../src/parts";
import { GUIDE_PLAN_KEY, SHEET_HANDOFF_KEY } from "../../src/render/build-link";
import { EXAMPLES } from "../../app/check/examples";
import { KNOCK_PLAN, SCRATCH_CARD } from "../helpers/link-parts-fixtures";

const USE = "Use the card from this link";
const CONSENT =
  "This link brings a card for it. The card was made outside IGOR and is not hand-checked. IGOR will treat it as your own part.";

function partsText(cards: object[]): string {
  const r = encodePartsLink(cards, (b) => deflateRawSync(b));
  if (!r.ok) throw new Error(r.reason);
  return r.text;
}
function planText(plan: unknown): string {
  const r = encodePlanLink(plan as IGORPlan);
  if (!r.ok) throw new Error(r.reason);
  return r.text;
}
const openLink = (hash: string) => window.history.replaceState({ kept: 1 }, "", `/check${hash}`);
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The stores the flow leaves behind: My parts and the sheet handoff. */
function stores() {
  return {
    myParts: localStorage.getItem(MY_PARTS_KEY),
    guide: sessionStorage.getItem(GUIDE_PLAN_KEY),
    handoff: sessionStorage.getItem(SHEET_HANDOFF_KEY),
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  notifyMyPartsChanged();
  vi.useFakeTimers({ toFake: ["Date"] });
  // The paste box of "Add this part" dates a pasted part 2026-11-30; the link path uses today's date.
  vi.setSystemTime(new Date("2026-11-30T12:00:00Z"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
  localStorage.clear();
  sessionStorage.clear();
  notifyMyPartsChanged();
  vi.unstubAllGlobals();
});

describe("/check link with a carried card", () => {
  it("asks once, adds the card as an own part on one click, then opens the sheets (3d, 3f)", async () => {
    const user = userEvent.setup();
    const onNav = vi.fn();
    openLink(`#plan=${planText(KNOCK_PLAN)}&parts=${partsText([SCRATCH_CARD])}`);
    render(<PasteFlow prompt={null} onNavigateToSheets={onNav} />);
    expect(window.location.hash).toBe("");
    expect(window.history.state).toEqual({ kept: 1 });

    const box = screen.getByTestId("unknown-part-U1");
    expect(box.textContent).toContain("is not in IGOR's parts library yet");
    const offer = await within(box).findByTestId("link-card-U1");
    expect(offer.textContent).toBe(`${CONSENT}${USE}`);
    // No text from the link appears in IGOR's sentence.
    expect(box.textContent).not.toContain(SCRATCH_CARD.trust.drafted_by!);
    expect(box.textContent).not.toContain(SCRATCH_CARD.identity.name);
    expect(within(box).getByRole("button", { name: "Add this part" })).toBeTruthy();
    // Nothing is added before the click.
    expect(localStorage.getItem(MY_PARTS_KEY)).toBeNull();
    expect(onNav).not.toHaveBeenCalled();

    await user.click(within(box).getByRole("button", { name: USE }));
    expect(onNav).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(localStorage.getItem(MY_PARTS_KEY)!) as { cards?: IGORPartCard[] } | IGORPartCard[];
    const cards = Array.isArray(saved) ? saved : (saved.cards ?? []);
    expect(cards).toHaveLength(1);
    expect(cards[0].id).not.toBe(SCRATCH_CARD.id);
    expect(cards[0].trust).toMatchObject({ level: "imported", verified: false, origin: "user-import", verified_by: null });
    expect(cards[0].code?.snippet).not.toEqual(SCRATCH_CARD.code?.snippet);
    const handoff = JSON.parse(sessionStorage.getItem(SHEET_HANDOFF_KEY)!) as { replacements: Array<{ ref: string; cardId: string }> };
    expect(handoff.replacements).toEqual([expect.objectContaining({ ref: "U1", cardId: cards[0].id })]);
  });

  it("gives exactly what adding the same part by hand gives (3e)", async () => {
    const user = userEvent.setup();
    openLink(`#plan=${planText(KNOCK_PLAN)}&parts=${partsText([SCRATCH_CARD])}`);
    render(<PasteFlow prompt={null} onNavigateToSheets={() => undefined} />);
    await user.click(await screen.findByRole("button", { name: USE }));
    const byLink = stores();
    cleanup();
    localStorage.clear();
    sessionStorage.clear();
    notifyMyPartsChanged();

    render(<PasteFlow prompt={null} onNavigateToSheets={() => undefined} />);
    fireEvent.change(screen.getByLabelText("The AI's answer"), { target: { value: JSON.stringify(KNOCK_PLAN) } });
    await user.click(screen.getByRole("button", { name: "Check it" }));
    await user.click(within(screen.getByTestId("unknown-part-U1")).getByRole("button", { name: "Add this part" }));
    const sketch = sketchFromCard(SCRATCH_CARD);
    if (!sketch.ok) throw new Error(sketch.reason);
    fireEvent.change(screen.getByLabelText(/Paste the AI's part description/i), { target: { value: printSketch(sketch.sketch) } });
    await user.click(screen.getByRole("button", { name: "Save part" }));
    const byHand = stores();
    expect(byLink.myParts).not.toBeNull();
    expect(byLink.guide).not.toBeNull();
    expect(byLink).toEqual(byHand);
  });

  it("the offer belongs to the link: pasting the same plan by hand afterwards offers nothing", async () => {
    const user = userEvent.setup();
    openLink(`#plan=${planText(KNOCK_PLAN)}&parts=${partsText([SCRATCH_CARD])}`);
    render(<PasteFlow prompt={null} />);
    await screen.findByTestId("link-card-U1");
    await user.click(screen.getByRole("button", { name: "Paste another plan" }));
    fireEvent.change(screen.getByLabelText("The AI's answer"), { target: { value: JSON.stringify(KNOCK_PLAN) } });
    await user.click(screen.getByRole("button", { name: "Check it" }));
    expect(screen.getByTestId("unknown-part-U1")).toBeTruthy();
    expect(screen.queryByTestId("link-card-U1")).toBeNull();
  });

  it("a plan link without parts opens exactly as before: an example goes straight to the sheets", () => {
    const plan = EXAMPLES.find((e) => e.id === "ultrasonic-no-divider")!.plan;
    openLink(`#plan=${planText(plan)}`);
    render(<PasteFlow prompt={null} />);
    expect(screen.getByTestId("opening-sheets")).toBeTruthy();
    expect(screen.queryByTestId("link-parts-note")).toBeNull();
  });
});

describe("/check link with a carried card: safety rules", () => {
  it("3a: a carried card for a library id never replaces the library card", async () => {
    const plan = EXAMPLES.find((e) => e.id === "tilt-light")!.plan;
    openLink(`#plan=${planText(plan)}`);
    render(<PasteFlow prompt={null} />);
    const plain = stores();
    cleanup();
    sessionStorage.clear();

    const led = "led-5mm";
    expect((plan as IGORPlan).parts.some((p) => p.part === led)).toBe(true);
    expect(plain.guide).not.toBeNull();
    const fake = { ...clone(SCRATCH_CARD), id: led, electrical: { ...clone(SCRATCH_CARD.electrical), supply: { ...SCRATCH_CARD.electrical.supply, max_v: 500, abs_max_v: 900 } } };
    openLink(`#plan=${planText(plan)}&parts=${partsText([fake])}`);
    render(<PasteFlow prompt={null} />);
    expect(screen.getByTestId("opening-sheets")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(stores()).toEqual(plain);
    expect(localStorage.getItem(MY_PARTS_KEY)).toBeNull();
  });

  it("3a: a carried card whose alias names a library part is not offered, with one plain sentence", async () => {
    const card = clone(SCRATCH_CARD);
    card.identity.aliases = [...card.identity.aliases, "SW-420"];
    openLink(`#plan=${planText(KNOCK_PLAN)}&parts=${partsText([card])}`);
    render(<PasteFlow prompt={null} />);
    const note = await screen.findByTestId("link-card-unusable-U1");
    expect(note.textContent).toBe(
      "The card in this link could not be used. IGOR's library already has a part with that name, so a link cannot bring a card for it.",
    );
    expect(screen.queryByRole("button", { name: USE })).toBeNull();
    expect(screen.getByRole("button", { name: "Add this part" })).toBeTruthy();
  });

  it("an unused pin the plan leaves unwired keeps the card usable, as an nc pin in its printed place", async () => {
    const user = userEvent.setup();
    const onNav = vi.fn();
    const nc = clone(SCRATCH_CARD);
    nc.pins = [nc.pins[0], { id: "NC", label: "NC", role: "nc", direction: "passive", required: false }, ...nc.pins.slice(1)] as IGORPartCard["pins"];
    openLink(`#plan=${planText(KNOCK_PLAN)}&parts=${partsText([nc])}`);
    render(<PasteFlow prompt={null} onNavigateToSheets={onNav} />);
    await user.click(await screen.findByRole("button", { name: USE }));
    expect(onNav).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(localStorage.getItem(MY_PARTS_KEY)!) as { cards?: IGORPartCard[] } | IGORPartCard[];
    const card = (Array.isArray(saved) ? saved : (saved.cards ?? []))[0];
    expect(card.pins.map((p) => [p.label, p.role])).toEqual([["VCC", "power"], ["NC", "nc"], ["GND", "ground"], ["DO", "digital-out"]]);
  });

  it("3b: a carried card for an id the plan does not use is ignored", async () => {
    const other = { ...clone(SCRATCH_CARD), id: "zz-not-in-this-plan" };
    openLink(`#plan=${planText(KNOCK_PLAN)}&parts=${partsText([other])}`);
    render(<PasteFlow prompt={null} />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId("unknown-part-U1")).toBeTruthy();
    expect(screen.queryByTestId("link-card-U1")).toBeNull();
    expect(screen.queryByTestId("link-card-unusable-U1")).toBeNull();
  });

  it("3c: a card the own-parts check refuses shows the box with one sentence and no button", async () => {
    const hot = clone(SCRATCH_CARD);
    hot.electrical.supply!.max_v = 24;
    const pwm = clone(SCRATCH_CARD);
    pwm.pins = [...pwm.pins, { id: "PWM", label: "PWM", role: "pwm-in", direction: "in" }] as IGORPartCard["pins"];
    const nc = clone(SCRATCH_CARD);
    nc.pins = [...nc.pins, { id: "NC", label: "NC", role: "nc", direction: "passive", required: false }] as IGORPartCard["pins"];
    const wiresNc = { ...clone(KNOCK_PLAN), connections: [...KNOCK_PLAN.connections, { from: "U1.NC", to: "board.D34" }] };
    const mains = clone(SCRATCH_CARD);
    mains.notes = ["Runs from mains through its own supply."];
    for (const [card, reason, plan] of [
      [hot, "IGOR does not handle anything above 12 V DC.", KNOCK_PLAN],
      [pwm, 'Its pin "PWM" is a kind of pin your own parts cannot have.', KNOCK_PLAN],
      [nc, 'The plan connects its pin "NC", which the card marks as not connected.', wiresNc],
      [mains, "IGOR does not handle mains voltage.", KNOCK_PLAN],
    ] as const) {
      openLink(`#plan=${planText(plan)}&parts=${partsText([card])}`);
      render(<PasteFlow prompt={null} />);
      const note = await screen.findByTestId("link-card-unusable-U1");
      expect(note.textContent).toBe(`The card in this link could not be used. ${reason}`);
      expect(screen.queryByRole("button", { name: USE })).toBeNull();
      expect(screen.getByRole("button", { name: "Add this part" })).toBeTruthy();
      cleanup();
    }
  });

  it("3g: a broken parts value never breaks a valid plan", async () => {
    for (const bad of ["%%%", "A", partsText([SCRATCH_CARD]).slice(0, 200), "x".repeat(70_000), ""]) {
      openLink(`#plan=${planText(KNOCK_PLAN)}&parts=${bad}`);
      render(<PasteFlow prompt={null} />);
      expect(window.location.hash).toBe("");
      expect(screen.getByTestId("unknown-part-U1")).toBeTruthy();
      expect((await screen.findByTestId("link-parts-note")).textContent).toBe(
        "The part data in this link could not be read, so IGOR checked the plan without it.",
      );
      expect(screen.queryByRole("button", { name: USE })).toBeNull();
      cleanup();
    }
    const plan = EXAMPLES.find((e) => e.id === "ultrasonic-no-divider")!.plan;
    openLink(`#plan=${planText(plan)}&parts=%%%`);
    render(<PasteFlow prompt={null} />);
    expect(screen.getByTestId("opening-sheets")).toBeTruthy();
  });

  it("a browser without DecompressionStream gets one sentence and today's behaviour", async () => {
    vi.stubGlobal("DecompressionStream", undefined);
    openLink(`#plan=${planText(KNOCK_PLAN)}&parts=${partsText([SCRATCH_CARD])}`);
    render(<PasteFlow prompt={null} />);
    expect(screen.getByTestId("link-parts-note").textContent).toBe(
      "This browser cannot open the part data in this link, so IGOR checked the plan without it.",
    );
    expect(screen.getByRole("button", { name: "Add this part" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: USE })).toBeNull());
  });
});
