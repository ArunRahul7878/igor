// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import MakeClient from "../../app/make/make-client";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe("make page", () => {
  it("LED and button, one idea: the board picture and the one-line fix summary", async () => {
    const user = userEvent.setup();
    render(<MakeClient />);
    expect(screen.getByText(/Add a part and IGOR draws your board here/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add LED" }));
    await user.click(screen.getByRole("button", { name: "Add button" }));
    await user.click(screen.getByRole("button", { name: /^When button is pressed, LED on/ }));
    expect(screen.getByTestId("sentence-r1").textContent).toBe("When button is pressed, LED on, otherwise LED off.");
    expect(screen.getByRole("img", { name: "Your board, wired" })).toBeTruthy();
    expect(screen.getByTestId("fix-line").textContent).toBe("IGOR added 1 part to keep your board safe: a 220 Ω resistor (LED resistor).");
    expect(screen.getByRole("link", { name: "Build it step by step" }).getAttribute("href")).toBe("/build/plan");
    expect(screen.getByRole("link", { name: "Open the workbench" }).getAttribute("href")).toBe("/bench/plan");
    const saved = JSON.parse(sessionStorage.getItem("igor.guide-plan") ?? "null");
    expect(saved.parts.map((p: { ref: string }) => p.ref)).toEqual(["LED1", "SW1", "R1"]);
  });

  it("an HC-SR04 gets the divider from the rules", async () => {
    const user = userEvent.setup();
    render(<MakeClient />);
    await user.click(screen.getByRole("button", { name: "Add HC-SR04" }));
    await user.click(screen.getByRole("button", { name: "Add LED" }));
    expect(screen.getByTestId("fix-line").textContent).toMatch(/2\.2 kΩ resistor \(Level divider, top\), a 3\.3 kΩ resistor \(Level divider, bottom\)/);
  });

  it("asks which version looks like yours, as a picture choice, and re-plans on a pick", async () => {
    const user = userEvent.setup();
    render(<MakeClient />);
    await user.click(screen.getByRole("button", { name: "Add OLED" }));
    const group = screen.getByRole("group", { name: /Which OLED looks like yours/ });
    expect(within(group).getAllByRole("radio")).toHaveLength(2);
    const radios = within(group).getAllByRole("radio") as HTMLInputElement[];
    await user.click(radios[1]);
    expect(radios[1].checked).toBe(true);
    // The plan is made again with the chosen version.
    const saved = JSON.parse(sessionStorage.getItem("igor.guide-plan") ?? "null");
    expect(saved.parts[0].variant).toBe(radios[1].value);
  });

  it("removing a part changes the plan, and its rules go with it", async () => {
    const user = userEvent.setup();
    render(<MakeClient />);
    await user.click(screen.getByRole("button", { name: "Add LED" }));
    await user.click(screen.getByRole("button", { name: "Add button" }));
    await user.click(screen.getByRole("button", { name: /^When button is pressed, LED on/ }));
    await user.click(screen.getByRole("button", { name: "Remove LED" }));
    expect(screen.queryByTestId("sentence-r1")).toBeNull();
    expect(screen.getByTestId("fix-line").textContent).toBe("This plan is safe as it is. IGOR added nothing.");
  });

  it("a spare resistor the rules accept is used", async () => {
    const user = userEvent.setup();
    render(<MakeClient />);
    await user.click(screen.getByRole("button", { name: "Add LED" }));
    await user.click(screen.getByRole("button", { name: /spare resistors/ }));
    await user.click(screen.getByRole("button", { name: "470 Ω" }));
    expect(screen.getByTestId("fix-line").textContent).toMatch(/470 Ω resistor/);
  });

  it("says why in one sentence when nothing can be made safe or wired", async () => {
    const user = userEvent.setup();
    render(<MakeClient />);
    await user.click(screen.getByRole("button", { name: "Add load cell" }));
    expect((await screen.findByTestId("stuck-why")).textContent).toMatch(/amplifier/);
  });
});
