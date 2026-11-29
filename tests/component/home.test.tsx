// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import HomeClient from "../../app/start/home-client";

afterEach(cleanup);

describe("home page", () => {
  it("a short promise, one moving picture, and exactly three doors that end on the workbench or its way in", () => {
    render(<HomeClient />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/IGOR checks it, fixes it, then lets you build it on screen/);
    expect(screen.getByRole("img", { name: /Breadboard drawing/ })).toBeTruthy();
    const doors = screen.getByRole("navigation", { name: "Ways in" });
    const links = Array.from(doors.querySelectorAll("a"));
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/check", "/make", "/bench/blink-button"]);
    expect(links.map((a) => a.querySelector("span span")?.textContent)).toEqual(["Paste an AI plan", "Start from my parts", "Try an example"]);
  });

  it("keeps the 30-second demo as a small link and has no jargon on the page", () => {
    render(<HomeClient />);
    expect(screen.getByRole("link", { name: "Watch the 30-second demo" }).getAttribute("href")).toBe("/build/preview?demo=judge");
    expect(document.body.textContent).not.toMatch(/\b(fault|net|gate)s?\b/i);
  });
});
