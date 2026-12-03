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

The Power `power/breadboard-verified/` bundles the same two servers (`igor`, `igor-stdio`), a skill that tells the agent how to work in stages, and a pin-sync hook to copy into `.kiro/hooks/`. The Power and hook file formats follow Kiro's documentation. Two of the repository's own hooks were seen firing in Kiro on 4 December; the Power's install and its pin-sync hook still need checking inside Kiro.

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
| `get_sheets` | Returns the checked wiring sheets for a plan or an example id (`example_id`), as text and JSON: the verdict and what IGOR fixed, the part versions it chose and why, each step's numbered wires with their before-you-power and check-it-works lines, the plan text for a coding AI, the one-file Arduino sketch or the reason there is none, and a link to the sheets (see "The `get_sheets` link"). A refused plan returns the reason and a plan with a blocker returns the problems; neither returns sheets or a link. |

Every tool has a published input and output JSON Schema (`data/schemas/mcp/`), and `tools/list` carries them.

## The `get_sheets` link

Every set of sheets that `get_sheets` returns comes with a link in `sheets.url`. The agent can hand that link to the user to click.

- **A plan:** `<site>/check#plan=<text>`. The checked plan is packed into the link, so the page opens with that plan already loaded. Nothing is stored on the server.
- **An example (`example_id`):** `<site>/sheets/<id>`, for instance `/sheets/night-light`.
- **Refused plan, or a plan with a blocker:** no sheets and no link. The result gives the reason or the problems, as before.

### Which site

- **Hosted server:** `<site>` is the address the call came in on. A call to `https://one.example/api/mcp` gets links on `https://one.example`. The hosted result has no `local_url`.
- **Stdio server:** `<site>` is the value of the environment variable `IGOR_SITE_URL` (a trailing `/` is dropped). If it is unset or empty, the default is `https://igor-arun-rahuls-projects.vercel.app`.

### `local_url` (stdio only)

The stdio server also returns `sheets.local_url`. It is the same path on `http://localhost:3000`. With it comes `sheets.local_note`, one sentence:

> A part that exists only in this folder's library opens on a site started from this folder (npm run dev), not on the public site, until its card is merged.

When the public link carries a card (see below), `local_note` instead says so: the public link opens too, after one click on the site.

Use `local_url` for a part you added in this folder and have not merged. Start the site with `npm run dev` first. The hosted server never returns `local_url` or `local_note`.

### A part the public site does not have yet: the link carries its card

Built by a Claude agent on 4 December 2026, at the owner's request and outside any Kiro spec, extending Kiro's plan link from the `mcp-sheets` spec.

When the plan uses a part card that is in this server's library but not in `data/published-parts.json` (the ids the public site's library holds), the link also carries that card:

`<site>/check#plan=<text>&parts=<text>`

The `parts` text is base64url of the raw-deflate-compressed JSON list of cards (`src/connect/parts-link.ts`). `sheets.carried_parts` lists the ids carried (an empty list when none are). A link without `&parts=` is exactly the plan link above, so old links keep working.

On the site, the plan opens as usual. The unknown part's box ("... is not in IGOR's parts library yet ...") gets one more sentence and one button:

> This link brings a card for it. The card was made outside IGOR and is not hand-checked. IGOR will treat it as your own part.
>
> [Use the card from this link]

Nothing is added before that click. The click adds the part to My parts (where it is listed and can be removed) and goes on to the sheets, exactly as if the person had added the part with "Add this part". A carried card never becomes a library part:

- The card is read back into the short part description a person pastes into "Add this part", and that description goes through the same checks and the same card builder. Only what an own part can hold survives: printed name, pins, supply range, output level, current. The card's own trust, absolute maximum, 5 V tolerance, firmware code and footprint are dropped, and the part gets an own part's limits and extra checks. Its sheets can therefore differ from those of `local_url`, which uses the full card. This is a limit of the design, not a fault in one card.
- The sentence is fixed: no text from the link appears in it. The part's name from the card appears only where an own part's name already does once it is added (My parts, the sheets).
- A pin the card marks not connected (`nc`), or marks not required and the plan leaves unwired, stays in its printed place as an unused pin: the sheets say it stays empty, and a plan that wires an own part's unused pin is blocked (`ENDPOINT_UNKNOWN`, as for a pin the part does not have). So cards like the TCRT5000 and flame sensor cards, with their unused AO pin, can be carried and used.
- A card is refused, with one sentence in the box, when a part added by hand would be refused (above 12 V, mains, bare lithium cells, chargers, big motors; any of these words anywhere in the card counts; every such hazard case is refused), when it has a pin kind own parts cannot have (for example `pwm-in`, SPI or UART pins: "Its pin "PWM" is a kind of pin your own parts cannot have."), when the plan wires a pin the card marks not connected, or when its id, name or an alias is already in the site's library. A link can never replace or shadow a library card.
- A card for a part the plan does not use is ignored. A `parts` value that cannot be read (cut short, corrupted, too long) never stops the plan: it opens as before, with one sentence that the part data could not be read. A browser without `DecompressionStream` gets one sentence too.

The whole link (path and hash) is kept under 60,000 characters. When the cards would pass that, the result is the plain plan link, `carried_parts` is empty, and `sheets.parts_note` says which card was left out and why. A TCRT5000 card plus a small plan makes a link of about 7,500 characters.

`data/published-parts.json` is written only by `npm run publish:parts`. A maintainer runs it when a card is merged for the public site. `npm run check:part-card` and `npm run generate:library` do not touch it, so a card added in a folder is carried until it is published. If someone forgets to run it, links carry a card the site already has, and the site ignores it.

On the stdio server, `local_note` then says that the public link carries the card and that the site asks once before using it.

Known issue: opening a second `#plan=` link while already on `/check` needs a reload. The page reads the link once, when it opens.

### A plan too big for a link

A link holds at most 16,000 characters (`LINK_LIMIT` in `src/connect/plan-link.ts`). If the packed plan is longer, the sheets still come back in full: steps, wires, the plan text and the sketch. Only the link is missing, and `sheets` is then `{ "url": null, "reason": "..." }` with a plain reason. The agent should say the link is too long and show the sheets and the plan text instead.

### New cards on stdio, no restart

Before each tool call, the stdio server looks at the file names and modified times under `data/parts/` and `data/plans/examples/`.

- If a file was added, removed or changed, it loads the library again and runs the tool on the new library. A new card is found on the next call.
- If nothing changed, it reads no card and uses the library it already holds.
- If a card fails to parse or validate, the server keeps the last good library, keeps answering with it and stays running. The result carries a Load_Notice, one sentence in `unverified` that names the failed file and why: "IGOR is still using its last working part library, because `<file>` `<why>`; fix that file and the next call loads it." `<why>` is a plain reason such as "is not valid JSON" (`app/api/mcp/library-watch.ts`). It appears on every call until the file is fixed. The call after the fix loads the new library with no notice.

The hosted server does not reload. It uses the library it was built with.

## Pin constants

`pin_sync_check` finds a constant by its name. Name a pin `<REF>_<PIN>_PIN`, where `<REF>` is the part's reference in the plan and `<PIN>` is the part's pin name, for example `U1_TRIG_PIN = 18` for the Trig pin of part `U1` wired to GPIO 18. When a signal goes through a resistor, use the resistor's reference and pin (`R1_2_PIN`). Case and a `PIN_` prefix are ignored. A signal with no constant, or a constant with a different number, is a blocker.
