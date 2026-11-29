import { describe, expect, it } from "vitest";
import { LineSplitter } from "./line-splitter";

describe("LineSplitter", () => {
  it("joins chunks, drops CR, keeps empty lines", () => {
    const s = new LineSplitter();
    expect(s.push('{"a":')).toEqual([]);
    expect(s.push('1}\r\n{"b":2}\n\nrest')).toEqual(['{"a":1}', '{"b":2}', ""]);
    expect(s.push("\n")).toEqual(["rest"]);
  });
  it("discards a runaway line up to its newline and carries on", () => {
    const s = new LineSplitter(10);
    expect(s.push("x".repeat(30))).toEqual([]);
    expect(s.push("yyyy\nok\n")).toEqual(["ok"]);
  });
  it("discards an over-long line that arrives whole", () => {
    expect(new LineSplitter(10).push(`${"x".repeat(30)}\nok\n`)).toEqual(["ok"]);
  });
});
