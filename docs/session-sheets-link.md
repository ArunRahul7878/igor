# Session log: sheets link (spec mcp-sheets, groups 7 to 14)

Date: 2026-12-03.

## 1. Groups built and who built them

- Group 7 `87a5f60`, group 8 `e1e08e6`, group 9 `2c9459c` and group 13 `18fdd16` were built by Kiro.
- Group 10 `28358be`, group 11 `e3d9560` and `50fe0cf`, and group 12 `e3e7d3d` were built by the director's Claude agent from this spec's `tasks.md`. Kiro did not build them.
- From group 7 on, the local gate on this PC was cut, at Arun's instruction, to typecheck plus the touched test files. The director ran the full gate in the cloud on each push.
- Foreground terminal output was garbled on this PC, so several typecheck runs gave no exit code. Later runs used background processes.

## 2. Fixes the cloud gate found

I read each diff.

- `54add2f` (task 7). The codec used `Buffer.from(text, "base64url")`. In the browser, Next.js supplies a `buffer` polyfill that has no base64url encoding, and it throws "Unknown encoding". `decodePlanLink` caught that as "not valid UTF-8", so every valid `#plan=` link showed the broken-link sentence in a production build. The fix is a hand-written base64url with TextEncoder and TextDecoder, with no new dependency. Per the commit, its output is byte-identical to Buffer's (5,000 objects; decode verdicts match on 20,000 strings). L1 and L3 pass unchanged, and a new unit test hides Buffer.
- `82a772f` (task 9). Two lint errors in the hash effect. It called `submit()` before `submit` was declared, and it set state directly in the effect body (`react-hooks/set-state-in-effect`). The handling moved into `openPlanLink`, declared after `submit`. The effect only reads the hash and calls it, with one commented disable line. Behaviour is unchanged.
- `37be419` (task 9). `history.replaceState(null, ...)` ran right after `submit()` had started `router.push("/sheets/plan")`. That wiped the app router's history state and dropped the navigation. A valid link stalled on /check ("Drawing your wiring sheets" in production, the empty form in dev), while pasting the same plan worked. The fix removes the hash first, keeping `history.state`, then submits.
- Kiro's own tests (unit, and L2 at 500 runs) did not catch these. They run in Node or jsdom, not in a real browser bundle or the app router.

## 3. Property tests

- L1, L2, L3 and L4 were written by Kiro. Kiro also updated S4 and S5.
- None found a counterexample.
- L2 at 500 runs took about 17.7 minutes locally (two PasteFlow mounts per run), with a 30-minute timeout.
- L5 (group 10) was written by the director's agent. Kiro did not run L5 in this session.

## 4. Proof 1 (task 14.1), through MCP

The `igor` stdio server, with the tools called from Kiro's chat.

- `find_part "active buzzer"` returned `active-buzzer` (name, imported). `find_part "SW-520D"` returned `tilt-switch-sw520d` (alias, imported). `get_part` returned both cards.
- Plan "Tilt alarm": SW1 `tilt-switch-sw520d` (VCC to 3V3, GND to GND, DO to D27) and BZ1 `active-buzzer` variant `bare-5v` (POS to D26, NEG to GND). Rule: beep 150/150 while `SW1.tilted == 1`, else off.
- The first `check_plan` used board `esp32-devkit-v1` and got the blocker BOARD_UNKNOWN ("Choose one of: esp32-devkit-v1-30pin"). The board was corrected to `esp32-devkit-v1-30pin`.
- `check_plan` then returned `buildable: false` with two problems:
  - LOAD_NEEDS_DRIVER, a blocker on BZ1, with `fix: null`.
  - SUPPLY_MARGINAL, a warning on SW1: the 3V3 rail can drop to 3.2 V against the card's 3.3 V minimum.
  - The constraint on SW1.DO to D27 had worst 3.4 V against a limit of 3.6 V, margin 0.2.
- `apply_fixes` returned `applied: []`, the same two problems, and `buildable: false`.
- `get_sheets` on the same plan returned `kind: ok` and the verdict "IGOR found nothing dangerous". It switched BZ1 to variant `module-low-trigger` ("a bare 5 V active buzzer needs more current than a board pin can give") and gave 2 steps, 8 wires and sketch `tilt-alarm.ino`. It also returned `sheets.url`, `local_url` and `local_note`.

Differences, recorded as seen. Nothing was changed.

- The active-buzzer card's interface note says "The load rule adds a transistor driver and a diode for the bare variant", but `check_plan` offers no fix (`fix: null`).
- `check_plan` and `apply_fixes` say "not buildable", while `get_sheets` builds the same plan by choosing another variant. A caller who only uses `check_plan` would think the plan is stuck.

The proof 1 link:

