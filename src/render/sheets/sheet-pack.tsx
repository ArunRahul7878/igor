/**
 * Printable A4 landscape wiring sheet pack (Overview + Step pages + Wire list).
 * Target look: docs/briefs/sheets/reference/page1.png through page5.png.
 */
import type { ReactNode } from "react";
import type { SheetLayout } from "../../sheets/layout";
import type { SheetPack, SheetStep, SheetWire } from "../../sheets/model";
import { CopyAiButton } from "./copy-ai-button";
import { SheetDiagram, WireBadgeInline, WireSwatch } from "./diagram";
import { SHEET_FONT_MONO, SHEET_FONT_SANS, SHEET_INK, SHEET_MUTED, SHEET_SUB } from "./palette";
import {
  LEAD_BOLD_PREFIXES,
  LOAD_SKETCH_TITLE,
  OVERVIEW_BOX_FIT,
  STEP_BOX_FIT,
  fitAiBlock,
  fitBullets,
  formatSheetHeaderLeft,
  howToReadItems,
  loadSketchBoxFit,
} from "./svg-page";
import "./sheets.css";

function SheetHeader({
  packTitle,
  title,
  sub,
  page,
  totalPages,
  step,
  totalSteps,
}: {
  packTitle: string;
  title: string;
  sub: string;
  page: number;
  totalPages: number;
  step?: number;
  totalSteps?: number;
}) {
  return (
    <header
      style={{
        height: 78,
        flexShrink: 0,
        fontFamily: SHEET_FONT_SANS,
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          height: 56,
          padding: "0 32px",
          display: "grid",
          gridTemplateColumns: "1fr auto 1fr",
          alignItems: "flex-end",
          paddingBottom: 12,
          borderBottom: `0.8px solid ${SHEET_INK}`,
          marginLeft: 32,
          marginRight: 32,
          paddingLeft: 0,
          paddingRight: 0,
          gap: 12,
        }}
      >
        <div
          data-sheet-header-left
          style={{
            fontSize: 8.6,
            fontWeight: 700,
            letterSpacing: "1.3px",
            color: "#4b5563",
            textTransform: "uppercase",
            whiteSpace: "nowrap",
            overflow: "hidden",
            justifySelf: "start",
            maxWidth: "100%",
          }}
        >
          {formatSheetHeaderLeft(packTitle, title, step, totalSteps)}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            justifySelf: "center",
          }}
        >
          {step !== undefined && totalSteps !== undefined && (
            <span
              style={{
                backgroundColor: SHEET_INK,
                color: "#ffffff",
                fontSize: 10,
                fontWeight: 700,
                padding: "3px 8px",
                borderRadius: 5,
                lineHeight: 1.2,
                whiteSpace: "nowrap",
              }}
            >
              {`STEP ${step}/${totalSteps}`}
            </span>
          )}
          <h2
            style={{
              margin: 0,
              fontSize: 17,
              fontWeight: 700,
              color: SHEET_INK,
              lineHeight: 1.15,
              whiteSpace: "nowrap",
            }}
          >
            {title}
          </h2>
        </div>

        <div
          style={{
            fontSize: 8.6,
            fontWeight: 400,
            color: "#4b5563",
            whiteSpace: "nowrap",
            justifySelf: "end",
          }}
        >
          {`IGOR · checked plan · page ${page}/${totalPages}`}
        </div>
      </div>

      <p
        style={{
          margin: 0,
          height: 22,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "0 32px",
          fontSize: 10,
          color: SHEET_SUB,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {sub}
      </p>
    </header>
  );
}

