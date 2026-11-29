/**
 * `npm run guide:print -- <plan file>` (spec planner, task 7.2; Requirements
 * 17.6-17.8). Loads the library the way validate-data does, runs `planBuild`
 * on the plan, and prints every stage title, each step's text, each gate's
 * phase, probes, expected reading and fault signature, and the wire list with
 * colours and length classes. A refusal prints every problem's code and
 * message and exits 1.
 *
 * Build tooling only. Not part of the app and not imported from src/.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createSchemaValidator, loadLibrary } from "../src/parts";
import type { NamedDocument, SchemaSources } from "../src/parts";
import { expectWords, holeOnBoard, planBuild } from "../src/planner";
import type { RuleContext } from "../src/rules";

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

function docs(dir: string): NamedDocument[] {
  return readdirSync(dir)
    .filter((n) => n.endsWith(".json"))
    .sort()
    .map((fileName) => ({ fileName, json: readJson(join(dir, fileName)) }));
}

export function loadContext(dataDir: string): RuleContext {
  const schema = (name: string): object => readJson(join(dataDir, "schemas", `${name}.schema.json`)) as object;
  const schemas: SchemaSources = {
    common: schema("common"),
    partCard: schema("part-card"),
    boardProfile: schema("board-profile"),
    recipe: schema("recipe"),
    igorPlan: schema("igor-plan"),
    buildGuide: schema("build-guide"),
  };
  const loaded = loadLibrary({
    schemas,
    boardProfiles: docs(join(dataDir, "boards")),
    partCards: docs(join(dataDir, "parts")),
    recipes: docs(join(dataDir, "recipes")),
  });
  return { library: loaded.library, validator: createSchemaValidator(schemas) };
}

/** Runs the command; returns the exit code. Output goes to `log`. */
export function main(argv: readonly string[], log: (line: string) => void = console.log, dataDir = resolve(__dirname, "..", "data")): number {
  const file = argv[0];
  if (file === undefined) {
    log("Usage: npm run guide:print -- <plan.igor.json>");
    return 1;
  }
  const context = loadContext(dataDir);
  const result = planBuild(readJson(resolve(file)) as Parameters<typeof planBuild>[0], context);
  if (!result.ok) {
    for (const p of result.problems) log(`${p.code}: ${p.message}${p.reason !== "" ? ` (${p.reason})` : ""}`);
    return 1;
  }
  const g = result.guide;
  const gates = new Map(g.gates.map((x) => [x.id, x]));
  log(`# ${g.plan_title}${g.revision === null ? "" : ` (revision ${g.revision})`}`);
  for (const s of g.stages) {
    log("");
    log(`## ${s.title}`);
    for (const step of s.steps) {
      if (step.kind !== "gate") {
        log(`  ${step.id}  ${step.text}`);
        continue;
      }
      const gate = gates.get(step.gate_id);
      if (gate === undefined) continue;
      log(`  ${step.id}  [${gate.phase} ${gate.kind}] ${gate.text ?? gate.title}`);
      const reading = expectWords(gate);
      if (reading !== "") log(`        expect: ${reading}`);
      for (const f of gate.fault_signature) log(`        if not: ${f.rank} ${f.sentence}`);
    }
  }
  log("");
  log("## Wires");
  for (const w of g.wires) log(`  ${w.id}  ${w.colour}, ${w.length_class}: ${holeOnBoard(w.from)} to ${holeOnBoard(w.to)}`);
  for (const n of g.notes) log(`Note: ${n}`);
  return 0;
}

if (process.argv[1] && /guide-print\.[cm]?[tj]s$/.test(process.argv[1])) {
  process.exit(main(process.argv.slice(2)));
}
