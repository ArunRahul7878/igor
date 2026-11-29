/**
 * A fix said as done, in a beginner's words. Pure.
 *
 * Reads the fix's structured operations (the parts it added, the connections it
 * made, moved or removed, the values it set) and the plan it was computed for.
 * It never edits the rule's own sentence and knows no rule, part or plan id:
 * kinds come from the part cards, values from the operations, pins from the
 * endpoints.
 *
 * Operation kinds covered: add-part, add-connection, remove-connection,
 * move-end, set-value, set-variant, set-param. All seven of the rules' patch
 * operations; a fix made only of operations the reader cannot place still says
 * "IGOR changed the plan" rather than nothing.
 */
import { parseValue } from "../parts";
import type { IGORPlan, Library } from "../parts";
import type { Fix, PatchOp } from "../rules";

export interface PartWords {
  /** The part in words, for example `the HC-SR04`. */
  part(ref: string): string;
}

const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six"];

/** `2k2` as `2.2 kΩ`, `470uF` as `470 µF`; text that is not a value comes back as written. */
export function readableValue(text: string): string {
  const r = parseValue(text);
  if (!r.ok) return text;
  const { value, unit } = r.value;
  const symbol = unit === "ohm" ? "Ω" : unit === "farad" ? "F" : "H";
  const table = (unit === "ohm" ? [["M", 1e6], ["k", 1e3], ["", 1]] : unit === "farad" ? [["", 1], ["m", 1e-3], ["µ", 1e-6], ["n", 1e-9], ["p", 1e-12]] : [["", 1], ["m", 1e-3], ["µ", 1e-6], ["n", 1e-9]]) as [string, number][];
  const [prefix, scale] = table.find(([, s]) => value >= s * 0.9999) ?? table[table.length - 1];
  const n = Number((value / scale).toPrecision(4));
  return `${String(n)} ${prefix}${symbol}`;
}

type Ends = { from: string; to: string };

function nameOfKind(plan: IGORPlan, library: Library, ref: string): string {
  const entry = plan.parts.find((p) => p.ref === ref);
  const card = entry === undefined ? undefined : library.partCards.get(entry.part)?.card.identity.name;
  const base = (card ?? entry?.name ?? "part").split(",")[0].trim();
  return /^[A-Z0-9]{2,}/.test(base) ? base : base.charAt(0).toLowerCase() + base.slice(1);
}

/** `a, b and c`. */
const joinWords = (xs: string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

const article = (word: string): string => (/^[aeiou]/i.test(word) ? "an" : "a");

/** The fix as a sentence about what IGOR did. `before` is the plan the fix was computed for, `fixed` the plan after all fixes. */
export function doneSentence(fix: Fix, before: IGORPlan, fixed: IGORPlan, library: Library, words: PartWords): string {
  const ops = fix.ops as PatchOp[];
  const added = ops.flatMap((o) => (o.op === "add-part" ? [o.part] : []));
  const addedRefs = new Set(added.map((p) => p.ref));
  /** The pin as printed on the part: the card's label (`long leg (+)`, `Echo`); a leg or side needs no "pin" after it. */
  const pinWords = (ref: string, pin: string): string => {
    const entry = fixed.parts.find((p) => p.ref === ref) ?? before.parts.find((p) => p.ref === ref);
    const label = (entry === undefined ? undefined : library.partCards.get(entry.part)?.card.pins.find((x) => x.id === pin)?.label) ?? pin;
    return /\b(leg|side|wire|lead|terminal)\b/i.test(label) ? `the ${label}` : `the ${label} pin`;
  };
  const end = (e: string): string => {
    const [ref, ...rest] = e.split(".");
    const pin = rest.join(".");
    if (ref === "board") return `the ${pin} pin`;
    return pin === "" ? words.part(ref) : `${words.part(ref)}'s ${pinWords(ref, pin).replace(/^the /, "")}`;
  };
  const onAdded = (e: string): boolean => addedRefs.has(e.split(".")[0]);
  const original = (i: number): Ends | undefined => before.connections[i] as Ends | undefined;

  // The pair of points IGOR put the new parts between: the connection it took out or moved.
  const cut = ops.flatMap((o) => (o.op === "remove-connection" || o.op === "move-end" ? [original(o.connection)] : []))[0];
  const made = ops.flatMap((o) => (o.op === "add-connection" ? [{ from: o.from, to: o.to }] : []));
  const outside = [...new Set(made.flatMap((c) => [c.from, c.to]).filter((e) => !onAdded(e)))];

  const clauses: string[] = [];
  if (added.length > 0) {
    const groups = new Map<string, string[]>();
    for (const p of added) {
      const k = nameOfKind(fixed, library, p.ref);
      groups.set(k, [...(groups.get(k) ?? []), p.value === undefined ? "" : readableValue(p.value)]);
    }
    const phrases = [...groups].map(([kind, values]) => {
      const shown = values.filter((v) => v !== "");
      const unique = [...new Set(shown)];
      const n = values.length;
      const head = n === 1 ? `${article(kind)} ${kind}` : `${NUMBER_WORDS[n] ?? String(n)} ${kind}s`;
      if (unique.length === 0) return head;
      if (unique.length === 1) return n > 1 ? `${head} (${unique[0]} each)` : `${head} (${unique[0]})`;
      return `${head} (${unique.join(" and ")})`;
    });
    let where = "";
    if (cut !== undefined) where = ` between ${end(cut.from)} and ${end(cut.to)}`;
    else if (outside.length > 0) where = `, connected to ${joinWords(outside.slice(0, 4).map(end))}`;
    clauses.push(`added ${phrases.join(" and ")}${where}`);
  } else {
    for (const o of ops) {
      if (o.op === "add-connection") clauses.push(`connected ${end(o.from)} to ${end(o.to)}`);
      else if (o.op === "move-end") {
        const c = original(o.connection);
        clauses.push(c === undefined ? "moved a wire" : `moved the wire from ${end(o.end === "from" ? c.from : c.to)} to ${end(o.to)}`);
      } else if (o.op === "remove-connection") {
        const c = original(o.connection);
        clauses.push(c === undefined ? "removed a wire" : `removed the wire between ${end(c.from)} and ${end(c.to)}`);
      }
    }
  }
  for (const o of ops) {
    if (o.op === "set-value") clauses.push(`changed ${words.part(o.ref)} to ${readableValue(o.value)}`);
    else if (o.op === "set-variant") clauses.push(`set which version ${words.part(o.ref)} is`);
    else if (o.op === "set-param") clauses.push(`changed a setting on ${words.part(o.ref)}`);
  }
  if (clauses.length === 0) return "IGOR changed the plan.";
  const text = [...new Set(clauses)].slice(0, 3).join(", and ");
  return `IGOR ${text}.`;
}
