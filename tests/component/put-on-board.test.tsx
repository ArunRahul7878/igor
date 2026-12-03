// @vitest-environment jsdom
/**
 * "Put it on my board" on the wiring sheets page (spec firmware-and-bridge task 9,
 * requirement 27). Every test uses the simulated firmware; none needs a real board.
 */
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EXAMPLES } from "../../app/check/examples";
import { baseContext } from "../../app/check/library";
import BoardStrip from "../../app/sheets/board-strip";
import SheetsPage from "../../app/sheets/sheets-page";
import { PORT_HELP_STEPS, PORT_HELP_TITLE } from "../../app/connect/port-help";
import type { FlashLoader, InstallDeps } from "../../src/bridge/flash";
import { PROTO_MAJOR, PROTO_MINOR } from "../../src/bridge/protocol";
import { runPlanFor } from "../../src/bridge/run-plan";
import { FW_VERSION, SIM_BOARD_PROFILE, SimFirmware } from "../../src/bridge/sim-firmware";
import { emptyWorld } from "../../src/bridge/sim-world";
import type { Transport } from "../../src/bridge/transport";
import type { IGORPlan } from "../../src/parts";
import { GUIDE_PLAN_KEY } from "../../src/render/build-link";
import { planVerdict } from "../../src/render/plan-verdict";
import waterLed from "../fixtures/water-level-led.igor.json";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  Reflect.deleteProperty(navigator, "serial");
});

const runOf = (plan: IGORPlan) => {
  const r = runPlanFor(planVerdict(plan, baseContext).plan, baseContext);
  if (!r.ok) throw new Error(r.sentences.join(" "));
  return r;
};
const WATER = waterLed as unknown as IGORPlan;
const BLINK = EXAMPLES.find((e) => e.id === "blink-button")!.plan as IGORPlan;

/** A link factory over fresh simulators; the board's water sensor reads 1840 mV. */
function links(tamper?: (line: string) => string) {
  const sims: SimFirmware[] = [];
  const openLink = async (): Promise<Transport> => {
    const world = emptyWorld();
    world.adcNoiseMv = 0;
    world.ties[34] = { type: "voltage", mv: 1840 };
    world.ties[26] = { type: "led" };
    const sim = new SimFirmware({ world });
    sims.push(sim);
    setTimeout(() => sim.powerOn(), 0);
    if (tamper === undefined) return sim;
    return {
      send: (l) => sim.send(l),
      onLine: (h) => sim.onLine((line) => h(tamper(line))),
      onClose: (h) => sim.onClose(h),
      close: () => sim.close(),
    };
  };
  return { sims, openLink };
}

