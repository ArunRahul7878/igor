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
    expect(screen.getByText(/Flashing the IGOR firmware onto a blank board comes later/)).toBeTruthy();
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
