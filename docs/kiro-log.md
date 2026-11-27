# Kiro log

A dated, honest record of how IGOR was built: what Kiro did, what was drafted elsewhere, what went wrong and how it was caught. The submission write-up is written from this file, so nothing goes in here that did not happen.

## Sat 28 Nov 2026 — before the first Kiro session

**Drafted outside Kiro, with Claude (Anthropic), from the build plan:**

- the seven steering files in `.kiro/steering/`, plus `workflow.md`;
- the JSON Schemas in `data/schemas/`;
- the ESP32 DevKit V1 board profile, eleven part cards and two recipes in `data/` (all unverified, from datasheets);
- three example plans and the IGOR prompt (`docs/igor-prompt.md`);
- a first draft of the spec 2 requirements (`.kiro/specs/rules-and-recipes/requirements.md`), to be analysed and owned by Kiro;
- the firmware serial protocol contract (`docs/contracts/firmware-serial-protocol.md`);
- the director briefs in `docs/briefs/`.

No application, test or firmware code existed at this point.

**How the build runs from here:** see `docs/briefs/README.md`. Kiro writes all code through specs; Claude writes briefs and independent reviews; Arun approves and does the hardware.

**Hand check recorded:** USB-serial chip on the board is a CP2102 (read by Arun from the board photo).

<!-- Kiro: append entries below. One entry per working session:
     date, spec and tasks, Kiro features used (spec phase, hook, MCP server, property test),
     anything surprising, and any property-test counterexample with its shrunk input. -->