https://igor-arun-rahuls-projects.vercel.app/check#plan=eyJpZ29yX3BsYW4iOiIxLjAiLCJwYXJ0cyI6W3sibmFtZSI6IlRpbHQgc3dpdGNoIiwicmVmIjoiU1cxIiwicGFydCI6InRpbHQtc3dpdGNoLXN3NTIwZCJ9LHsidmFyaWFudCI6Im1vZHVsZS1sb3ctdHJpZ2dlciIsIm5hbWUiOiJCdXp6ZXIiLCJyZWYiOiJCWjEiLCJwYXJ0IjoiYWN0aXZlLWJ1enplciJ9XSwiZGVzY3JpcHRpb24iOiJUaGUgYnV6emVyIGJlZXBzIHdoaWxlIHRoZSBib2FyZCBpcyB0aXBwZWQgb3Zlci4iLCJwb3dlciI6eyJzb3VyY2UiOiJ1c2IifSwic291cmNlIjp7ImFpIjoiS2lybyIsImtpbmQiOiJhaS1jaGF0In0sInRpdGxlIjoiVGlsdCBhbGFybSIsImJlaGF2aW9yIjp7InN1bW1hcnkiOiJCZWVwIHdoaWxlIHRpbHRlZC4iLCJzYW1wbGVfbXMiOjEwMCwicnVsZXMiOlt7Im90aGVyd2lzZSI6W3siYWN0aW9uIjoib2ZmIiwidGFyZ2V0IjoiQloxIn1dLCJ3aGVuIjp7InJlYWRpbmciOiJTVzEudGlsdGVkIiwib3AiOiJlcSIsInZhbHVlIjoxfSwidGhlbiI6W3sicGFyYW1zIjp7ImNvdW50IjowLCJvbl9tcyI6MTUwLCJvZmZfbXMiOjE1MH0sImFjdGlvbiI6ImJlZXAiLCJ0YXJnZXQiOiJCWjEifV19XX0sImJvYXJkIjoiZXNwMzItZGV2a2l0LXYxLTMwcGluIiwiY29ubmVjdGlvbnMiOlt7ImZyb20iOiJTVzEuVkNDIiwidG8iOiJib2FyZC4zVjMifSx7ImZyb20iOiJTVzEuR05EIiwidG8iOiJib2FyZC5HTkQifSx7ImZyb20iOiJTVzEuRE8iLCJ0byI6ImJvYXJkLkQyNyJ9LHsiZnJvbSI6IkJaMS5JTyIsInRvIjoiYm9hcmQuRDI2In0seyJmcm9tIjoiQloxLkdORCIsInRvIjoiYm9hcmQuR05EIn0seyJmcm9tIjoiQloxLlZDQyIsInRvIjoiYm9hcmQuM1YzIn1dfQ

`local_url` is the same path on http://localhost:3000. Nobody opened either link in a browser during this session.

## 5. Proof 2 (task 14.2), through MCP

