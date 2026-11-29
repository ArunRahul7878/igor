// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CheckClient from "../../app/check/check-client";

afterEach(cleanup);

const pickExample = async (title: RegExp) => {
  const user = userEvent.setup();
  render(<CheckClient />);
  await user.click(screen.getByRole("button", { name: title }));
  return user;
};

describe("check page click-through", () => {
  it("ultrasonic with no divider: blocker, Apply fixes, Revision A with no blockers", async () => {
    const user = await pickExample(/Ultrasonic, no divider/);

    expect(screen.getByText(/1 Blocker, 1 Warning/)).toBeTruthy();
    expect(screen.getAllByText("Blocker").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Revision A/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Apply fixes" }));

    expect(screen.getByRole("heading", { name: "Revision A" })).toBeTruthy();
    expect(screen.getByText(/0 Blockers/)).toBeTruthy();
    expect(screen.getByText(/Buildable\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Apply fixes" })).toBeNull();
  });

  it("weather station: blocked, pick a display version, check re-runs and is buildable", async () => {
    const user = await pickExample(/Desk weather station/);

    expect(screen.getByText(/Not buildable yet/)).toBeTruthy();
    const group = screen.getByRole("group", { name: /Which DS1 Display do you have/ });
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(2);
    expect(within(group).getByText(/GND VCC SCL SDA/)).toBeTruthy();
    expect(within(group).getByText(/VCC GND SCL SDA/)).toBeTruthy();

    await user.click(radios[1]);

    expect((radios[1] as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByText(/Not buildable yet/)).toBeNull();
    expect(screen.getByText(/0 Blockers, 0 Warnings, 0 Notes\. Buildable\./)).toBeTruthy();

    // Changing the pick re-runs the check again.
    await user.click(radios[0]);
    expect((radios[0] as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/Buildable\./)).toBeTruthy();
  });

  it("shows the unverified note as one line with the parts behind a fold", async () => {
    await pickExample(/Ultrasonic distance/);
    expect(screen.getByText(/has not been hand-checked yet/)).toBeTruthy();
    expect(screen.getByText("Which parts")).toBeTruthy();
  });

  it("shows plain-language title and what could go wrong on a card", async () => {
    await pickExample(/Ultrasonic, no divider/);
    expect(screen.getAllByText(/What could go wrong/).length).toBeGreaterThan(0);
  });
});
