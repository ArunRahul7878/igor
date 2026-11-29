/**
 * From a part card to the `opts` of an `i2c-generic` run-mode device
 * (contract, Clarifications to v1, C-01). The card's `runtime.i2c` holds the
 * declarative register steps; the address and the identity check come from
 * the card's `interface`, so nothing is written down twice. Pure.
 */
import type { IGORPartCard } from "../parts/generated/part-card";
import type { JsonObject } from "./protocol";

export type CardRuntimeResult =
  | { ok: true; opts: JsonObject; readings: string[] }
  | { ok: false; reason: "not_i2c_generic" | "no_runtime_i2c" | "no_id_register" | "reading_without_read" };

/** `address` defaults to the card's default address; pass the build's address when the plan moved it. */
export function i2cGenericOpts(card: Pick<IGORPartCard, "interface" | "runtime">, address?: string): CardRuntimeResult {
  if (card.runtime.driver !== "i2c-generic" || card.interface.type !== "i2c") return { ok: false, reason: "not_i2c_generic" };
  const spec = card.runtime.i2c;
  if (spec === undefined) return { ok: false, reason: "no_runtime_i2c" };
  const readings = card.runtime.readings.map((r) => r.id);
  for (const id of readings) if (!spec.reads.some((r) => r.reading === id)) return { ok: false, reason: "reading_without_read" };
  const opts: JsonObject = {
    address: address ?? card.interface.default_address,
    init: spec.init.map((s) => ({ reg: s.reg, value: s.value })),
    reads: spec.reads.map((r) => {
      const o: JsonObject = { reading: r.reading, reg: r.reg };
      if (r.len !== undefined) o.len = r.len;
      if (r.signed !== undefined) o.signed = r.signed;
      if (r.big_endian !== undefined) o.big_endian = r.big_endian;
      if (r.scale !== undefined) o.scale = r.scale;
      if (r.offset !== undefined) o.offset = r.offset;
      return o;
    }),
  };
  if (spec.init_delay_ms !== undefined) opts.init_delay_ms = spec.init_delay_ms;
  if (spec.check_id === true) {
    const id = card.interface.id_register;
    if (id === null) return { ok: false, reason: "no_id_register" };
    opts.id = { reg: id.reg, expect: [...id.expect] };
  }
  return { ok: true, opts, readings };
}