describe("the strip", () => {
  it("runs the pasted water-level plan: stores it, shows the live line, and Stop releases every pin", async () => {
    const user = userEvent.setup();
    const l = links();
    render(<BoardStrip context={baseContext} run={runOf(WATER)} supported openLink={l.openLink} />);
    expect(screen.getByText(/Do the wiring and the meter checks on the sheets first/)).toBeTruthy();
    await user.click(screen.getByTestId("put-on-board"));
    await waitFor(() => expect(screen.getByTestId("live-line").textContent).toMatch(/1840 mV/), { timeout: 4000 });
    expect(screen.getByTestId("live-line").textContent).toMatch(/ · .* on$/);
    expect(l.sims[0]!.currentMode).toBe("run");
    await waitFor(() => expect(screen.getByTestId("board-alive")).toBeTruthy());
    await user.click(screen.getByTestId("stop-board"));
    await waitFor(() => expect(screen.getByTestId("board-stopped").textContent).toMatch(/starts it again when it is powered up/));
    expect(l.sims[0]!.currentMode).toBe("test");
    expect(l.sims[0]!.unsafePins).toEqual([]);
    expect(screen.getByTestId("put-on-board")).toBeTruthy();
  });

  it("runs LED + button as fixed by IGOR", async () => {
    const user = userEvent.setup();
    const l = links();
    render(<BoardStrip context={baseContext} run={runOf(BLINK)} supported openLink={l.openLink} />);
    await user.click(screen.getByTestId("put-on-board"));
    await waitFor(() => expect(screen.getByTestId("live-panel")).toBeTruthy(), { timeout: 4000 });
    expect(l.sims[0]!.currentMode).toBe("run");
  });

  it("refuses with one plain sentence when the board reports a different pin, and stays in test mode", async () => {
    const user = userEvent.setup();
    const l = links((line) => (line.includes("pins_echo") ? line.replace(/"gpio":(\d+)/, (_m, n: string) => `"gpio":${Number(n) + 1}`) : line));
    render(<BoardStrip context={baseContext} run={runOf(WATER)} supported openLink={l.openLink} />);
    await user.click(screen.getByTestId("put-on-board"));
    await waitFor(() => expect(screen.getByTestId("board-problem")).toBeTruthy(), { timeout: 4000 });
    expect(screen.getByTestId("board-problem").textContent).toMatch(/but the sheets put it on GPIO \d+\. Nothing is running\./);
    expect(l.sims[0]!.currentMode).toBe("test");
    expect(l.sims[0]!.storedConfig).toBeNull();
    expect(screen.queryByTestId("stop-board")).toBeNull();
  });

  it("says the link dropped in one sentence and offers Reconnect", async () => {
    const user = userEvent.setup();
    const l = links();
    render(<BoardStrip context={baseContext} run={runOf(WATER)} supported openLink={l.openLink} />);
    await user.click(screen.getByTestId("put-on-board"));
    await waitFor(() => expect(screen.getByTestId("live-panel")).toBeTruthy(), { timeout: 4000 });
    l.sims[0]!.disconnect();
    await waitFor(() => expect(screen.getByTestId("board-problem").textContent).toMatch(/The link to the board dropped/));
    await user.click(screen.getByTestId("reconnect-board"));
    await waitFor(() => expect(screen.getByTestId("live-panel")).toBeTruthy(), { timeout: 4000 });
    expect(l.sims).toHaveLength(2);
  });

  it("a port that does not answer as IGOR offers the install panel, and comes back to the button when it finishes", async () => {
    const user = userEvent.setup();
    const silent: Transport = { send: async () => undefined, onLine: () => () => undefined, onClose: () => () => undefined, close: async () => undefined };
    const bin = Uint8Array.from({ length: 64 }, (_, i) => i);
    const sha = createHash("sha256").update(bin).digest("hex");
    const manifest = {
      firmware: "igor", fw_version: FW_VERSION, proto: PROTO_MAJOR, proto_minor: PROTO_MINOR, board: "esp32-devkit-v1-30pin", chip: "ESP32",
      flash: { mode: "keep", freq: "keep", size: "keep" }, source_commit: "b".repeat(40), source_dirty: false,
      files: ["bootloader", "partition-table", "ota-data", "app"].map((role, i) => ({ path: `${role}.bin`, role, offset: [0x1000, 0x8000, 0xe000, 0x10000][i]!, offset_hex: "", size: 64, sha256: sha })),
    };
    const hello = { fw: "igor", fw_version: FW_VERSION, proto: PROTO_MAJOR, proto_minor: PROTO_MINOR, board: "esp32-devkit-v1-30pin", chip: "ESP32", mac: "x", mode: "test" as const, reset_reason: "external" as const, uptime_ms: 1, caps: [], config: null };
    const loader: FlashLoader = { connect: async () => ({ chipFamily: "ESP32", description: "ESP32" }), write: async () => undefined, reset: async () => undefined, close: async () => undefined };
    const deps: InstallDeps = {
      baseUrl: "/firmware/",
      fetchJson: async () => manifest,
      fetchBytes: async () => bin,
      sha256Hex: async (b) => createHash("sha256").update(b).digest("hex"),
      openLoader: async () => loader,
      openIgor: async () => ({ connect: async () => ({ status: "ready" as const, boot: null, hello, caps: [] }), close: async () => undefined }),
    };
    render(<BoardStrip context={baseContext} run={runOf(WATER)} supported openLink={async () => silent} installProps={{ requestPort: async () => ({}) as never, makeDeps: () => deps }} />);
    await user.click(screen.getByTestId("put-on-board"));
    await waitFor(() => expect(screen.getByTestId("install-detour")).toBeTruthy(), { timeout: 8000 });
    expect(screen.getByTestId("board-problem").textContent).toMatch(/did not answer like IGOR/);
    const detour = within(screen.getByTestId("install-detour"));
    await user.click(detour.getByRole("button", { name: "Install IGOR on my board" }));
    await user.click(detour.getByRole("button", { name: "Yes, replace the program on my board" }));
    await waitFor(() => expect(screen.queryByTestId("install-detour")).toBeNull(), { timeout: 4000 });
    expect(screen.getByTestId("put-on-board")).toBeTruthy();
  }, 20_000);

  it("a browser without Web Serial gets one quiet line and no button", () => {
    render(<BoardStrip context={baseContext} run={runOf(WATER)} supported={false} />);
    expect(screen.getByTestId("board-no-serial").textContent).toMatch(/Chrome or Edge on a computer/);
    expect(screen.queryByTestId("put-on-board")).toBeNull();
  });

  it("a plan with no run config shows no button and says why", () => {
    render(<BoardStrip context={baseContext} run={{ ok: false, sentences: ["IGOR has no card for U1."] }} supported />);
    expect(screen.getByTestId("board-unavailable").textContent).toMatch(/IGOR has no card for U1/);
    expect(screen.queryByTestId("put-on-board")).toBeNull();
  });
});

