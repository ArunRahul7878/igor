/** Spec connect, task 6.3: the stdio entry and the Kiro MCP settings. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TOOL_NAMES } from "../src/connect";
import { loadDeps } from "../app/api/mcp/load-library";
import { examplePlan } from "../tests/helpers/connect-fixtures";
import { stdioSession, stdioSessionFrom } from "../tests/helpers/mcp-rpc";
import { buildReloadingServer, loadReloadableDeps } from "../app/api/mcp/library-watch";
import { envelope } from "../src/connect/envelope";
import { buildSheetsProvider } from "../app/api/mcp/sheets-adapter";
import type { IGORPlan } from "../src/parts";
import type { RuleContext } from "../src/rules";
import { BROKEN_JSON, newCardText, schemaBadCardText, tempLibrary } from "../tests/helpers/reload-fixtures";

const ROOT = path.resolve(__dirname, "..");

describe("stdio entry", () => {
  it("lists the same tools as the route and answers a plan check", async () => {
    const s = await stdioSession(await loadDeps());
    try {
      const list = await s.call("tools/list");
      expect((list.result as { tools: { name: string }[] }).tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
      const r = await s.call("tools/call", { name: "check_plan", arguments: { plan: examplePlan("ultrasonic-no-divider") } });
      const sc = (r.result as { structuredContent: { result: { buildable: boolean } } }).structuredContent;
      expect(sc.result.buildable).toBe(false);
    } finally {
      await s.close();
    }
  });
});

describe(".kiro/settings/mcp.json", () => {
  const text = readFileSync(path.join(ROOT, ".kiro/settings/mcp.json"), "utf8");
  const servers = (JSON.parse(text) as { mcpServers: Record<string, { command: string; args: string[] }> }).mcpServers;

  it("keeps the context7 and playwright entries as they were", () => {
    expect(servers.context7).toEqual({ command: "npx", args: ["-y", "@upstash/context7-mcp@latest"], disabled: false, autoApprove: [] });
    expect(servers.playwright).toEqual({ command: "npx", args: ["-y", "@playwright/mcp@latest"], disabled: false, autoApprove: [] });
  });

  it("adds one igor server that starts the stdio script", () => {
    expect(Object.keys(servers).filter((k) => k === "igor")).toHaveLength(1);
    expect(servers.igor.command).toBe("npx");
    expect(servers.igor.args).toEqual(["tsx", "scripts/mcp-stdio.ts"]);
  });
});

describe("stdio library reload (spec mcp-sheets task 10.3)", () => {
  const findPart = async (s: Awaited<ReturnType<typeof stdioSessionFrom>>, query: string) => {
    const r = await s.call("tools/call", { name: "find_part", arguments: { query } });
    return (r.result as { structuredContent: { unverified: { id?: string; fact: string }[]; result: unknown } }).structuredContent;
  };
  const ids = (sc: { result: unknown }): string[] => {
    const res = sc.result as { matches?: { id: string }[] } | { id: string }[];
    const list = Array.isArray(res) ? res : (res.matches ?? []);
    return list.map((m) => m.id);
  };

  it("finds a card added between two calls with no restart, and reads no card when nothing changed", async () => {
    const lib = tempLibrary();
    try {
      const live = loadReloadableDeps({ root: lib.root });
      const s = await stdioSessionFrom(() => buildReloadingServer(live));
      try {
        expect(ids(await findPart(s, "zz-reload-one-alias"))).toEqual([]);
        const loadsBefore = live.loads;
        await findPart(s, "zz-reload-one-alias");
        expect(live.loads).toBe(loadsBefore); // 18.3: unchanged folder, no card read
        lib.writePart("reload-one.json", newCardText("reload-one"));
        expect(ids(await findPart(s, "zz-reload-one-alias"))).toEqual(["reload-one"]);
        expect(live.loads).toBe(loadsBefore + 1);
      } finally {
        await s.close();
      }
    } finally {
      lib.dispose();
    }
  });

  it("keeps the last good library on a broken card, names the file in one sentence, and clears it when fixed", async () => {
    const lib = tempLibrary();
    try {
      const live = loadReloadableDeps({ root: lib.root });
      const s = await stdioSessionFrom(() => buildReloadingServer(live));
      try {
        lib.writePart("reload-two.json", newCardText("reload-two"));
        expect(ids(await findPart(s, "zz-reload-two-alias"))).toEqual(["reload-two"]);
        const goodHash = (await live.current()).ctx.dataHash;

        lib.writePart("broken-card.json", BROKEN_JSON);
        const broken = await findPart(s, "zz-reload-two-alias");
        expect(ids(broken)).toEqual(["reload-two"]); // still answers, last good library
        const notes = broken.unverified.filter((u) => u.id === "data/parts/broken-card.json");
        expect(notes).toHaveLength(1);
        expect(notes[0].fact).toMatch(/data\/parts\/broken-card\.json is not valid JSON/);
        expect(notes[0].fact.split(/[.;]\s/).length).toBeLessThanOrEqual(2);
        expect((await live.current()).ctx.dataHash).toBe(goodHash);

        lib.writePart("broken-card.json", schemaBadCardText("broken-card"));
        const stillBad = await findPart(s, "zz-reload-two-alias");
        expect(stillBad.unverified.find((u) => u.id === "data/parts/broken-card.json")?.fact).toMatch(/part card schema/);

        lib.writePart("broken-card.json", newCardText("broken-card"));
        const fixed = await findPart(s, "zz-broken-card-alias");
        expect(ids(fixed)).toEqual(["broken-card"]);
        expect(fixed.unverified.some((u) => u.id === "data/parts/broken-card.json")).toBe(false);

        lib.removePart("broken-card.json");
        expect(ids(await findPart(s, "zz-broken-card-alias"))).toEqual([]);
      } finally {
        await s.close();
      }
    } finally {
      lib.dispose();
    }
  });

  it("starts on the build-time library with a notice when the folder is broken at start, and never throws", async () => {
    const lib = tempLibrary();
    try {
      lib.writePart("broken-card.json", BROKEN_JSON);
      const live = loadReloadableDeps({ root: lib.root });
      const deps = await live.current();
      expect(deps.ctx.loadNotice?.file).toBe("data/parts/broken-card.json");
      expect(deps.lib.partCards.size).toBe((await loadDeps()).lib.partCards.size);
    } finally {
      lib.dispose();
    }
  });

  it("keeps the transport's site base and local link on every reloaded library, and on the start fallback", async () => {
    const lib = tempLibrary();
    try {
      const sheets = (context: RuleContext) => buildSheetsProvider(context, { siteBase: "https://site.test", localSiteBase: "http://localhost:3000" });
      const live = loadReloadableDeps({ root: lib.root, sheets });
      const urls = async () => {
        const out = (await live.current()).ctx.sheets?.sheetsFor(examplePlan("tilt-light") as IGORPlan);
        expect(out?.kind).toBe("ok");
        return out?.kind === "ok" ? out.sheets : null;
      };
      const first = await urls();
      expect(first?.url).toMatch(/^https:\/\/site\.test\/check#plan=/);
      expect(first && "local_url" in first ? first.local_url : undefined).toMatch(/^http:\/\/localhost:3000\/check#plan=/);
      lib.writePart("reload-three.json", newCardText("reload-three"));
      expect((await urls())?.url).toMatch(/^https:\/\/site\.test\//);
      lib.writePart("broken-card.json", BROKEN_JSON);
      const fallback = loadReloadableDeps({ root: lib.root, sheets });
      const deps = await fallback.current();
      expect(deps.ctx.loadNotice?.file).toBe("data/parts/broken-card.json");
      const out = deps.ctx.sheets?.sheetsFor(examplePlan("tilt-light") as IGORPlan);
      expect(out?.kind === "ok" ? out.sheets.url : null).toMatch(/^https:\/\/site\.test\//);
    } finally {
      lib.dispose();
    }
  });

  it("puts the notice in the envelope as an unverified entry the published schema accepts", () => {
    const env = envelope({ igorVersion: "0", dataHash: "x", loadNotice: { file: "data/parts/a.json", sentence: "A sentence." } }, [], { kind: "ok" });
    expect(env.unverified).toEqual([{ id: "data/parts/a.json", fact: "A sentence." }]);
    expect(envelope({ igorVersion: "0", dataHash: "x" }, [], {}).unverified).toEqual([]);
  });
});
