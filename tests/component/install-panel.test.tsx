// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import InstallPanel from "../../app/connect/install-panel";
import { PORT_HELP_STEPS, PORT_HELP_TITLE } from "../../app/connect/port-help";
import type { FlashLoader, InstallDeps } from "../../src/bridge/flash";
import { PROTO_MAJOR, PROTO_MINOR } from "../../src/bridge/protocol";
import { FW_VERSION } from "../../src/bridge/sim-firmware";
import type { SerialPortLike } from "../../src/bridge/web-serial-transport";

afterEach(cleanup);

const bin = Uint8Array.from({ length: 64 }, (_, i) => i);
const sha = createHash("sha256").update(bin).digest("hex");
const manifest = {
  firmware: "igor", fw_version: FW_VERSION, proto: PROTO_MAJOR, proto_minor: PROTO_MINOR, board: "esp32-devkit-v1-30pin", chip: "ESP32",
  flash: { mode: "keep", freq: "keep", size: "keep" }, source_commit: "b".repeat(40), source_dirty: false,
  files: ["bootloader", "partition-table", "ota-data", "app"].map((role, i) => ({ path: `${role}.bin`, role, offset: [0x1000, 0x8000, 0xe000, 0x10000][i]!, offset_hex: "", size: 64, sha256: sha })),
};
const hello = { fw: "igor", fw_version: FW_VERSION, proto: PROTO_MAJOR, proto_minor: PROTO_MINOR, board: "esp32-devkit-v1-30pin", chip: "ESP32-D0WD-V3", mac: "x", mode: "test" as const, reset_reason: "external" as const, uptime_ms: 1, caps: [], config: null };

/** A controllable fake: the test decides when the write moves and how each step ends. */
function fake(opts: { connectFails?: boolean } = {}) {
  let release: (() => void) | null = null;
  let progress: ((i: number, w: number, t: number) => void) | null = null;
  const calls: string[] = [];
  const loader: FlashLoader = {
    connect: async () => {
      calls.push("connect");
      if (opts.connectFails) throw new Error("Failed to connect with the device");
      return { chipFamily: "ESP32", description: "ESP32-D0WD-V3" };
    },
    write: (images, onProgress) => {
      calls.push(`write ${images.length}`);
      progress = onProgress;
      return new Promise<void>((r) => { release = r; });
    },
    reset: async () => { calls.push("reset"); },
    close: async () => { calls.push("close"); },
  };
  const deps: InstallDeps = {
    baseUrl: "/firmware/",
    fetchJson: async () => manifest,
    fetchBytes: async () => bin,
    sha256Hex: async (b) => createHash("sha256").update(b).digest("hex"),
    openLoader: async () => loader,
    openIgor: async () => ({ connect: async () => ({ status: "ready" as const, boot: null, hello, caps: [] }), close: async () => undefined }),
  };
  return {
    calls,
    deps,
    move: (fileIndex: number, written: number) => progress?.(fileIndex, written, 64),
    finish: () => release?.(),
  };
}
const port = {} as SerialPortLike;

