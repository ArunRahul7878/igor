// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { PORT_HELP_STEPS } from "../../app/connect/port-help";
import userEvent from "@testing-library/user-event";
import ConnectClient from "../../app/connect/connect-client";
import { FW_VERSION } from "../../src/bridge/sim-firmware";
import { PROTO_MAJOR, PROTO_MINOR } from "../../src/bridge/protocol";

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "serial");
});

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
describe("/connect when the board already runs its project (spec firmware-and-bridge task 9)", () => {
  it("says so in one sentence, switches the tests off, and Switch to test mode does what Stop does", async () => {
    const { connectPlanFor } = await import("../../app/connect/plan-config");
    const { SimFirmware } = await import("../../src/bridge/sim-firmware");
    const plan = connectPlanFor("blink-button");
    if (!plan.ok) throw new Error(plan.sentences.join(" "));
    let sim: InstanceType<typeof SimFirmware> | null = null;
    const user = userEvent.setup();
    render(
      <ConnectClient
        makeSim={(world) => {
          sim = new SimFirmware({ world, storedConfig: { config: plan.config as never, autostart: true } });
          return sim;
        }}
      />,
    );
    await user.selectOptions(screen.getByRole("combobox"), "blink-button");
    await user.click(screen.getByRole("button", { name: "No board: use the simulator" }));
    await waitFor(() => expect(screen.getByText("Connected to the simulator")).toBeTruthy(), { timeout: 3000 });
    expect(sim!.currentMode).toBe("run");
    expect(screen.getByRole("status").textContent).toMatch(/The board is running its project, so the tests below are switched off/);
    expect((screen.getByRole("button", { name: /Blink the LED on/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /Read the button on/ }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole("button", { name: "Switch to test mode" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Switch to test mode" })).toBeNull());
    expect(sim!.currentMode).toBe("test");
    expect(sim!.unsafePins).toEqual([]);
    expect(screen.getByText(/the board starts it again when it is powered up/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Blink the LED on/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("a board in test mode shows no such section", async () => {
    const user = userEvent.setup();
    render(<ConnectClient />);
    await user.click(screen.getByRole("button", { name: "No board: use the simulator" }));
    await waitFor(() => expect(screen.getByText("Connected to the simulator")).toBeTruthy(), { timeout: 3000 });
    expect(screen.queryByRole("button", { name: "Switch to test mode" })).toBeNull();
  });
});

describe("/connect shows the problems of a plan that is still blocked after IGOR's fixes", () => {
  it("Servo on a knob and Kitchen scale have no guided build: each lists its sentences and none of the settings line", async () => {
    const { connectPlanFor } = await import("../../app/connect/plan-config");
    const user = userEvent.setup();
    render(<ConnectClient />);
    for (const id of ["servo-pot", "loadcell-scale"]) {
      const c = connectPlanFor(id);
      expect(c.ok, id).toBe(false);
      if (c.ok) continue;
      await user.selectOptions(screen.getByRole("combobox"), id);
      const list = screen.getByRole("list", { name: "Plan problems" });
      expect(list.querySelectorAll("li").length, id).toBe(c.sentences.length);
      for (const s of c.sentences) expect(list.textContent, id).toContain(s);
      expect(screen.queryByText(/Board settings built from this plan/), id).toBeNull();
    }
  });

  it("closing the port list with no port chosen shows the port help; the link under the button opens the same help", async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, "serial", {
      value: { requestPort: async () => { throw new DOMException("No port selected by the user.", "NotFoundError"); } },
      configurable: true,
    });
    render(<ConnectClient />);
    await user.click(screen.getByTestId("port-help-toggle"));
    const opened = within(screen.getByTestId("port-help")).getAllByRole("listitem").map((li) => li.textContent);
    expect(opened).toEqual([...PORT_HELP_STEPS]);
    await user.click(screen.getByTestId("port-help-toggle"));
    expect(screen.queryByTestId("port-help")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Connect my board" }));
    const help = await screen.findByTestId("port-help");
    expect(within(help).getAllByRole("listitem").map((li) => li.textContent)).toEqual([...PORT_HELP_STEPS]);
    expect(screen.queryByTestId("port-help-toggle")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