function OverviewSheet({
  pack,
  layout,
  totalPages,
}: {
  pack: SheetPack;
  layout: SheetLayout;
  totalPages: number;
}) {
  const usesBreadboard = layout.railStrips.length > 0 || layout.columns.length > 0;
  const legendItems = pack.colourLegend.slice(0, 16);
  const twoColLegend = legendItems.length > 8;
  const compactLegend = legendItems.length > 6;
  const denseParts = pack.partsNeeded.length > 8;
  const twoColParts = pack.partsNeeded.length > 10;
  // Same list and same rule as the printed SVG page: smaller type, never fewer lines.
  const howItems = howToReadItems(pack, usesBreadboard);
  const { fontSize: boxFont, lineHeight: boxLine } = OVERVIEW_BOX_FIT;
  const howFit = fitBullets(howItems, OVERVIEW_BOX_FIT.how.textWidth - 8, OVERVIEW_BOX_FIT.how.height - 12, boxFont, boxLine);
  const rulesFit = fitBullets(pack.rules, OVERVIEW_BOX_FIT.rules.textWidth - 8, OVERVIEW_BOX_FIT.rules.height - 12, boxFont, boxLine);

  return (
    <article
      className="sheet-page"
      data-sheet="overview"
      aria-label="Page 1: Everything on one page"
      style={{ fontFamily: SHEET_FONT_SANS }}
    >
      <SheetHeader
        packTitle={pack.title}
        title="Everything on one page"
        sub={pack.verdictLine}
        page={1}
        totalPages={totalPages}
      />

      <SheetDiagram
        layout={layout}
        activeStep={null}
        ariaLabel={`${pack.title}: full wiring overview`}
      />

      <div
        style={{
          height: 168,
          margin: "2px 32px 24px",
          display: "grid",
          gridTemplateColumns: "248px 232px 278px 271px",
          gap: 10,
          flexShrink: 0,
        }}
      >
        {/* Box 1: PARTS NEEDED */}
        <section className="sheet-box" data-box="parts-needed">
          <h3 className="sheet-box-title">PARTS NEEDED</h3>
          <ul
            className="sheet-bullets"
            style={{
              marginTop: denseParts ? 4 : 6,
              fontSize: twoColParts ? 7.8 : denseParts ? 8.1 : 8.7,
              lineHeight: twoColParts ? "11.2px" : denseParts ? "11.8px" : "13.2px",
              display: twoColParts ? "grid" : "block",
              gridTemplateColumns: twoColParts ? "1fr 1fr" : undefined,
              columnGap: twoColParts ? 10 : undefined,
            }}
          >
            {pack.partsNeeded.map((item, i) => (
              <li key={i} style={{ marginTop: i === 0 || twoColParts ? 0 : denseParts ? 1 : 2 }}>
                {item}
              </li>
            ))}
          </ul>
        </section>

        {/* Box 2: WIRE COLOURS */}
        <section className="sheet-box" data-box="wire-colours">
          <h3 className="sheet-box-title">WIRE COLOURS</h3>
          <div
            style={{
              marginTop: compactLegend ? 6 : 8,
              display: "grid",
              gridTemplateColumns: twoColLegend ? "1fr 1fr" : "1fr",
              columnGap: 8,
              rowGap: twoColLegend ? 4 : compactLegend ? 4 : 6,
            }}
          >
            {legendItems.map((item) => (
              <div
                key={`${item.colour}-${item.label}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: twoColLegend ? 6 : 8,
                  fontSize: twoColLegend ? 8.0 : compactLegend ? 8.6 : 9.1,
                  lineHeight: "12px",
                  color: SHEET_INK,
                  minWidth: 0,
                }}
              >
                <WireSwatch colour={item.colour} width={twoColLegend ? 16 : 22} height={twoColLegend ? 5 : 6} />
                <span
                  style={{
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {item.label}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Box 3: HOW TO READ IT */}
        <section className="sheet-box" data-box="how-to-read">
          <h3 className="sheet-box-title">HOW TO READ IT</h3>
          <ul
            className="sheet-bullets"
            style={{ marginTop: 5, fontSize: howFit.fontSize, lineHeight: `${howFit.lineHeight}px` }}
          >
            {howItems.map((item, i) => (
              <li key={i} style={i > 0 ? { marginTop: howFit.gap } : undefined}>
                {formatLeadBold(item, LEAD_BOLD_PREFIXES)}
              </li>
            ))}
          </ul>
        </section>

        {/* Box 4: RULES */}
        <section className="sheet-box" data-box="rules">
          <h3 className="sheet-box-title">RULES</h3>
          <ul
            className="sheet-bullets"
            style={{ marginTop: 5, fontSize: rulesFit.fontSize, lineHeight: `${rulesFit.lineHeight}px` }}
          >
            {pack.rules.map((rule, i) => (
              <li key={i} style={i > 0 ? { marginTop: rulesFit.gap } : undefined}>
                {formatRuleLine(rule)}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </article>
  );
}

function formatRuleLine(line: string): ReactNode {
  return formatLeadBold(line, ["Nothing goes to VIN.", "VIN:", "USB unplugged", "Beep:", "Silent:"]);
}

function formatLeadBold(line: string, leadBold: readonly string[]): ReactNode {
  for (const prefix of leadBold) {
    if (line.startsWith(prefix) && line.length > prefix.length) {
      return (
        <>
          <strong>{prefix}</strong>
          {line.slice(prefix.length)}
        </>
      );
    }
  }
  return line;
}

function StepWireColumns({ wires }: { wires: readonly SheetWire[] }) {
  const colCount = wires.length > 10 ? 3 : 2;
  const perCol = Math.max(1, Math.ceil(wires.length / colCount));
  const columns: SheetWire[][] = [];
  for (let c = 0; c < colCount; c++) {
    columns.push(wires.slice(c * perCol, (c + 1) * perCol));
  }
  const compact = perCol >= 5;

  return (
    <div
      style={{
        marginTop: compact ? 5 : 8,
        display: "grid",
        gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))`,
        columnGap: 14,
      }}
    >
      {columns.map((col, ci) => (
        <div key={ci} style={{ display: "flex", flexDirection: "column" }}>
          {col.map((w, ri) => (
            <div
              key={w.number}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: colCount === 3 ? "1.5px 0" : compact ? "2.5px 0" : "4px 0",
                borderBottom: ri < col.length - 1 ? "0.7px solid #e5e7eb" : "none",
                minWidth: 0,
              }}
            >
              <WireBadgeInline number={w.number} colour={w.colour} />
              {colCount === 3 ? (
                // Three columns are too narrow for one line: the destination was cut off. Two lines, no swatch.
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    fontSize: perCol >= 7 ? 6.6 : perCol >= 6 ? 7.0 : 7.6,
                    lineHeight: perCol >= 7 ? "7.4px" : perCol >= 6 ? "8px" : "8.8px",
                    color: SHEET_INK,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                  }}
                >
                  {`${w.from} →`}
                  <br />
                  {w.to}
                </span>
              ) : (
                <span
                  style={{
                    flex: 1,
                    fontSize: compact ? 8.4 : 9.1,
                    color: SHEET_INK,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {`${w.from} → ${w.to}`}
                </span>
              )}
              {colCount !== 3 && <WireSwatch colour={w.colour} width={16} height={5} />}
              <span
                style={{
                  fontFamily: SHEET_FONT_MONO,
                  fontSize: 7.8,
                  fontWeight: 600,
                  color: SHEET_MUTED,
                  whiteSpace: "nowrap",
                }}
              >
                {w.jumper}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function StepSheet({
  pack,
  layout,
  step,
  page,
  totalPages,
}: {
  pack: SheetPack;
  layout: SheetLayout;
  step: SheetStep;
  page: number;
  totalPages: number;
}) {
  const stepWires = pack.wires.filter((w) => w.step === step.number);
  // Same rule as the printed SVG page: smaller type, never fewer lines. The on-screen box is a little
  // narrower and shorter than the SVG one, so it is measured with a margin.
  const beforeFit = fitBullets(step.before, STEP_BOX_FIT.before.textWidth - 8, STEP_BOX_FIT.before.height - 10);
  const worksFit = fitBullets(step.works, STEP_BOX_FIT.works.textWidth - 8, STEP_BOX_FIT.works.height - 10);
  const bulletStyle = (fit: { fontSize: number; lineHeight: number }) => ({
    fontSize: fit.fontSize,
    lineHeight: `${fit.lineHeight}px`,
  });

  return (
    <article
      className="sheet-page"
      data-sheet={`step-${step.number}`}
      aria-label={`Page ${page}: Step ${step.number} ${step.title}`}
      style={{ fontFamily: SHEET_FONT_SANS }}
    >
      <SheetHeader
        packTitle={pack.title}
        title={step.title}
        sub={step.subLine}
        page={page}
        totalPages={totalPages}
        step={step.number}
        totalSteps={pack.steps.length}
      />

      <SheetDiagram
        layout={layout}
        activeStep={step.number}
        ariaLabel={`Step ${step.number}: ${step.title} wiring diagram`}
      />

      <div
        style={{
          height: 168,
          margin: "2px 32px 24px",
          display: "grid",
          gridTemplateColumns: "548px 252px 235px",
          gap: 12,
          flexShrink: 0,
        }}
      >
        <section className="sheet-box">
          <h3 className="sheet-box-title">WIRES IN THIS STEP</h3>
          <StepWireColumns wires={stepWires} />
        </section>

        <section className="sheet-box">
          <h3 className="sheet-box-title">BEFORE YOU POWER</h3>
          <ul className="sheet-bullets" style={bulletStyle(beforeFit)}>
            {step.before.map((line, i) => (
              <li key={i} style={i > 0 ? { marginTop: beforeFit.gap } : undefined}>
                {formatRuleLine(line)}
              </li>
            ))}
          </ul>
        </section>

        <section className="sheet-box">
          <h3 className="sheet-box-title">CHECK IT WORKS</h3>
          <ul className="sheet-bullets" style={bulletStyle(worksFit)}>
            {step.works.map((line, i) => (
              <li key={i} style={i > 0 ? { marginTop: worksFit.gap } : undefined}>
                {line}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </article>
  );
}

function WireListSheet({
  pack,
  wires,
  page,
  totalPages,
  continued,
  showSideCards,
  aiAction,
}: {
  pack: SheetPack;
  wires: readonly SheetWire[];
  page: number;
  totalPages: number;
  continued: boolean;
  showSideCards: boolean;
  aiAction?: ReactNode;
}) {
  const aiLines = pack.aiText.split("\n").length;
  const aiFit = fitAiBlock(pack.aiText, pack.neverRules);
  const compactRows = wires.length > 18;
  const loadFit = showSideCards && pack.loadSketch.length > 0 ? loadSketchBoxFit(pack.loadSketch, wires.length) : null;

  return (
    <article
      className="sheet-page"
      data-sheet={continued ? "wire-list-continued" : "wire-list"}
      aria-label={`Page ${page}: Wire list`}
      style={{ fontFamily: SHEET_FONT_SANS }}
    >
      <SheetHeader
        packTitle={pack.title}
        title={
          continued
            ? "Wire list (continued) · tick each wire as you plug it in"
            : "Wire list · tick each wire as you plug it in"
        }
        sub={`The same ${pack.wires.length} wires as the drawings, in build order.`}
        page={page}
        totalPages={totalPages}
      />

      <div
        style={{
          flex: 1,
          minHeight: 0,
          padding: "16px 32px 24px",
          display: "grid",
          gridTemplateColumns: showSideCards ? "528px 1fr" : "1fr",
          gap: 36,
          boxSizing: "border-box",
        }}
      >
        {/* Left: tick-off wire table, with the sketch box at the foot of the first wire-list page */}
        <div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "52px 176px 168px 66px 46px",
              alignItems: "center",
              paddingBottom: 6,
              borderBottom: `0.8px solid ${SHEET_INK}`,
              fontSize: 8,
              fontWeight: 700,
              letterSpacing: "1px",
              color: SHEET_MUTED,
            }}
          >
            <span>#</span>
            <span>FROM</span>
            <span>TO</span>
            <span>JUMPER</span>
            <span>STEP</span>
          </div>

          <div>
            {wires.map((w) => (
              <div
                key={w.number}
                style={{
                  display: "grid",
                  gridTemplateColumns: "52px 176px 168px 66px 46px",
                  alignItems: "center",
                  height: compactRows ? 22 : 25.5,
                  borderBottom: "0.7px solid #e5e7eb",
                  fontSize: compactRows ? 9.2 : 9.8,
                  color: SHEET_INK,
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span
                    aria-hidden
                    style={{
                      display: "inline-block",
                      width: 12,
                      height: 12,
                      borderRadius: 2,
                      border: `1.1px solid ${SHEET_INK}`,
                      backgroundColor: "#ffffff",
                      flexShrink: 0,
                    }}
                  />
                  <WireBadgeInline number={w.number} colour={w.colour} />
                </span>
                <span
                  style={{
                    fontWeight: 600,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    paddingRight: 6,
                  }}
                >
                  {w.from}
                </span>
                <span
                  style={{
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    paddingRight: 6,
                  }}
                >
                  {w.to}
                </span>
                <span
                  style={{
                    fontFamily: SHEET_FONT_MONO,
                    fontSize: 8.8,
                    fontWeight: 600,
                    color: SHEET_MUTED,
                  }}
                >
                  {w.jumper}
                </span>
                <span style={{ color: SHEET_MUTED, paddingLeft: 8 }}>{w.step}</span>
              </div>
            ))}
          </div>

          {loadFit !== null && (
            <section
              className="sheet-box"
              data-box="load-sketch"
              style={{ width: 528, marginTop: "auto", flexShrink: 0 }}
            >
              <h3 className="sheet-box-title">{LOAD_SKETCH_TITLE}</h3>
              <ul
                className="sheet-bullets"
                style={{ fontSize: loadFit.fit.fontSize, lineHeight: `${loadFit.fit.lineHeight}px`, marginTop: 6 }}
              >
                {pack.loadSketch.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {/* Right: FOR YOUR CODING AI + NEVER */}
        {showSideCards && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <section className="sheet-box" data-box="for-your-coding-ai">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <h3 className="sheet-box-title">
                  {`FOR YOUR CODING AI · THE SAME PLAN IN ${aiLines} LINES`}
                </h3>
                {aiAction ?? (
                  <CopyAiButton
                    text={pack.aiText}
                    label="Copy"
                    copiedLabel="Copied"
                    className="sheet-no-print cursor-pointer rounded-md bg-[#1d1d1f] px-3 py-1 text-[11px] font-bold text-white shadow-sm hover:bg-[#374151]"
                  />
                )}
              </div>
              <p
                style={{
                  margin: "6px 0 8px",
                  fontSize: 9.2,
                  color: SHEET_SUB,
                }}
              >
                Paste this into Claude, Kiro or ChatGPT and ask for the firmware.
              </p>
              <pre
                style={{
                  margin: 0,
                  padding: "9px 10px",
                  borderRadius: 6,
                  backgroundColor: "#f6f7f9",
                  border: "1px solid #e1e4ea",
                  fontFamily: SHEET_FONT_MONO,
                  fontSize: aiFit.fontSize,
                  fontWeight: 500,
                  lineHeight: `${aiFit.pitch - 0.2}px`,
                  color: SHEET_INK,
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                }}
              >
                {pack.aiText}
              </pre>
            </section>

            <section className="sheet-box" data-box="never">
              <h3 className="sheet-box-title">NEVER</h3>
              <ul
                className="sheet-bullets"
                style={{ fontSize: 9.6, lineHeight: "13.4px", marginTop: 8 }}
              >
                {pack.neverRules.map((line, i) => (
                  <li key={i}>{formatRuleLine(line)}</li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </div>
    </article>
  );
}

/** Splits the wire list across sheets only when there are more than 22 wires. */
function paginateWireList(wires: readonly SheetWire[]): SheetWire[][] {
  if (wires.length <= 22) return [[...wires]];
  const pages: SheetWire[][] = [];
  for (let i = 0; i < wires.length; i += 20) {
    pages.push(wires.slice(i, i + 20));
  }
  return pages;
}

export function sheetPageCount(pack: SheetPack): number {
  return 1 + pack.steps.length + paginateWireList(pack.wires).length;
}

/** Full stack of printable A4 landscape sheets for a checked wiring plan. */
export function SheetPackView({
  pack,
  layout,
  aiAction,
}: {
  pack: SheetPack;
  layout: SheetLayout;
  /** Optional control rendered in the header of the "FOR YOUR CODING AI" card (e.g. Copy button). */
  aiAction?: ReactNode;
}) {
  const wireListPages = paginateWireList(pack.wires);
  const totalPages = 1 + pack.steps.length + wireListPages.length;

  return (
    <div className="sheets-stack flex flex-col items-center gap-4 px-3 py-4 sm:gap-6 sm:px-4 sm:py-6">
      <div className="sheet-page-slot">
        <OverviewSheet pack={pack} layout={layout} totalPages={totalPages} />
      </div>

      {pack.steps.map((step) => (
        <div key={step.stageId} className="sheet-page-slot">
          <StepSheet
            pack={pack}
            layout={layout}
            step={step}
            page={step.number + 1}
            totalPages={totalPages}
          />
        </div>
      ))}

      {wireListPages.map((chunk, idx) => (
        <div key={`list-${idx}`} className="sheet-page-slot">
          <WireListSheet
            pack={pack}
            wires={chunk}
            page={1 + pack.steps.length + idx + 1}
            totalPages={totalPages}
            continued={idx > 0}
            showSideCards={idx === 0}
            aiAction={idx === 0 ? aiAction : undefined}
          />
        </div>
      ))}
    </div>
  );
}