describe("the sheets page", () => {
  const stubSerial = () => Object.defineProperty(navigator, "serial", { value: { requestPort: async () => ({}) }, configurable: true });

  it("/sheets/blink-button has the button in the screen-only strip when Web Serial exists", () => {
    stubSerial();
    render(<SheetsPage id="blink-button" />);
    const button = screen.getByTestId("put-on-board");
    expect(button.closest(".sheet-no-print")).not.toBeNull();
  });

  it("/sheets/plan with the pasted water-level plan has the button", () => {
    stubSerial();
    sessionStorage.setItem(GUIDE_PLAN_KEY, JSON.stringify(WATER));
    render(<SheetsPage id="plan" />);
    expect(screen.getByTestId("put-on-board")).toBeTruthy();
  });

  it("without Web Serial the page says so quietly", () => {
    render(<SheetsPage id="blink-button" />);
    expect(screen.getByTestId("board-no-serial")).toBeTruthy();
    expect(screen.queryByTestId("put-on-board")).toBeNull();
  });
});
describe("changing a rule's number from the live panel", () => {
  it("stores the changed plan with pin sync and the board answers with the new number", async () => {
    const user = userEvent.setup();
    const l = links();
    render(<BoardStrip context={baseContext} run={runOf(WATER)} supported openLink={l.openLink} />);
    await user.click(screen.getByTestId("put-on-board"));
    await waitFor(() => expect(screen.getByTestId("live-line").textContent).toMatch(/1840 mV · .* on$/), { timeout: 4000 });
    const input = screen.getByRole("spinbutton");
    await user.clear(input);
    await user.type(input, "2000");
    await user.click(screen.getByRole("button", { name: "Update the board" }));
    await waitFor(() => expect(screen.getByTestId("update-note").textContent).toMatch(/keep the old one/), { timeout: 4000 });
    // 1840 mV is now under the number, so the LED goes off.
    await waitFor(() => expect(screen.getByTestId("live-line").textContent).toMatch(/1840 mV · .* off$/), { timeout: 4000 });
    expect(l.sims[0]!.currentMode).toBe("run");
    expect(JSON.stringify(l.sims[0]!.storedConfig?.rules)).toContain("2000");
  });
});
describe("names in the live panel and the number editor are the plan's own", () => {
  it("shows Water sensor and Water OK LED, not the cards' catalogue names", async () => {
    const user = userEvent.setup();
    const l = links();
    render(<BoardStrip context={baseContext} run={runOf(WATER)} supported openLink={l.openLink} />);
    await user.click(screen.getByTestId("put-on-board"));
    await waitFor(() => expect(screen.getByTestId("live-line").textContent).toMatch(/1840 mV/), { timeout: 4000 });
    expect(screen.getByTestId("live-line").textContent).toBe("Water sensor 1840 mV · Water OK LED on");
    expect(screen.getByRole("spinbutton").getAttribute("aria-label")).toBe("New number: Water sensor is above");
    expect(screen.getByTestId("threshold-edit").textContent).toContain("Water sensor is above");
  });

  it("falls back to the card's name when the plan gives none", () => {
    const bare = { ...WATER, parts: WATER.parts.map((p) => (p.ref === "U1" ? Object.fromEntries(Object.entries(p).filter(([k]) => k !== "name")) : p)) } as IGORPlan;
    const run = runOf(bare);
    expect(run.parts.find((p) => p.ref === "U1")!.name).toBe(baseContext.library.partCards.get("water-level-sensor")!.card.identity.name);
    expect(runOf(WATER).parts.find((p) => p.ref === "U1")!.name).toBe("Water sensor");
  });
});

