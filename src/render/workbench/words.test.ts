import { describe, expect, it } from "vitest";
import { holeNames } from "./words";

describe("holeNames", () => {
  it("says hole e19, as the drawing and the stage pages do", () => {
    expect(holeNames("one leg in column 19, row e and the other in column 23, row e.")).toBe("one leg in hole e19 and the other in hole e23.");
    expect(holeNames("Push it into the right breadboard, column 20, row c.")).toBe("Push it into hole c20 on the right breadboard.");
    expect(holeNames("row e, column 19")).toBe("hole e19");
    expect(holeNames("nothing to change here")).toBe("nothing to change here");
  });
});