describe("Install IGOR on my board", () => {
  it("unsupported browser: says so and offers no install button", () => {
    render(<InstallPanel supported={false} />);
    expect(screen.getByText(/Installing needs Chrome or Edge on a computer/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Install IGOR on my board" })).toBeNull();
  });

  it("never starts without the explicit second tap, and says it replaces the program", async () => {
    const user = userEvent.setup();
    let asked = 0;
    const f = fake();
    render(<InstallPanel supported requestPort={async () => { asked++; return port; }} makeDeps={() => f.deps} />);
    await user.click(screen.getByRole("button", { name: "Install IGOR on my board" }));
    expect(asked).toBe(0);
    expect(screen.getByText(/This replaces whatever program is on the board now/)).toBeTruthy();
    expect(screen.getByText("CP2102")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(asked).toBe(0);
    expect(f.calls).toEqual([]);
  });

  it("connecting, progress, success", async () => {
    const user = userEvent.setup();
    const f = fake();
    const done: unknown[] = [];
    render(<InstallPanel supported requestPort={async () => port} makeDeps={() => f.deps} onFinished={(r) => done.push(r)} />);
    await user.click(screen.getByRole("button", { name: "Install IGOR on my board" }));
    await user.click(screen.getByRole("button", { name: "Yes, replace the program on my board" }));
    await waitFor(() => expect(f.calls).toEqual(["connect", "write 4"]));
    const bar = await screen.findByRole("progressbar", { name: "Writing the firmware" });
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    act(() => f.move(1, 64));
    await waitFor(() => expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50"));
    expect(screen.getByText(/50% written. Do not unplug the board/)).toBeTruthy();
    expect(screen.getByRole("list", { name: "Install steps" }).querySelector("[aria-current=step]")?.textContent).toMatch(/Write the firmware/);
    act(() => f.move(3, 64));
    await act(async () => { f.finish(); });
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(new RegExp(`IGOR ${FW_VERSION.replace(/\./g, "\\.")} is on your board`)));
    expect(f.calls).toEqual(["connect", "write 4", "reset", "close"]);
    expect(done).toMatchObject([{ ok: true, fwVersion: FW_VERSION }]);
  });

  it("failure to connect shows the BOOT hint and Try again starts over from the port chooser", async () => {
    const user = userEvent.setup();
    let asked = 0;
    const f = fake({ connectFails: true });
    render(<InstallPanel supported requestPort={async () => { asked++; return port; }} makeDeps={() => f.deps} />);
    await user.click(screen.getByRole("button", { name: "Install IGOR on my board" }));
    await user.click(screen.getByRole("button", { name: "Yes, replace the program on my board" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/did not go into install mode/);
    expect(alert.textContent).toMatch(/Hold down the button marked BOOT/);
    expect(f.calls).not.toContain("write 4");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(asked).toBe(2));
  });

  it("closing the port chooser goes back to the confirmation, with nothing written", async () => {
    const user = userEvent.setup();
    const f = fake();
    render(<InstallPanel supported requestPort={async () => { throw new DOMException("No port selected", "NotFoundError"); }} makeDeps={() => f.deps} />);
    await user.click(screen.getByRole("button", { name: "Install IGOR on my board" }));
    await user.click(screen.getByRole("button", { name: "Yes, replace the program on my board" }));
    await screen.findByRole("button", { name: "Yes, replace the program on my board" });
    expect(f.calls).toEqual([]);
  });

  it("closing the port chooser with no port chosen shows the port help; a new try clears it", async () => {
    const user = userEvent.setup();
    const f = fake();
    let asked = 0;
    const requestPort = async (): Promise<SerialPortLike> => {
      asked += 1;
      if (asked === 1) throw new DOMException("No port selected", "NotFoundError");
      throw new Error("the port is busy");
    };
    render(<InstallPanel supported requestPort={requestPort} makeDeps={() => f.deps} />);
    expect(screen.queryByTestId("install-port-help")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Install IGOR on my board" }));
    expect(screen.queryByTestId("install-port-help")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Yes, replace the program on my board" }));
    const help = await screen.findByTestId("install-port-help");
    expect(help.textContent).toContain(PORT_HELP_TITLE);
    expect(within(help).getAllByRole("listitem").map((li) => li.textContent)).toEqual([...PORT_HELP_STEPS]);
    expect(within(help).getByRole("link", { name: "Silicon Labs CP210x driver" }).getAttribute("href")).toBe("https://www.silabs.com/developers/usb-to-uart-bridge-vcp-drivers");
    expect(f.calls).toEqual([]);
    // Any other failure to get a port goes back to the confirmation as before, without the help.
    await user.click(screen.getByRole("button", { name: "Yes, replace the program on my board" }));
    await waitFor(() => expect(asked).toBe(2));
    await waitFor(() => expect(screen.queryByTestId("install-port-help")).toBeNull());
    expect(screen.getByRole("button", { name: "Yes, replace the program on my board" })).toBeTruthy();
  });

  it("blocked while a connection is open", () => {
    render(<InstallPanel supported blocked="Disconnect first." />);
    expect((screen.getByRole("button", { name: "Install IGOR on my board" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Disconnect first.")).toBeTruthy();
  });
});
