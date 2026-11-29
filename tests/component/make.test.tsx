// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import MakeClient from "../../app/make/make-client";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

const savedPlan = () => JSON.parse(sessionStorage.getItem("igor.guide-plan") ?? "null");

describe("make page: one screen", () => {
  it("LED and button: the sentence is written the moment the pair is valid, IGOR says what it adds, one button builds", async () => {
    const user = userEvent.setup();
    render(<MakeClient />);
    expect(screen.getByRole("link", { name: "Get the wiring sheets" }).getAttribute("aria-disabled")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Add LED" }));
    await user.click(screen.getByRole("button", { name: "Add button" }));
    expect(screen.getByTestId("sentence-r1").textContent).toBe("When button is pressed, LED on, otherwise LED off.");
    expect(screen.getByTestId("fix-line").textContent).toBe("IGOR adds:");
    expect(screen.getByRole("region", { name: "What IGOR adds" }).textContent).toMatch(/A 220 Ω resistor \(LED resistor\)/);
    const sheets = screen.getByRole("link", { name: "Get the wiring sheets" });
    expect(sheets.getAttribute("href")).toBe("/sheets/plan");
    expect(screen.getByRole("link", { name: "Build it on screen" }).getAttribute("href")).toBe("/bench/plan");
    expect(savedPlan().parts.map((p: { ref: string }) => p.ref)).toEqual(["LED1", "SW1", "R1"]);
  });

  it("an HC-SR04 gets the divider from the rules", async () => {
    const user = userEvent.setup();
    render(<MakeClient />);
    await user.click(screen.getByRole("button", { name: "Add HC-SR04" }));
    await user.click(screen.getByRole("button", { name: "Add LED" }));
    expect(screen.getByRole("region", { name: "What IGOR adds" }).textContent).toMatch(/2\.2 kΩ resistor \(Level divider, top\).*3\.3 kΩ resistor \(Level divider, bottom\)/);
  });

  it("a part with several versions can be changed, and the plan is made again with the chosen one", async () => {
    const user = userEvent.setup();
    render(<MakeClient />);
    await user.click(screen.getByRole("button", { name: "Add OLED" }));
    await user.click(screen.getByRole("button", { name: "Which one?" }));
    const group = screen.getByRole("group", { name: /Which OLED looks like yours/ });
    const radios = within(group).getAllByRole("radio") as HTMLInputElement[];
    expect(radios).toHaveLength(2);
    await user.click(radios[1]);
    await waitFor(() => expect(savedPlan().parts[0].variant).toBe(radios[1].value));
  });

  it("LED colour: picking one carries into the plan", async () => {
    const user = userEvent.setup();
    render(<MakeClient />);
    await user.click(screen.getByRole("button", { name: "Add LED" }));
    await user.click(screen.getByRole("button", { name: "Add button" }));
    await user.click(screen.getAllByRole("button", { name: "Which one?" })[0]);
    const group = screen.getByRole("group", { name: /Which LED looks like yours/ });
    const yellow = within(group).getByRole("radio", { name: /Yellow/ }) as HTMLInputElement;
    await user.click(yellow);
    await waitFor(() => expect(savedPlan().parts.find((p: { ref: string }) => p.ref === "LED1").variant).toBe(yellow.value));
  });

  it("removing a part changes the plan, and its rules go with it", async () => {
    const user = userEvent.setup();
    render(<MakeClient />);
    await user.click(screen.getByRole("button", { name: "Add LED" }));
    await user.click(screen.getByRole("button", { name: "Add button" }));
    expect(screen.getByTestId("sentence-r1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Remove LED" }));
    expect(screen.queryByTestId("sentence-r1")).toBeNull();
  });

  it("a spare resistor the rules accept is used", async () => {
    const user = userEvent.setup();
    render(<MakeClient />);
    await user.click(screen.getByRole("button", { name: "Add LED" }));
    await user.click(screen.getByRole("button", { name: /spare resistors/ }));
    await user.click(screen.getByRole("button", { name: "470 Ω" }));
    expect(screen.getByRole("region", { name: "What IGOR adds" }).textContent).toMatch(/470 Ω resistor/);
  });

  it("a part with nothing to say on its own is marked up front and says why in one sentence when tapped", async () => {
    const user = userEvent.setup();
    render(<MakeClient />);
    expect(screen.getByTestId("tag-load-cell-4wire").textContent).toMatch(/another part/);
    await user.click(screen.getByRole("button", { name: "Add load cell" }));
    expect(screen.getByTestId("notice").textContent).toMatch(/amplifier/);
    expect(screen.queryByRole("list", { name: "Your parts" })).toBeNull();
  });

  it("a part whose pin spacing is not measured is marked 'needs measuring' on its tile, before any plan", () => {
    render(<MakeClient />);
    expect(screen.getByTestId("tag-potentiometer-10k").textContent).toBe("not ready: needs measuring");
    expect(screen.getByTestId("tag-hx711").textContent).toBe("not ready: needs measuring");
  });
});
