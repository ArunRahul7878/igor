"use client";
/**
 * Move 2: "What should it do?" Sentences built by tapping: a reading, a condition with a slider and
 * a stepper in the card's units, and an action. Everything offered comes from `behaviourOptions`,
 * which reads the cards; a part whose card says nothing offers nothing.
 */
import { OPS, actionWords, conditionWords, defaultValue, pickOf, undoOf } from "../../src/compose";
import type { ActionOption, ActionPick, BehaviourOptions, Choices, Cmp, ReadingOption, RuleChoice } from "../../src/compose";
import { MAX_RULES, addRule, newRule, removeRule, setShow, updateRule } from "./state";

const field = "min-h-12 w-full rounded-lg border border-[#3a443f] bg-[#0b0d0e] px-3 text-[16px] text-[#ebe7db]";
const stepBtn = "flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-[#3a443f] text-xl font-bold text-[#ebe7db]";
const label = "text-[13px] font-bold tracking-wide text-[#9ba39c] uppercase";

const readingKey = (r: { ref: string; reading: string }): string => `${r.ref}.${r.reading}`;
const actionKey = (a: { ref: string; action: string }): string => `${a.ref}.${a.action}`;

function clamp(v: number, min?: number, max?: number): number {
  let x = v;
  if (min !== undefined) x = Math.max(min, x);
  if (max !== undefined) x = Math.min(max, x);
  return Math.round(x * 100) / 100;
}

/** A number with a minus, a plus and, when the card gives a range, a slider. */
function Stepper({ id, value, min, max, step, unit, onChange, name }: { id: string; value: number; min?: number; max?: number; step: number; unit: string; onChange: (v: number) => void; name: string }) {
  const ranged = min !== undefined && max !== undefined;
  return (
    <div>
      <div className="flex items-center gap-2">
        <button type="button" aria-label={`Less ${name}`} className={stepBtn} onClick={() => onChange(clamp(value - step, min, max))}>−</button>
        <div className="flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#3a443f] bg-[#0b0d0e]">
          <input
            id={id}
            type="number"
            inputMode="decimal"
            aria-label={name}
            value={Number.isFinite(value) ? value : 0}
            step={step}
            min={min}
            max={max}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) onChange(clamp(v, min, max));
            }}
            className="w-20 bg-transparent text-center text-[18px] font-bold text-[#f2b33d] tabular-nums"
          />
          {unit !== "" && <span className="text-[15px] text-[#9ba39c]">{unit}</span>}
        </div>
        <button type="button" aria-label={`More ${name}`} className={stepBtn} onClick={() => onChange(clamp(value + step, min, max))}>+</button>
      </div>
      {ranged && (
        <input type="range" aria-label={`${name} slider`} min={min} max={max} step={step} value={clamp(value, min, max)} onChange={(e) => onChange(Number(e.target.value))} className="mt-2 h-8 w-full accent-[#f2b33d]" />
      )}
    </div>
  );
}

function ActionRow({ opts, pick, onChange, id }: { opts: BehaviourOptions; pick: ActionPick; onChange: (p: ActionPick) => void; id: string }) {
  const a = opts.actions.find((x) => x.ref === pick.target && x.action === pick.action);
  return (
    <div className="grid gap-2">
      <select
        id={id}
        aria-label="What it does"
        className={field}
        value={`${pick.target}.${pick.action}`}
        onChange={(e) => {
          const next = opts.actions.find((x) => actionKey(x) === e.target.value);
          if (next !== undefined) onChange(pickOf(next));
        }}
      >
        {opts.actions.map((x) => (
          <option key={actionKey(x)} value={actionKey(x)}>
            {x.partName}: {x.label}
          </option>
        ))}
      </select>
      {a?.params.map((p) => (
        <div key={p.key}>
          <span className={label}>{p.label}</span>
          <Stepper
            id={`${id}-${p.key}`}
            name={`${a.partName} ${p.label}`}
            value={pick.params?.[p.key] ?? p.default}
            min={p.min}
            max={p.max}
            step={p.step}
            unit=""
            onChange={(v) => onChange({ ...pick, params: { ...(pick.params ?? {}), [p.key]: v } })}
          />
          {p.hint !== "number" && <span className="mt-0.5 block text-[13px] text-[#9ba39c]">{p.hint.replace(/^number,? ?/, "")}</span>}
        </div>
      ))}
    </div>
  );
}

