// Feature: mcp-sheets, Property 5: Output always validates against the published schema (S5)
// **Validates: Requirements 8.5**
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compileToolSchemas } from "../../src/connect";
import { TOOLS } from "../../src/connect/registry";
import { defaultProfile, library, makeCtx } from "../helpers/connect-fixtures";
import { arbGarbage, arbMutatedInput, arbValidInput } from "./arbitraries/mcp-inputs";
import { fcParams } from "./helpers/fc-config";

const board = defaultProfile();
const tool = TOOLS.find((t) => t.name === "get_sheets")!;
const validate = compileToolSchemas().output.get("get_sheets")!;
const ctxPromise = makeCtx();

describe("Property 5: get_sheets results match the published output schema (S5)", { timeout: 1_200_000 }, () => {
  for (const [name, arb] of [
    ["valid inputs", arbValidInput("get_sheets")],
    ["garbage inputs", arbGarbage],
    ["near-valid inputs", arbMutatedInput("get_sheets")],
  ] as const) {
    it(`holds for ${name}`, async () => {
      const ctx = await ctxPromise;
      fc.assert(
        fc.property(arb, (input) => {
          let out: unknown;
          expect(() => {
            out = tool.handler(input, library, board, ctx);
          }).not.toThrow();
          const received = JSON.parse(JSON.stringify(out)) as unknown;
          if (!validate(received)) throw new Error(`output does not match its schema: ${JSON.stringify(validate.errors?.slice(0, 3))} for ${JSON.stringify(out).slice(0, 400)}`);
        }),
        fcParams(),
      );
    });
  }
});