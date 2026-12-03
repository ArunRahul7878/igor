# Connect: use IGOR's checks from Kiro or any MCP client

IGOR runs an MCP server so an AI agent can check a wiring plan with the same rules the website uses. The rules decide; the agent only reads and talks. No tool marks anything verified, and every result lists the facts nobody has verified yet in `unverified`. The server needs no login, no key and no account.

## Kiro

Kiro reads `.kiro/settings/mcp.json`. This repository already has the entry. In another project, add it under `mcpServers`.

Use the hosted server (no install):

```json
{
  "mcpServers": {
    "igor": { "url": "https://igor-arun-rahuls-projects.vercel.app/api/mcp" }
  }
}
```

Or run it locally from a clone of this repository (after `npm install`):

```json
{
  "mcpServers": {
    "igor": {
      "command": "npx",
      "args": ["tsx", "scripts/mcp-stdio.ts"],
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

The Power `power/breadboard-verified/` bundles the same two servers (`igor`, `igor-stdio`), a skill that tells the agent how to work in stages, and a pin-sync hook to copy into `.kiro/hooks/`. The Power and hook file formats follow Kiro's documentation, and still need checking inside Kiro.

## Another MCP client

The HTTP endpoint speaks Streamable HTTP and is stateless: send each JSON-RPC message as a `POST` to `https://igor-arun-rahuls-projects.vercel.app/api/mcp` with `Content-Type: application/json` and `Accept: application/json, text/event-stream`. Replies come as `text/event-stream`. Limits: bodies over 65 536 bytes get 413, and a client address gets 20 requests, then one more every 3 seconds (429 with `Retry-After`).

With a client that takes a command, use `npx tsx scripts/mcp-stdio.ts` from the repository root (stdio, no rate limit). In Claude Code: `claude mcp add --transport http igor https://igor-arun-rahuls-projects.vercel.app/api/mcp`.

## Tools

| Tool | What it does |
| --- | --- |
| `check_plan` | Checks a plan with the same rules as the web app and returns each problem, its fix id and the worst-case margins; a refusal gives the reason and no workaround. |
| `apply_fixes` | Applies the fixes the rules offer (all, or only the `fix_ids` you give) and returns the revised plan and what still blocks it. |
| `find_part` | Finds part cards by name, alias, marking or id, with each match's trust level. |
| `get_part` | Returns one part card exactly as stored. |
| `get_board` | Returns a board profile (default board if no id): pin labels, classes and limits. |
| `validate_part_card` | Checks a draft card against the schema and the integrity checks; returns issues only and never treats a draft as verified. |
| `create_build` | Makes the guided build (stages, wires, meter checks, gates) for a plan with no blocker. |
| `pin_sync_check` | Compares the pin constants in firmware source or a run config with the GPIO pins the plan assigns; every difference is a blocker. |
| `get_sheets` | Returns the checked wiring sheets for a plan or an example id (`example_id`), as text and JSON: the verdict and what IGOR fixed, the part versions it chose and why, each step's numbered wires with their before-you-power and check-it-works lines, the plan text for a coding AI, the one-file Arduino sketch or the reason there is none, and the sheets URL. A refused plan returns the reason and a plan with a blocker returns the problems; neither returns sheets. |

Every tool has a published input and output JSON Schema (`data/schemas/mcp/`), and `tools/list` carries them.

## Pin constants

`pin_sync_check` finds a constant by its name. Name a pin `<REF>_<PIN>_PIN`, where `<REF>` is the part's reference in the plan and `<PIN>` is the part's pin name, for example `U1_TRIG_PIN = 18` for the Trig pin of part `U1` wired to GPIO 18. When a signal goes through a resistor, use the resistor's reference and pin (`R1_2_PIN`). Case and a `PIN_` prefix are ignored. A signal with no constant, or a constant with a different number, is a blocker.
