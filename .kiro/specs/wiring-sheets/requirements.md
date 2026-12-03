# Requirements Document

## Introduction

The wiring sheets are IGOR's main printed output. They turn one checked IGOR plan into A4 landscape pages: one page with the whole build, one page per step, and a wire list with the plan text for a coding AI. The code was built from `docs/briefs/sheets/BRIEF.md` and has had no spec until now.

This spec describes what the sheets guarantee today, as the code behaves. It adds no feature and changes no printed sentence. Where a requirement quotes a printed sentence, the sentence is copied exactly from `src/sheets/model.ts` or `src/render/sheets/`. Requirements that already have a test say so in `design.md`. The tasks add only the property tests that are missing.

The sheets sit in three places:

- `src/sheets/model.ts` turns a plan into the Sheet_Pack (pure, no React).
- `src/sheets/layout.ts` turns a Sheet_Pack into positions and wire paths (pure, no React).
- `src/render/sheets/` and `app/sheets/` draw the pages, the print layout, the PDF and the toolbar.

## Glossary

- **Sheet_Model**: The function `sheetPack(id, plan, context)` in `src/sheets/model.ts`. It returns a Sheet_Pack or a failure with a code and a message.
- **Sheet_Pack**: The object the Sheet_Model returns: title, verdict line, notes, parts, board pins, rails, columns, wires, steps, colour legend, jumper counts, parts-needed lines, rules, never-rules, AI text, sketch and load-sketch lines.
- **Checked_Plan**: The plan after IGOR's fixes, as returned in `plan` by `planVerdict`. The Sheet_Model reads only this plan.
- **Sheet_Layout**: The function `layoutSheet(pack)` in `src/sheets/layout.ts`. It returns positions and wire paths on a 1123 by 794 px sheet.
- **Sheet_Renderer**: The React and SVG code in `src/render/sheets/` that draws a Sheet_Pack and its Sheet_Layout.
- **Sheets_Page**: The route `/sheets/<id>` in `app/sheets/`, where `<id>` is an example id or `plan`.
- **Wire**: One numbered jumper in the Sheet_Pack, with a step, a net, a colour, two ends and a jumper type.
- **Rail**: A breadboard power strip in the Sheet_Pack, with a polarity and a net (3V3, 5V or GND).
- **Column**: A named five-hole breadboard column for a signal net that has one board pin and two or more part pins.
- **Step**: One module stage of the planner, numbered from 1, with a title, a BEFORE YOU POWER list and a CHECK IT WORKS list.
- **Probe**: The two netlist nodes a "Beep:" or "Silent:" line touches, stored in `beforeChecks`.
- **Supply_Check**: The "Silent:" line between a positive supply and ground that closes a step's BEFORE YOU POWER list.
- **Coding_AI_Text**: The `aiText` field: the plan as plain text for a coding AI.
- **Own_Part**: A part whose card has `trust.origin` equal to `user-import`.

## Requirements

### Requirement 1: Sheets only for a plan IGOR accepts

**User Story:** As a builder, I want sheets only for a plan IGOR has checked and accepted, so that no printed wire comes from a plan that could damage the board.

#### Acceptance Criteria

1. WHEN `planVerdict` reports the tone `refused`, THE Sheet_Model SHALL return a failure with the code `REFUSED` and the verdict headline as the message.
2. WHEN `planVerdict` reports one or more open problems, THE Sheet_Model SHALL return a failure with the code `OPEN_BLOCKERS` and the verdict headline as the message.
3. IF the Checked_Plan cannot be resolved against the library, THEN THE Sheet_Model SHALL return a failure with the code `RESOLVE_FAILED`.
4. IF a signal net with a board pin has more than four part pins, or a signal net without a board pin has more than five part pins, THEN THE Sheet_Model SHALL return a failure with the code `NET_TOO_WIDE`.
5. IF the planner fails for a reason other than `FOOTPRINT_UNKNOWN` only, THEN THE Sheet_Model SHALL return a failure carrying the planner's first code and first sentence.
6. IF the planner fails with `FOOTPRINT_UNKNOWN` only, THEN THE Sheet_Model SHALL build the pack from the rules' check result and the module grouping.
7. WHEN the Sheet_Model returns a failure, THE Sheets_Page SHALL show the failure message in place of the pages and SHALL draw no wire.

### Requirement 2: Wires rebuild the Checked_Plan's connections

**User Story:** As a builder, I want the numbered wires to make exactly the connections the checked plan describes, so that the board I wire matches the plan I was told was safe.

#### Acceptance Criteria