describe("leaving while the board runs (spec firmware-and-bridge task 9, follow-up)", () => {
  it("unmounting the page releases every pin and closes the port", async () => {
    const user = userEvent.setup();
    const l = links();
    const view = render(<BoardStrip context={baseContext} run={runOf(WATER)} supported openLink={l.openLink} />);
    await user.click(screen.getByTestId("put-on-board"));
    await waitFor(() => expect(screen.getByTestId("live-panel")).toBeTruthy(), { timeout: 4000 });
    expect(l.sims[0]!.currentMode).toBe("run");
    view.unmount();
    await waitFor(() => expect(l.sims[0]!.currentMode).toBe("test"), { timeout: 3000 });
    expect(l.sims[0]!.unsafePins).toEqual([]);
    // The port is closed: nothing more can be sent to the board.
    await expect(l.sims[0]!.send("{}")).rejects.toThrow();
  });

  it("a different plan on the page releases the board and the strip starts again from the idle button", async () => {
    const user = userEvent.setup();
    const l = links();
    const view = render(<BoardStrip context={baseContext} run={runOf(WATER)} supported openLink={l.openLink} />);
    await user.click(screen.getByTestId("put-on-board"));
    await waitFor(() => expect(screen.getByTestId("live-panel")).toBeTruthy(), { timeout: 4000 });
    view.rerender(<BoardStrip context={baseContext} run={runOf(BLINK)} supported openLink={l.openLink} />);
    expect(screen.queryByTestId("live-panel")).toBeNull();
    expect(screen.queryByTestId("stop-board")).toBeNull();
    expect(screen.getByTestId("put-on-board")).toBeTruthy();
    await waitFor(() => expect(l.sims[0]!.currentMode).toBe("test"), { timeout: 3000 });
    expect(l.sims[0]!.unsafePins).toEqual([]);
  });

  it("leaving while the port is still being chosen means the board is never touched", async () => {
    const user = userEvent.setup();
    const l = links();
    let open: (() => void) | null = null;
    const gate = new Promise<void>((r) => (open = r));
    const view = render(
      <BoardStrip
        context={baseContext}
        run={runOf(WATER)}
        supported
        openLink={async () => {
          await gate;
          return l.openLink();
        }}
      />,
    );
    await user.click(screen.getByTestId("put-on-board"));
    view.unmount();
    open!();
    await new Promise((r) => setTimeout(r, 400));
    expect(l.sims[0]!.currentMode).toBe("test");
    expect(l.sims[0]!.storedConfig).toBeNull();
    await expect(l.sims[0]!.send("{}")).rejects.toThrow();
  });
});describe("the owner's percent plan (LED on above 1 % water)", () => {
  const owners = (): IGORPlan => {
    const plan = structuredClone(WATER);
    (plan.behavior!.rules![0] as { when: unknown }).when = { reading: "U1.level_pct", op: "gt", value: 1 };
    return plan;
  };

  it("runs as repaired by IGOR: the live line shows millivolts and the number says what its unit means", async () => {
    const user = userEvent.setup();
    const l = links();
    render(<BoardStrip context={baseContext} run={runOf(owners())} supported openLink={l.openLink} />);
    await user.click(screen.getByTestId("put-on-board"));
    await waitFor(() => expect(screen.getByTestId("live-line").textContent).toMatch(/1840 mV/), { timeout: 4000 });
    expect(screen.getByTestId("live-line").textContent).toBe("Water sensor 1840 mV · Water OK LED on");
    expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("400");
    expect(screen.getByTestId("threshold-unit-0.").textContent).toBe("mV (millivolts at the part's signal pin; higher is more water)");
    expect(screen.getByTestId("threshold-edit").textContent).not.toContain("%");
  });

  it("a percent rule IGOR cannot repair is not offered to the board, and one sentence says why", () => {
    const plan = EXAMPLES.find((e) => e.id === "night-light")!.plan as IGORPlan;
    const pct = structuredClone(plan);
    (pct.behavior!.rules![0] as { when: unknown }).when = { reading: "U1.light_pct", op: "gt", value: 50 };
    const run = runPlanFor(planVerdict(pct, baseContext).plan, baseContext);
    render(<BoardStrip context={baseContext} run={run} supported />);
    expect(screen.queryByTestId("put-on-board")).toBeNull();
    expect(screen.getByTestId("board-unavailable").textContent).toMatch(/Light sensor's percent reading, which needs a two-point calibration/);
  });
});

describe("an empty port list", () => {
  const cancelled = async (): Promise<Transport> => {
    throw new DOMException("No port selected by the user.", "NotFoundError");
  };

  it("closing the port list with no port chosen shows the help, and the button stays", async () => {
    const user = userEvent.setup();
    render(<BoardStrip context={baseContext} run={runOf(WATER)} supported openLink={cancelled} />);
    expect(screen.queryByTestId("port-help")).toBeNull();
    await user.click(screen.getByTestId("put-on-board"));
    const help = await screen.findByTestId("port-help");
    expect(help.textContent).toContain(PORT_HELP_TITLE);
    const items = within(help).getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toEqual([...PORT_HELP_STEPS]);
    expect(items[0]).toMatch(/only charge/);
    expect(items[1]).toMatch(/Device Manager.*CP2102 USB to UART Bridge Controller.*CH340.*Silicon Labs CP210x driver.*CH341SER driver from WCH/);
    const link = within(help).getByRole("link", { name: "Silicon Labs CP210x driver" });
    expect(link.getAttribute("href")).toBe("https://www.silabs.com/developers/usb-to-uart-bridge-vcp-drivers");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(within(help).getAllByRole("link")).toHaveLength(1);
    expect(items[2]).toMatch(/Arduino Serial Monitor or another IGOR tab/);
    expect(items[3]).toMatch(/Unplug the board, plug it in again and press the button again/);
    expect(screen.queryByTestId("port-help-toggle")).toBeNull();
    expect(screen.queryByTestId("board-problem")).toBeNull();
    expect(screen.getByTestId("put-on-board")).toBeTruthy();
  });

  it("choosing a port shows no help", async () => {
    const user = userEvent.setup();
    const l = links();
    render(<BoardStrip context={baseContext} run={runOf(WATER)} supported openLink={l.openLink} />);
    await user.click(screen.getByTestId("put-on-board"));
    await waitFor(() => expect(screen.getByTestId("live-line").textContent).toMatch(/1840 mV/), { timeout: 4000 });
    expect(screen.queryByTestId("port-help")).toBeNull();
    expect(screen.queryByTestId("port-help-toggle")).toBeNull();
  });

  it("a port that will not open still says so, with no help block", async () => {
    const user = userEvent.setup();
    const busyPort = async (): Promise<Transport> => {
      throw new DOMException("Failed to open serial port.", "NetworkError");
    };
    render(<BoardStrip context={baseContext} run={runOf(WATER)} supported openLink={busyPort} />);
    await user.click(screen.getByTestId("put-on-board"));
    await waitFor(() => expect(screen.getByTestId("board-problem").textContent).toMatch(/Could not open the port/));
    expect(screen.queryByTestId("port-help")).toBeNull();
  });

  it("\"Board not in the list?\" under the button opens the same help", async () => {
    const user = userEvent.setup();
    render(<BoardStrip context={baseContext} run={runOf(WATER)} supported />);
    const toggle = screen.getByTestId("port-help-toggle");
    expect(toggle.textContent).toBe("Board not in the list?");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const items = within(screen.getByTestId("port-help")).getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toEqual([...PORT_HELP_STEPS]);
    await user.click(toggle);
    expect(screen.queryByTestId("port-help")).toBeNull();
  });

  it("the help names only chips the port filter lets through", () => {
    const chips = (SIM_BOARD_PROFILE.usb_serial?.usb_ids ?? []).map((u) => u.chip);
    expect(PORT_HELP_STEPS[1]).toContain(`with a ${chips.slice(0, -1).join(", ")} or ${chips[chips.length - 1]} chip`);
  });

  it("no Web Serial: the browser sentence alone, no port help", () => {
    render(<BoardStrip context={baseContext} run={runOf(WATER)} supported={false} />);
    expect(screen.getByTestId("board-no-serial")).toBeTruthy();
    expect(screen.queryByTestId("port-help-toggle")).toBeNull();
  });
});
