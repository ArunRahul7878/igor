// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import FirstContact, { FIRST_CONTACT_ITEMS } from "../../app/connect/first-contact";
import { SIM_BOARD_PROFILE } from "../../src/bridge/sim-firmware";

afterEach(cleanup);

type HC = { id: string; done: boolean; result: string | null };
const checks = (SIM_BOARD_PROFILE as unknown as { trust: { hand_checks: HC[] } }).trust.hand_checks;

describe("first-contact list", () => {
  it("lists the flash, the boot message, the port filter and safe state, each beside its hand checks", () => {
    render(<FirstContact />);
    for (const t of ["Install IGOR", "The boot message", "The port list", "Safe state"]) expect(screen.getByText(`${t}.`)).toBeTruthy();
    const ids = FIRST_CONTACT_ITEMS.flatMap((i) => i.checks);
    for (const id of ["usb-chip-marking", "auto-reset", "vin-on-usb", "rail-3v3", "adc-attenuation-ranges"]) expect(ids).toContain(id);
    for (const id of ids) expect(checks.some((c) => c.id === id), id).toBe(true);
    expect(screen.getByText(/IGOR has not run on a real board yet/)).toBeTruthy();
  });
  it("the new first-contact checks are open, and the page shows done only as the profile says", () => {
    for (const c of checks.filter((x) => x.id.startsWith("first-contact-"))) expect([c.done, c.result]).toEqual([false, null]);
    expect(checks.filter((x) => x.id.startsWith("first-contact-")).length).toBe(4);
    render(<FirstContact />);
    const usb = checks.find((c) => c.id === "usb-chip-marking")!;
    expect(document.querySelector('[data-check="usb-chip-marking"]')!.textContent).toContain(usb.done ? "done by a person" : "open");
    expect(document.querySelector('[data-check="first-contact-flash"]')!.textContent).toContain("open");
  });
  it("reading the list changes nothing in the profile", () => {
    const before = JSON.stringify(SIM_BOARD_PROFILE);
    render(<FirstContact />);
    expect(JSON.stringify(SIM_BOARD_PROFILE)).toBe(before);
  });
});