1. THE Sheet_Model SHALL read its connections only from the Checked_Plan.
2. THE Sheet_Model SHALL group the Checked_Plan's connections into nets and SHALL draw wires from those nets, not from breadboard holes chosen by the planner.
3. WHEN a net has one board pin and one part pin, or two part pins, THE Sheet_Model SHALL draw one direct Wire for that net.
4. WHEN a power net (3V3, VIN or GND) has two or more part pins, THE Sheet_Model SHALL draw one Wire from the board pin to a Rail and one Wire from each part pin to that Rail.
5. WHEN a signal net has one board pin and two or more part pins, THE Sheet_Model SHALL draw one Column with a Wire from the board pin to its middle hole and one Wire from each part pin to its own hole.
6. WHEN the Checked_Plan uses both 3V3 and VIN as part supplies, THE Sheet_Model SHALL draw two Rail pairs and label each pair.
7. THE Sheet_Model SHALL carry every connection of the Checked_Plan, so that for any two endpoints joined by a connection the Wires join the same two endpoints.
8. THE Sheet_Model SHALL join no two endpoints that the Checked_Plan's connections leave apart.

### Requirement 3: Wire numbers, steps and colours

**User Story:** As a builder, I want wires numbered in build order and grouped in steps, so that I can wire one step at a time and tick each wire off.

#### Acceptance Criteria

1. THE Sheet_Model SHALL number the Wires 1 to N in build order without gaps.
2. THE Sheet_Model SHALL give every Wire a whole step number that is at least 1 and at most the number of Steps.
3. THE Sheet_Model SHALL order the Wires by step number, so that no Wire has a lower step than the Wire before it.
4. WHEN a Wire joins a board pin to a Rail or a Column, THE Sheet_Model SHALL place that Wire in the first step that has a part pin on that net.
5. IF a Column net has no part pin, THEN THE Sheet_Model SHALL place the Wire from its board pin in step 1.
6. THE Sheet_Model SHALL give each Wire the colour the planner uses for its net, and SHALL give a net without a planner colour a fixed colour for supply and I2C nets or the next colour of the signal palette.
7. THE Sheet_Model SHALL take each Step title from the part after the dash in the planner's module stage title, with repeated resistor names collapsed.
8. WHEN the planner gives no module stages because of a missing footprint, THE Sheet_Model SHALL take the Steps from the module grouping and SHALL put every part that has no step into a step of its own.

### Requirement 4: Jumper types follow the connector on each end

**User Story:** As a builder, I want each wire to say which jumper to use, so that I fetch the right wires before I start.

#### Acceptance Criteria

1. THE Sheet_Model SHALL read the end of a Wire at a board pin as a header, and the end of a Wire at a Rail or a Column as a breadboard hole.
2. THE Sheet_Model SHALL read the end of a Wire at a part from the part card: a part version with its own pin list is a header, a `female-socket` connector is a socket, a `legs` connector is a leg, a `wire-leads` connector with the mount `flying-leads` is a lead, and a `wire-leads` connector with another mount is a bare wire.
3. WHEN either end of a Wire is a bare wire, THE Sheet_Model SHALL give the Wire the jumper `solder`.
4. WHEN neither end is a bare wire, THE Sheet_Model SHALL read a header and a leg as female (F) and every other end as male (M), and SHALL give the Wire F–F for two female ends, M–M for two male ends and F–M otherwise.
5. THE Sheet_Model SHALL set `jumperCounts` so that the counts of F–M, F–F, M–M and solder Wires add up to the number of Wires.

### Requirement 5: BEFORE YOU POWER

**User Story:** As a builder, I want the meter checks of each step before I plug in, so that a wiring mistake shows on the meter and not on the board.

#### Acceptance Criteria

1. THE Sheet_Model SHALL start every Step's `before` list with the line "USB unplugged while you move wires."
2. THE Sheet_Model SHALL carry into each Step every unpowered gate that the planner marks required for that Step's module stage and its sub-stages.
3. THE Sheet_Model SHALL carry every required unpowered gate of the power stage into the first Step that uses its rail.
4. THE Sheet_Model SHALL print at most one "Beep:" or "Silent:" check on each line.
5. WHEN a line starts with "Beep:", THE Sheet_Model SHALL attach a Probe whose two nodes are on the same net of the Checked_Plan.
6. WHEN a line starts with "Silent:", THE Sheet_Model SHALL attach a Probe whose two nodes are on different nets of the Checked_Plan.
7. THE Sheet_Model SHALL end every Step's `before` list with the Supply_Check.
8. THE Sheet_Model SHALL leave out of the printed lines a diode-test gate, because the reading does not show which way round a capacitor is.
9. WHEN a Step has a polarised capacitor, THE Sheet_Model SHALL print its polarity line in that Step's `before` list.
10. WHEN the build has a divider of two resistors between a part output and a board pin, THE Sheet_Model SHALL print a label line and the ground-leg "Beep:" check for that divider in the Step that holds the divider.