function RuleCard({ rule, index, opts, onChange, onRemove }: { rule: RuleChoice; index: number; opts: BehaviourOptions; onChange: (patch: Partial<RuleChoice>) => void; onRemove: () => void }) {
  const r = opts.readings.find((x) => x.ref === rule.ref && x.reading === rule.reading);
  const first = rule.then[0];
  const firstAction = first === undefined ? undefined : opts.actions.find((x) => x.ref === first.target && x.action === first.action);
  const undo = firstAction === undefined ? null : undoOf(firstAction, opts.actions);
  const other = rule.otherwise?.[0];
  const id = `rule-${rule.id}`;
  return (
    <li className="rounded-xl border border-[#2a322e] bg-[#1b211e] p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[15px] leading-snug font-semibold text-[#f6d48a]" data-testid={`sentence-${rule.id}`}>
          {r === undefined ? "This rule needs a part that is no longer here." : `When ${conditionWords(r, rule.op, rule.value, rule.for_ms)}, ${rule.then.map((p) => {
            const a = opts.actions.find((x) => x.ref === p.target && x.action === p.action);
            return a === undefined ? "" : actionWords(a, p);
          }).join(" and ")}${rule.otherwise === undefined || rule.otherwise === null || rule.otherwise.length === 0 ? "" : `, otherwise ${rule.otherwise.map((p) => {
            const a = opts.actions.find((x) => x.ref === p.target && x.action === p.action);
            return a === undefined ? "" : actionWords(a, p);
          }).join(" and ")}`}.`}
        </p>
        <button type="button" onClick={onRemove} aria-label={`Remove rule ${String(index + 1)}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[#3a443f] text-lg text-[#c9c5b9]">×</button>
      </div>

      <details className="group mt-1">
      <summary className="flex min-h-11 cursor-pointer items-center text-[15px] font-semibold text-[#c9c5b9] underline underline-offset-4">Change this rule</summary>
      <div className="mt-2 grid gap-3">
        <div className="grid gap-2">
          <label htmlFor={`${id}-reading`} className={label}>When</label>
          <select
            id={`${id}-reading`}
            className={field}
            value={readingKey(rule)}
            onChange={(e) => {
              const next = opts.readings.find((x) => readingKey(x) === e.target.value);
              if (next !== undefined) onChange({ ref: next.ref, reading: next.reading, op: next.kind === "bool" ? "eq" : "lt", value: defaultValue(next) });
            }}
          >
            {opts.readings.map((x) => (
              <option key={readingKey(x)} value={readingKey(x)}>
                {x.partName}: {x.label}
                {x.needsCalibration ? " (needs calibrating)" : ""}
              </option>
            ))}
          </select>
          {r !== undefined && <Condition rule={rule} r={r} id={id} onChange={onChange} />}
        </div>

        <div className="grid gap-2">
          <label htmlFor={`${id}-then`} className={label}>Then</label>
          {first !== undefined && (
            <ActionRow
              id={`${id}-then`}
              opts={opts}
              pick={first}
              onChange={(p) => {
                const next = opts.actions.find((x) => x.ref === p.target && x.action === p.action);
                const autoBefore = undo === null ? other === undefined : other !== undefined && other.target === undo.ref && other.action === undo.action;
                const nextUndo = next === undefined ? null : undoOf(next, opts.actions);
                const changedAction = first.target !== p.target || first.action !== p.action;
                onChange({
                  then: [p, ...rule.then.slice(1)],
                  ...(changedAction && autoBefore ? { otherwise: nextUndo === null ? null : [pickOf(nextUndo)] } : {}),
                });
              }}
            />
          )}
        </div>

        <div className="grid gap-2">
          <span className={label}>Otherwise</span>
          {other === undefined ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[15px] text-[#9ba39c]">Nothing changes.</span>
              <button type="button" className="min-h-11 rounded-lg border border-[#3a443f] px-3 text-[15px] font-semibold text-[#c9c5b9]" onClick={() => {
                const a = undo ?? opts.actions.find((x) => x.index === 1) ?? opts.actions[0];
                if (a !== undefined) onChange({ otherwise: [pickOf(a)] });
              }}>
                Add what happens otherwise
              </button>
            </div>
          ) : (
            <>
              <ActionRow id={`${id}-otherwise`} opts={opts} pick={other} onChange={(p) => onChange({ otherwise: [p] })} />
              <button type="button" className="min-h-10 self-start rounded-lg border border-[#3a443f] px-3 text-[14px] font-semibold text-[#c9c5b9]" onClick={() => onChange({ otherwise: null })}>
                Nothing otherwise
              </button>
            </>
          )}
        </div>
      </div>
      </details>
    </li>
  );
}

function Condition({ rule, r, id, onChange }: { rule: RuleChoice; r: ReadingOption; id: string; onChange: (patch: Partial<RuleChoice>) => void }) {
  if (r.kind === "bool") {
    const yes = rule.value >= 0.5;
    return (
      <div role="group" aria-label="Is it" className="grid grid-cols-2 gap-2">
        {[true, false].map((v) => (
          <button key={String(v)} type="button" aria-pressed={yes === v} onClick={() => onChange({ op: "eq", value: v ? 1 : 0 })} className={`min-h-12 rounded-lg border-2 px-3 text-[16px] font-semibold ${yes === v ? "border-[#f2b33d] bg-[#221f14] text-[#f6d48a]" : "border-[#3a443f] text-[#c9c5b9]"}`}>
            {v ? `${r.label}` : `not ${r.label}`}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="grid gap-2">
      <div role="group" aria-label="Compared with" className="grid grid-cols-4 gap-1.5">
        {OPS.map((o) => (
          <button key={o.op} type="button" aria-pressed={rule.op === o.op} onClick={() => onChange({ op: o.op as Cmp })} className={`min-h-12 rounded-lg border-2 px-1 text-[14px] leading-tight font-semibold ${rule.op === o.op ? "border-[#f2b33d] bg-[#221f14] text-[#f6d48a]" : "border-[#3a443f] text-[#c9c5b9]"}`}>
            {o.words}
          </button>
        ))}
      </div>
      <Stepper id={`${id}-value`} name={`${r.label} value`} value={rule.value} min={r.min} max={r.max} step={r.step} unit={r.unitText} onChange={(v) => onChange({ value: v })} />
    </div>
  );
}

export function Sentences({ choices, opts, onChange }: { choices: Choices; opts: BehaviourOptions; onChange: (c: Choices) => void }) {
  const canSay = opts.readings.length > 0 && opts.actions.length > 0;
  const fresh = newRule(opts, "new");
  const have = new Set(choices.rules.map((r) => JSON.stringify({ ...r, id: "" })));
  const ideas = opts.ideas.filter((i) => i.show === undefined || choices.shows.every((s) => s.target !== i.show?.target)).filter((i) => i.rule === undefined || !have.has(JSON.stringify({ ...i.rule, id: "" })));
  return (
    <div className="grid gap-3">
      {choices.parts.length === 0 && <p className="text-[15px] text-[#9ba39c]">Add your parts first, then say what they should do.</p>}
      {choices.parts.length > 0 && !canSay && opts.displays.length === 0 && (
        <p className="text-[15px] leading-snug text-[#c9c5b9]">
          {opts.readings.length === 0
            ? "Nothing you added can sense anything yet. Add a button, a knob or a sensor."
            : "Nothing you added can act yet. Add an LED, a buzzer or a servo."}
        </p>
      )}
      {choices.rules.length > 0 && (
        <ol className="grid gap-3" aria-label="Your rules">
          {choices.rules.map((rule, i) => (
            <RuleCard key={rule.id} rule={rule} index={i} opts={opts} onChange={(patch) => onChange(updateRule(choices, rule.id, patch))} onRemove={() => onChange(removeRule(choices, rule.id))} />
          ))}
        </ol>
      )}
      {ideas.length > 0 && (
        <div>
          <p className={label}>Another idea</p>
          <ul className="mt-1.5 grid gap-2">
            {ideas.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  onClick={() => {
                    if (i.rule !== undefined && choices.rules.length < MAX_RULES) onChange(addRule(choices, i.rule));
                    if (i.show !== undefined) onChange(setShow(choices, { ...i.show, id: "s1" }, i.show.target));
                  }}
                  className="min-h-12 w-full rounded-lg border-2 border-dashed border-[#f2b33d]/70 px-3 py-2 text-left text-[15px] leading-snug font-semibold text-[#f6d48a]"
                >
                  {i.text}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {canSay && choices.rules.length < MAX_RULES && fresh !== null && (
        <button type="button" onClick={() => onChange(addRule(choices, fresh))} className="min-h-12 rounded-lg border border-[#3a443f] px-4 text-[16px] font-semibold text-[#ebe7db]">
          + Add a rule
        </button>
      )}
      {opts.displays.map((d) => {
        const shown = choices.shows.find((s) => s.target === d.ref);
        const numeric = opts.readings.filter((r) => r.kind === "number");
        return (
          <div key={d.ref} className="rounded-xl border border-[#2a322e] bg-[#1b211e] p-3">
            <p className="text-[15px] font-semibold text-[#ebe7db]">Always show on the {d.partName}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {numeric.length === 0 && <span className="text-[14px] text-[#9ba39c]">Add a sensor to show its reading.</span>}
              {numeric.map((r) => {
                const on = shown?.readings.some((x) => x.ref === r.ref && x.reading === r.reading) === true;
                return (
                  <button
                    key={readingKey(r)}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      const cur = shown?.readings ?? [];
                      const next = on ? cur.filter((x) => !(x.ref === r.ref && x.reading === r.reading)) : [...cur, { ref: r.ref, reading: r.reading }].slice(0, 4);
                      onChange(setShow(choices, next.length === 0 ? null : { id: "s1", target: d.ref, readings: next }, d.ref));
                    }}
                    className={`min-h-11 rounded-full border-2 px-3.5 text-[15px] font-semibold ${on ? "border-[#f2b33d] bg-[#221f14] text-[#f6d48a]" : "border-[#3a443f] text-[#c9c5b9]"}`}
                  >
                    {r.partName} {r.label}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      {opts.silent.map((s) => (
        <p key={s.ref} className="text-[14px] leading-snug text-[#9ba39c]">{s.why}</p>
      ))}
    </div>
  );
}

export type { ActionOption };