- The first candidate was a KY-025 reed switch module (the library has no reed switch card). The agent stopped because no source gives a typical current. Keyestudio gives only "≥20 mA", and other pages give output drive. No number was invented.
- `find_part` found no TCRT5000, RCWL-0516 or AM312 card. The AM312 had only bound figures. The card `data/parts/tcrt5000-ir-sensor.json` was drafted for a TCRT5000 IR reflective module:
  - Pins VCC, GND and DO, with AO as `nc`, `required: false`.
  - `typ` 20 mA from the [ShillehTek TCRT5000 manual](https://shillehtek.com/blogs/shillehtek-product-manuals/tcrt5000-ir-reflective-line-follower-sensor-for-arduino-robot-manual). It is an approximate vendor figure, and the card says so.
  - Imported trust, hand checks not done.
- `validate:data`: 41 files, 0 errors.

### First attempt failed, and why

- After the card was saved, two `find_part` calls returned no match, `data_hash` was unchanged, and there was no Load_Notice.
- `Get-CimInstance Win32_Process` showed the running mcp-stdio process had started at 16:41:44. `app/api/mcp/library-watch.ts` (the reload, group 10) arrived with the pull at 17:42:24. So Arun's first reconnect did not start a new process, and the server had no reload code.
- The card was moved out, and Arun restarted the igor server. The new process started at 18:03:03.

### Second attempt

Same running process, no restart in between.

- Baseline `find_part "TCRT5000"`: no match, data_hash `1af289562af5b47cdb7d29ec9d3556e4d8f71ed54f2f2d17dbd458347cfb4f38`.
- The card was written back with the file-write tool. `find_part "TCRT5000"` then returned `tcrt5000-ir-sensor` (alias, imported) with data_hash `112f79a2e4a2bd30e672877fabed8955b841c8c90d20694070993c0459de6aca` and no Load_Notice.
- `get_sheets` for plan "Line alarm" returned `kind: ok`, "safe as written · 2 notes", 2 steps, 8 wires and sketch `line-alarm.ino`. In that plan:
  - U1 `tcrt5000-ir-sensor`: VCC to 3V3, GND, DO to D27.
  - BZ1 `active-buzzer` `module-low-trigger`: VCC to 3V3, GND, IO to D26.
  - Rule: beep while `U1.detected == 1`.

The second link:

https://igor-arun-rahuls-projects.vercel.app/check#plan=eyJpZ29yX3BsYW4iOiIxLjAiLCJ0aXRsZSI6IkxpbmUgYWxhcm0iLCJkZXNjcmlwdGlvbiI6IlRoZSBidXp6ZXIgYmVlcHMgd2hpbGUgdGhlIElSIHNlbnNvciBzZWVzIGEgbGluZSBvciBvYmplY3QuIiwiYm9hcmQiOiJlc3AzMi1kZXZraXQtdjEtMzBwaW4iLCJwb3dlciI6eyJzb3VyY2UiOiJ1c2IifSwic291cmNlIjp7ImtpbmQiOiJhaS1jaGF0IiwiYWkiOiJLaXJvIn0sInBhcnRzIjpbeyJyZWYiOiJVMSIsInBhcnQiOiJ0Y3J0NTAwMC1pci1zZW5zb3IiLCJuYW1lIjoiSVIgc2Vuc29yIn0seyJyZWYiOiJCWjEiLCJwYXJ0IjoiYWN0aXZlLWJ1enplciIsInZhcmlhbnQiOiJtb2R1bGUtbG93LXRyaWdnZXIiLCJuYW1lIjoiQnV6emVyIn1dLCJjb25uZWN0aW9ucyI6W3siZnJvbSI6IlUxLlZDQyIsInRvIjoiYm9hcmQuM1YzIn0seyJmcm9tIjoiVTEuR05EIiwidG8iOiJib2FyZC5HTkQifSx7ImZyb20iOiJVMS5ETyIsInRvIjoiYm9hcmQuRDI3In0seyJmcm9tIjoiQloxLlZDQyIsInRvIjoiYm9hcmQuM1YzIn0seyJmcm9tIjoiQloxLkdORCIsInRvIjoiYm9hcmQuR05EIn0seyJmcm9tIjoiQloxLklPIiwidG8iOiJib2FyZC5EMjYifV0sImJlaGF2aW9yIjp7InN1bW1hcnkiOiJCZWVwIHdoaWxlIGRldGVjdGVkLiIsInNhbXBsZV9tcyI6MTAwLCJydWxlcyI6W3sid2hlbiI6eyJyZWFkaW5nIjoiVTEuZGV0ZWN0ZWQiLCJvcCI6ImVxIiwidmFsdWUiOjF9LCJ0aGVuIjpbeyJ0YXJnZXQiOiJCWjEiLCJhY3Rpb24iOiJiZWVwIiwicGFyYW1zIjp7ImNvdW50IjowLCJvbl9tcyI6MTUwLCJvZmZfbXMiOjE1MH19XSwib3RoZXJ3aXNlIjpbeyJ0YXJnZXQiOiJCWjEiLCJhY3Rpb24iOiJvZmYifV19XX19

The matching `local_url` is the same path on http://localhost:3000: `http://localhost:3000/check#plan=` followed by the same encoded text as above. That is the link that would open this local-only part.

### Removal

- The card was then deleted. `find_part "TCRT5000"` returned no match again, with data_hash back to `1af28956…`. So the removal was picked up with no restart too.
- `git status` was back to the baseline, and no generated files had changed. The card was not committed.

### Save hook

The Part_Card_Hook run was not observed, by the agent that saved the card or by Arun. No generated files changed, which fits it not having run, but this is not confirmed.

## 6. Hooks panel (task 14.3)

- Arun reports Requirement 25 resolved. The five hooks showed "(disabled)" only until Kiro was restarted once after the folder was first opened. The files were fine and were not rewritten in this session.
- The panel state at the end of this session was not observed. Requirement 25 is reported as resolved by Arun's earlier observation, not by a check in this session.
- What group 12 (`e3e7d3d`) changed in the hook files, from `git show e3e7d3d`:
  - Only `.kiro/hooks/validate-part-card-on-save.json` changed. The other four hook files are unchanged.
  - The command went from a chain of `npm run validate:data && npx vitest run ... && npm run check:sketches` to the single command `npm run check:part-card`.
  - A `"timeout": 300` field was added (seconds; the commit says Kiro's default is 60).
  - The description was reworded to say it runs the whole part-card check.
  - No `"enabled"` field was added. The trigger and matcher are unchanged.
  - `tests/hooks/hook-format.test.ts` was updated to expect the new command and timeout.

## 7. Doc mismatch to fix later

- `docs/connect.md` (group 13) quotes the Load_Notice as the design's "IGOR kept the last working part library because <file> failed to load."
- The code in `app/api/mcp/library-watch.ts` says "IGOR is still using its last working part library, because <file> <why>; fix that file and the next call loads it."
- `docs/connect.md` was not edited in this task.

No part card was marked verified in this session.