### Requirement 6: CHECK IT WORKS

**User Story:** As a builder, I want each step to tell me what I should see after I plug in, so that I know whether to go on.

#### Acceptance Criteria

1. THE Sheet_Model SHALL start every Step's `works` list with "Plug in USB. The board's power light stays on and nothing gets warm." when the board profile lists a power light, and with "Plug in USB. Nothing gets warm." when it does not.
2. WHEN a Step is not the last Step, THE Sheet_Model SHALL end its `works` list with "Unplug USB before the next step.", or with "Do the Silent checks again before the next step." when the Step has an own-part output check that refits a wire.
3. WHEN a Step is the last Step, THE Sheet_Model SHALL include one "Load your program:" line that names, in this order, Put it on my board (when the build has a run configuration), Download the sketch (when IGOR can write a sketch) and the plan text on the last page for the coding AI.
4. THE Sheet_Model SHALL describe the plan's behaviour as a statement of what the build does once a program runs, and SHALL print no behaviour sentence as an instruction to the person.
5. THE Sheet_Model SHALL print no text that mentions a self-test, "Connect a board" or "cannot simulate" in any field of the Sheet_Pack.
6. WHEN a Step has an Own_Part with no driver, THE Sheet_Model SHALL say that IGOR has no ready-made test for the part and that the person's own program tests it.

### Requirement 7: Plan text for a coding AI

**User Story:** As a builder, I want a plain text copy of the plan for my coding AI, so that the program it writes uses the pins on my sheets.

#### Acceptance Criteria

1. THE Sheet_Model SHALL build the Coding_AI_Text from the Checked_Plan, the resolved parts, the netlist and the board.
2. WHEN the Checked_Plan has a behaviour summary, THE Sheet_Model SHALL put the line "Behaviour: " followed by the summary into the Coding_AI_Text.
3. WHEN the Checked_Plan's behaviour has `sample_ms`, THE Sheet_Model SHALL put that interval into the Coding_AI_Text.
4. THE Sheet_Model SHALL write one line in the Coding_AI_Text for each behaviour rule, naming each command target and action of the rule's `then` and `otherwise` lists.
5. THE Sheet_Model SHALL write one line in the Coding_AI_Text for each display of the behaviour.
6. THE Sheet_Model SHALL pass the Coding_AI_Text through the same number rounding as the other printed text.
7. THE Sheet_Model SHALL not shorten the Coding_AI_Text, and THE Sheet_Renderer SHALL set the Coding_AI_Text in smaller type when it is long, so that no line is cut.

### Requirement 8: Rules and NEVER boxes

**User Story:** As a builder, I want a short list of what to do and what never to do, so that I avoid the usual ways of damaging the board.

#### Acceptance Criteria

1. THE Sheet_Model SHALL list "USB unplugged while you move wires." and "One step at a time: wire it, check it, then the next." among the rules.
2. WHEN no part uses VIN, THE Sheet_Model SHALL print "VIN: never. It is 5 V." as the first NEVER line.
3. WHEN a part uses VIN, THE Sheet_Model SHALL print "Never connect a 3.3 V part or signal pin straight to VIN (5 V)." as the first NEVER line.
4. THE Sheet_Model SHALL name the board pins the plan uses in the second NEVER line, and SHALL tell the person to leave EN, TX0 and RX0 empty.
5. WHEN the build has a card or the board that is not hand-checked, THE Sheet_Model SHALL add a rule that tells the person to read the labels on their own parts.

### Requirement 9: Own parts

**User Story:** As a builder with a part IGOR does not know well, I want the sheets to say so, so that I do not trust a part IGOR has not checked.

#### Acceptance Criteria

1. WHEN a part is an Own_Part, THE Sheet_Model SHALL give its module block the subtitle "your part, not hand-checked".
2. WHEN an Own_Part card carries a note "Body colour: #rrggbb", THE Sheet_Model SHALL use that colour as the body colour of the module block.
3. THE Sheet_Model SHALL keep the labels line for an Own_Part in its BEFORE YOU POWER list.
4. THE Sheet_Model SHALL claim no passed self-test for an Own_Part.

