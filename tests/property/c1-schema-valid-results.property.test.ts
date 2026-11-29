// Feature: connect, Property 2: Schema-valid results, on valid and on garbage input (C1)
// **Validates: Requirements 3.5, 3.6, 3.7, 3.8, 11.3**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compileToolSchemas } from "../../src/connect";
import { TOOLS } from "../../src/connect/registry";
import { defaultProfile, library } from "../helpers/connect-fixtures";
import { arbGarbage, arbMutatedInput, arbValidInput } from "./arbitraries/mcp-inputs";
import { fcParams } from "./helpers/fc-config";

const ctx = { igorVersion: "t", dataHash: "0".repeat(64) };
const board = defaultProfile();
const validators = compileToolSchemas();

describe("Property 2: schema-valid results (C1)", () => {
  it("runs at least 500 cases per tool", () => {
    expect(fcParams().numRuns).toBeGreaterThanOrEqual(500);
  });

  for (const tool of TOOLS) {
    describe(tool.name, () => {
      const validate = validators.output.get(tool.name)!;
      const check = (input: unknown): void => {
        let out: unknown;
        expect(() => {
          out = tool.handler(input, library, board, ctx);
        }).not.toThrow();
        // A real response travels as JSON, so validate what a client would receive.
        const received = JSON.parse(JSON.stringify(out)) as unknown;
        const ok = validate(received);
        if (!ok) throw new Error(`${tool.name} output does not match its schema: ${JSON.stringify(validate.errors?.slice(0, 3))} for ${JSON.stringify(out).slice(0, 400)}`);
      };
      it("valid inputs give schema-valid results", () => {
        fc.assert(fc.property(arbValidInput(tool.name), (input) => check(input)), fcParams());
      });
      it("garbage inputs give schema-valid results and no throw", () => {
        fc.assert(fc.property(arbGarbage, (input) => check(input)), fcParams());
      });
      it("near-valid inputs give schema-valid results and no throw", () => {
        fc.assert(fc.property(arbMutatedInput(tool.name), (input) => check(input)), fcParams());
      });
    });
  }
});
