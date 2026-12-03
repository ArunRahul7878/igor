/**
 * Feature: mcp-sheets, Property L5: Stdio reload finds the good, keeps the last good on the bad.
 *
 * For all sequences of operations on a temporary library folder (add a valid card, add a card
 * that is not JSON, add a card that fails the schema, rewrite a card as valid or broken, remove
 * a card), each `current()` call after the operation:
 * - with no broken file in the folder, holds exactly the real cards plus every valid added card,
 *   and carries no Load_Notice;
 * - with a broken file in the folder, holds the library of the last call that had none, and
 *   carries a Load_Notice naming one of the broken files;
 * - never throws.
 * The oracle is a plain set model of the folder. The real data/parts is never written.
 *
 * Validates: Requirements 18.2, 18.4, 18.5, 22.6.
 */
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { loadReloadableDeps } from "../../app/api/mcp/library-watch";
import { BROKEN_JSON, newCardText, schemaBadCardText, tempLibrary } from "../helpers/reload-fixtures";
import type { TempLibrary } from "../helpers/reload-fixtures";
import { fcParams } from "./helpers/fc-config";

type State = "good" | "not-json" | "bad-schema";
type Op = { kind: "write"; slot: number; state: State } | { kind: "remove"; slot: number };

const SLOTS = 3;
const idOf = (slot: number): string => `l5-card-${slot}`;
const fileOf = (slot: number): string => `${idOf(slot)}.json`;

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant("write" as const), slot: fc.integer({ min: 0, max: SLOTS - 1 }), state: fc.constantFrom<State>("good", "not-json", "bad-schema") }),
  fc.record({ kind: fc.constant("remove" as const), slot: fc.integer({ min: 0, max: SLOTS - 1 }) }),
);

const textFor = (slot: number, state: State): string =>
  state === "good" ? newCardText(idOf(slot)) : state === "not-json" ? BROKEN_JSON : schemaBadCardText(idOf(slot));

describe("Property L5: stdio reload finds the good, keeps the last good on the bad", () => {
  const libs: TempLibrary[] = [];
  afterAll(() => {
    for (const l of libs) l.dispose();
  });

  it("follows the folder model over any sequence of adds, breaks, fixes and removes", async () => {
    const realIds = [...(await loadReloadableDeps().current()).lib.partCards.keys()].sort();

    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 5 }), async (ops) => {
        const lib = tempLibrary();
        libs.push(lib);
        try {
          const live = loadReloadableDeps({ root: lib.root });
          const folder = new Map<number, State>();
          let lastGood = new Set(realIds);
          const first = await live.current();
          expect(first.ctx.loadNotice).toBeUndefined();

          for (const op of ops) {
            if (op.kind === "write") {
              folder.set(op.slot, op.state);
              lib.writePart(fileOf(op.slot), textFor(op.slot, op.state));
            } else {
              folder.delete(op.slot);
              lib.removePart(fileOf(op.slot));
            }

            const deps = await live.current(); // must not throw (18.6)
            const held = [...deps.lib.partCards.keys()].sort();
            const broken = [...folder].filter(([, s]) => s !== "good").map(([slot]) => `data/parts/${fileOf(slot)}`);

            if (broken.length === 0) {
              const expected = new Set([...realIds, ...[...folder.keys()].map(idOf)]);
              expect(held).toEqual([...expected].sort()); // 18.2, 18.5
              expect(deps.ctx.loadNotice).toBeUndefined(); // 18.5
              lastGood = expected;
            } else {
              expect(held).toEqual([...lastGood].sort()); // 18.4: last good library
              expect(broken).toContain(deps.ctx.loadNotice?.file); // 18.4: names a broken file
              expect(deps.ctx.loadNotice?.sentence).toContain(deps.ctx.loadNotice?.file as string);
            }
          }
        } finally {
          lib.dispose();
        }
      }),
      fcParams() as fc.Parameters<[Op[]]>,
    );
  }, 600_000);
});
