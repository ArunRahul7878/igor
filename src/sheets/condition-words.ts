/**
 * How a rule's joined condition reads: "all" with "and", "any" with "or", and a group
 * inside another group in brackets, so "a and (b or c)" can be read one way only. Each
 * single condition is said by the caller's own `leaf` words (the sheets, the bench). Pure.
 */
type Cond = { all?: unknown; any?: unknown };
const isGroup = (c: unknown): boolean => typeof c === "object" && c !== null && (Array.isArray((c as Cond).all) || Array.isArray((c as Cond).any));

export function joinedConditionWords(cond: unknown, leaf: (c: unknown) => string): string {
  if (!isGroup(cond)) return leaf(cond);
  const c = cond as { all?: unknown[]; any?: unknown[] };
  const [kids, join] = Array.isArray(c.all) ? [c.all, " and "] : [c.any!, " or "];
  return kids
    .map((k) => {
      const words = joinedConditionWords(k, leaf);
      return isGroup(k) && words !== "" ? `(${words})` : words;
    })
    .join(join);
}
