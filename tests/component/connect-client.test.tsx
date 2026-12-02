// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ConnectClient from "../../app/connect/connect-client";
import { FW_VERSION } from "../../src/bridge/sim-firmware";
import { PROTO_MAJOR, PROTO_MINOR } from "../../src/bridge/protocol";

afterEach(cleanup);

describe("/connect page", () => {
  it("says plainly that this browser has no Web Serial, and still offers the simulator", () => {
    render(<ConnectClient />);
    expect(screen.getByText(/This browser cannot talk to a board/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Connect my board" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "No board: use the simulator" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText(/Installing needs Chrome or Edge on a computer/)).toBeTruthy();
  });

  it("simulator: hello, status, blink, button", async () => {
    const user = userEvent.setup();
    render(<ConnectClient />);
    await user.click(screen.getByRole("button", { name: "No board: use the simulator" }));
    await waitFor(() => expect(screen.getByText("Connected to the simulator")).toBeTruthy(), { timeout: 3000 });
    expect(screen.getByText(`igor ${FW_VERSION}`)).toBeTruthy();
    expect(screen.getByText(`${PROTO_MAJOR}.${PROTO_MINOR}`)).toBeTruthy();
    expect(screen.getByText("esp32-devkit-v1-30pin")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /Read the board's status/ }));
    await waitFor(() => expect(screen.getByText(/Board status: test mode/)).toBeTruthy());

    await user.click(screen.getByRole("button", { name: /Read the button on D27/ }));
    await waitFor(() => expect(screen.getByText(/not pressed/)).toBeTruthy());
    await user.click(screen.getByLabelText("Hold the virtual button down"));
    await user.click(screen.getByRole("button", { name: /Read the button on D27/ }));
    await waitFor(() => expect(screen.getByText(/Button on D27: pressed/)).toBeTruthy());

    await user.click(screen.getByRole("button", { name: /Blink the LED on D26/ }));
    await waitFor(() => expect(screen.getByText(/Done: 3 blinks sent/)).toBeTruthy(), { timeout: 4000 });
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(screen.getByRole("button", { name: "Connect my board" })).toBeTruthy();
  });
});

describe("/connect builds its settings from the chosen plan (spec firmware-and-bridge task 7.2)", () => {
  it("every example plan gives board settings or the modules' problem sentences", async () => {
    const { EXAMPLES } = await import("../../app/check/examples");
    const { connectPlanFor } = await import("../../app/connect/plan-config");
    for (const e of EXAMPLES) {
      const c = connectPlanFor(e.id);
      if (c.ok) expect(c.expected.pins.length).toBeGreaterThan(0);
      else expect(c.sentences.length).toBeGreaterThan(0);
    }
    const pa = connectPlanFor("plant-alarm");
    expect(pa.ok && [pa.light?.label, pa.button?.label]).toEqual(["D26", "D27"]);
  });
  it("LED + button builds from the plan after IGOR's accepted fixes: no blocker, the buttons are enabled", async () => {
    const user = userEvent.setup();
    render(<ConnectClient />);
    await user.selectOptions(screen.getByRole("combobox"), "blink-button");
    expect(screen.queryByRole("list", { name: "Plan problems" })).toBeNull();
    expect(screen.getByText(/Board settings built from this plan/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "No board: use the simulator" }));
    await waitFor(() => expect(screen.getByText("Connected to the simulator")).toBeTruthy(), { timeout: 3000 });
    expect((screen.getByRole("button", { name: /Blink the LED on/ }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: /Read the button on/ }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("connectPlanFor gives LED + button a run config with the LED's resistor in the plan", async () => {
    const { connectPlanFor } = await import("../../app/connect/plan-config");
    const c = connectPlanFor("blink-button");
    expect(c.ok).toBe(true);
    if (c.ok) expect([c.light?.ref, c.button?.ref].every((r) => r !== undefined)).toBe(true);
  });
});