### Requirement 10: Layout hard rules

**User Story:** As a builder, I want a drawing in which every wire can be followed, so that I do not put a wire on the wrong pin.

#### Acceptance Criteria

1. THE Sheet_Layout SHALL place every drawing on a sheet 1123 px wide and 794 px high.
2. THE Sheet_Layout SHALL give no two Wires a collinear segment of positive length in common.
3. THE Sheet_Layout SHALL route no Wire through a module, a symbol body, the board, the USB plug or a Column that the Wire does not end on.
4. THE Sheet_Layout SHALL end both ends of every Wire exactly on its pad or hole.
5. THE Sheet_Layout SHALL place one number badge on each Wire near its part end, and SHALL keep the badge off every other Wire, every other badge and every obstacle.
6. THE Sheet_Layout SHALL allow Wires to cross.
7. WHEN every signal pin of a module goes to the board's bottom row, THE Sheet_Model SHALL place that module below the board and THE Sheet_Layout SHALL draw it with its pins facing up.

### Requirement 11: Pages

**User Story:** As a builder, I want the sheets in a fixed order, so that I know where to look.

#### Acceptance Criteria

1. THE Sheet_Renderer SHALL draw one overview page first, with the boxes WIRE COLOURS, HOW TO READ IT and RULES.
2. THE Sheet_Renderer SHALL draw one page for each Step, with the boxes WIRES IN THIS STEP, BEFORE YOU POWER and CHECK IT WORKS, in that order.
3. WHEN a Step page is drawn, THE Sheet_Renderer SHALL draw the Wires of that Step in full colour and the other Wires dimmed.
4. THE Sheet_Renderer SHALL draw the wire list after the Step pages, with a tick box, the number, the two ends, the jumper type and the step for each Wire.
5. THE Sheet_Renderer SHALL draw the NEVER box and the Coding_AI_Text on the first wire-list page.
6. WHERE the Sheet_Pack has a load-sketch list, THE Sheet_Renderer SHALL draw that list under the wire table.
7. THE Sheet_Renderer SHALL fit every line of every box inside its box by reducing the type size, and SHALL not drop a line.
8. THE Sheet_Renderer SHALL report a page count equal to one, plus the number of Steps, plus the number of wire-list pages.

### Requirement 12: Print, PDF and SVG

**User Story:** As a builder, I want to print the sheets or save them as a PDF, so that I can work at the bench with paper.

#### Acceptance Criteria

1. THE Sheets_Page SHALL show the buttons "Copy for AI", "Download PDF" and "Print / Save as PDF" on screen.
2. WHEN the person presses "Print / Save as PDF", THE Sheets_Page SHALL call `window.print()`.
3. THE Sheets_Page SHALL hide the toolbar and the check strip when printing.
4. THE Sheet_Renderer SHALL print on A4 landscape paper with no page margin, one sheet to a page.
5. WHEN the person presses "Download PDF", THE Sheets_Page SHALL build a multi-page A4 landscape PDF from the same SVG pages that the Sheet_Renderer draws, with no PDF library.
6. IF the PDF cannot be built, THEN THE Sheets_Page SHALL show "Could not build the PDF on this device. Try Print / Save as PDF."
7. WHEN the person presses "Copy for AI", THE Sheets_Page SHALL copy the Coding_AI_Text to the clipboard and SHALL show "Copied!" for 2 seconds.
8. WHERE the Sheet_Pack has a sketch, THE Sheets_Page SHALL offer a download of that sketch as one file.
9. IF the Sheet_Pack has no sketch, THEN THE Sheets_Page SHALL show one quiet line that gives the reason and points to Copy for AI.

### Requirement 13: Purity and determinism

**User Story:** As a maintainer, I want the sheets to be a pure function of the plan, so that screen, print, PDF and the MCP tool never disagree.

#### Acceptance Criteria

1. THE Sheet_Model SHALL import no React, no DOM API and no network API.
2. THE Sheet_Layout SHALL import no React, no DOM API and no network API.
3. WHEN the Sheet_Model is called twice with deep-equal input, THE Sheet_Model SHALL return deep-equal results, including the order of Wires, Steps and lines.
4. THE Sheet_Model SHALL read each part's pins, connector, mount, symbol kind and meter checks from the part card, and SHALL read the pin order from the chosen part version.
5. WHEN the Sheets_Page runs for an example id, THE Sheets_Page SHALL give default part versions to the plan, then run `planVerdict`, then the Sheet_Model, in the same order as the MCP sheets adapter.
