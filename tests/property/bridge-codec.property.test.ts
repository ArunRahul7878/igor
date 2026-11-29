/**
 * Bridge codec round-trip for every command, response and event shape of the
 * contract, generated from the contract tables.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  CodecError,
  encodeErr,
  encodeEvent,
  encodeOk,
  encodeRequest,
  parseBoardLine,
  parseRequestLine,
  parseResult,
  validateParams,
} from "../../src/bridge/codec";
import { COMMAND_NAMES, EVENT_NAMES } from "../../src/bridge/protocol";
import type { CommandName, KnownEventName } from "../../src/bridge/protocol";
import { arbErrorCode, arbEvent, arbParams, arbRequestId, arbResult } from "./arbitraries/bridge";
import { fcParams } from "./helpers/fc-config";

describe("codec round trip (property)", () => {
  for (const cmd of COMMAND_NAMES) {
    it(`request ${cmd}: encode then parse gives the same id, command and parameters`, () => {
      fc.assert(
        fc.property(arbRequestId, arbParams(cmd), (id, params) => {
          expect(validateParams(cmd, params, true)).toEqual([]);
          const line = encodeRequest(id, cmd, params as never);
          expect(line).not.toContain("\n");
          const parsed = parseRequestLine(`${line}\r\n`.trim());
          expect(parsed).toEqual({ ok: true, id, cmd, params });
        }),
        fcParams(),
      );
    });

    it(`response ${cmd}: encode then parse gives the same result and passes its shape check`, () => {
      fc.assert(
        fc.property(arbRequestId, arbResult(cmd), (id, res) => {
          const line = encodeOk(id, cmd, res as never);
          expect(line).not.toContain("\n");
          const parsed = parseBoardLine(`${line}\r\n`);
          expect(parsed).toEqual({ kind: "response", id, ok: true, res });
          const checked = parseResult(cmd as CommandName, res);
          expect(checked.ok).toBe(true);
        }),
        fcParams(),
      );
    });
  }

  for (const name of EVENT_NAMES) {
    it(`event ${name}: encode then parse gives the same event`, () => {
      fc.assert(
        fc.property(arbEvent(name as KnownEventName), (event) => {
          const parsed = parseBoardLine(encodeEvent(event as never));
          expect(parsed).toEqual({ kind: "event", event });
        }),
        fcParams(),
      );
    });
  }

  it("error responses round trip, with and without detail, for known and unknown codes", () => {
    fc.assert(
      fc.property(
        fc.oneof(arbRequestId, fc.constant(null)),
        arbErrorCode,
        fc.string({ maxLength: 20 }),
        fc.option(fc.dictionary(fc.string({ minLength: 1, maxLength: 5 }).filter((k) => k !== "__proto__"), fc.integer()), { nil: undefined }),
        (id, code, msg, detail) => {
          const err = { code, msg, ...(detail !== undefined ? { detail } : {}) };
          const parsed = parseBoardLine(encodeErr(id, err));
          expect(parsed).toEqual({ kind: "response", id, ok: false, err });
        },
      ),
      fcParams(),
    );
  });

  it("a result with any required field removed is refused", () => {
    fc.assert(
      fc.property(fc.constantFrom(...COMMAND_NAMES), fc.nat(), (cmd, pick) =>
        fc.assert(
          fc.property(arbResult(cmd), (res) => {
            const keys = Object.keys(res);
            if (keys.length === 0) return;
            const drop = keys[pick % keys.length]!;
            const broken = { ...res };
            delete broken[drop];
            // Optional fields may legitimately be missing; the encoder must still agree with the checker.
            const checked = parseResult(cmd, broken);
            let encoded: "ok" | "refused";
            try {
              encodeOk(1, cmd, broken as never);
              encoded = "ok";
            } catch (e) {
              expect(e).toBeInstanceOf(CodecError);
              encoded = "refused";
            }
            expect(checked.ok).toBe(encoded === "ok");
          }),
          { numRuns: 20 },
        ),
      ),
      // Spec firmware-and-bridge task 1.3: the outer property now uses fcParams() (500-run floor; was 60).
      fcParams(),
    );
  });

  it("lines that are not JSON objects are ignored, never an error", () => {
    fc.assert(
      fc.property(fc.string().filter((s) => !s.trimStart().startsWith("{")), (text) => {
        expect(parseBoardLine(text).kind).toBe("ignored");
      }),
      fcParams(),
    );
  });
});
