import { describe, expect, it } from "vitest";
import { base64ByteLength, scaledDimensions, stripDataUrlPrefix } from "./shrink-image";

describe("shrink-image helpers", () => {
  it("scales photos proportionally so the long side is at most 1600 px", () => {
    expect(scaledDimensions(1200, 900)).toEqual({ width: 1200, height: 900 });
    expect(scaledDimensions(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(scaledDimensions(2000, 4000)).toEqual({ width: 800, height: 1600 });
    expect(scaledDimensions(1600, 1600)).toEqual({ width: 1600, height: 1600 });
  });

  it("computes decoded byte length of base64 strings accurately", () => {
    expect(base64ByteLength("")).toBe(0);
    expect(base64ByteLength("AAAA")).toBe(3);
    expect(base64ByteLength("AAA=")).toBe(2);
    expect(base64ByteLength("AA==")).toBe(1);
  });

  it("strips the data URL prefix", () => {
    expect(stripDataUrlPrefix("data:image/jpeg;base64,ABCD")).toBe("ABCD");
    expect(stripDataUrlPrefix("ABCD")).toBe("ABCD");
  });
});
