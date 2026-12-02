/**
 * Calls check_plan, then get_sheets, for a night light with an LDR and an LED, through the same tool
 * handlers the IGOR MCP server registers (`TOOLS` from src/connect/registry, `loadDeps` from the route).
 * This is NOT an MCP client call: it skips the transport. Spec mcp-sheets, task 6. Run with
 * `npx tsx scripts/prove-get-sheets.ts <output file>`; it writes the calls and results as markdown.
 */
import { writeFileSync } from "node:fs";
import { TOOLS } from "../src/connect/registry";
import { loadDeps } from "../app/api/mcp/load-library";

const plan = {
  igor_plan: "1.0",
  title: "Night light",
  description: "A red LED that comes on when the room gets dark.",
  board: "esp32-devkit-v1-30pin",
  power: { source: "usb" },
  wifi: false,
  parts: [
    { ref: "U1", part: "ldr-ky018", variant: "ky-018", name: "Light sensor" },
    { ref: "LED1", part: "led-5mm", variant: "red", name: "Night light LED" },
    { ref: "R1", part: "resistor", value: "220R", name: "LED resistor" },
  ],
  connections: [
    { from: "U1.VCC", to: "board.3V3" },
    { from: "U1.GND", to: "board.GND" },
    { from: "U1.S", to: "board.D34" },
    { from: "board.D26", to: "R1.1" },
    { from: "R1.2", to: "LED1.A" },
    { from: "LED1.K", to: "board.GND" },
  ],
  behavior: {
    summary: "When the light sensor reads over 2200 mV for two seconds, turn the LED on. Otherwise turn it off.",
    sample_ms: 500,
    rules: [
      {
        when: { reading: "U1.light_mv", op: "gt", value: 2200, for_ms: 2000 },
        then: [{ target: "LED1", action: "on" }],
        otherwise: [{ target: "LED1", action: "off" }],
      },
    ],
  },
  source: { kind: "human" },
};

async function main(): Promise<void> {
  const deps = await loadDeps();
  const out: string[] = [];
  for (const name of ["check_plan", "get_sheets"]) {
    const tool = TOOLS.find((t) => t.name === name);
    if (tool === undefined) throw new Error(`tool ${name} is not registered`);
    const args = { plan };
    const result = tool.handler(args, deps.lib, deps.profile, deps.ctx);
    out.push(`#### Call: \`${name}\``, "", "Arguments:", "", "```json", JSON.stringify(args), "```", "", "Result:", "", "```json", JSON.stringify(result, null, 2), "```", "");
  }
  writeFileSync(process.argv[2] ?? "prove-get-sheets.md", out.join("\n"));
}

main().catch((e: unknown) => {
  process.stderr.write(`prove-get-sheets: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
