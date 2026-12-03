/**
 * Pure text-fitting helper for part names and badges inside SVG boxes on the
 * wiring sheets (screen + PDF) and the interactive bench (FIX-ROUND-2 item 6).
 */

/** Conservative sans-serif width estimate in SVG user units. */
export function estimateLabelWidth(text: string, fontSize: number, bold = false): number {
  let units = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === " " || ch === "." || ch === "," || ch === ":" || ch === "!" || ch === "|" || ch === "i" || ch === "l" || ch === "I") {
      units += 0.34;
    } else if (ch === "W" || ch === "M" || ch === "m" || ch === "w" || ch === "@") {
      units += 0.88;
    } else if (ch >= "A" && ch <= "Z") {
      units += 0.68;
    } else {
      units += 0.56;
    }
  }
  return units * fontSize * (bold ? 1.08 : 1.0);
}

/** Splits a label into at most two balanced lines at a word boundary (or midpoint if one long word). */
export function splitIntoTwoLines(text: string): [string, string] {
  const clean = text.trim().replace(/\s+/g, " ");
  const words = clean.split(" ");
  if (words.length >= 2) {
    let bestIdx = 1;
    let bestScore = Infinity;
    for (let i = 1; i < words.length; i += 1) {
      const left = words.slice(0, i).join(" ");
      const right = words.slice(i).join(" ");
      const score = Math.max(left.length, right.length) + Math.abs(left.length - right.length) * 0.25;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return [words.slice(0, bestIdx).join(" "), words.slice(bestIdx).join(" ")];
  }
  const mid = Math.ceil(clean.length / 2);
  return [clean.slice(0, mid), clean.slice(mid)];
}

export interface FittedLabel {
  lines: string[];
  fontSize: number;
  lineHeight: number;
  maxLineWidth: number;
}

/**
 * Fits `text` inside `maxWidth x maxHeight` (1 or 2 lines, wrapped cleanly at words,
 * never overflowing `maxWidth` or `maxHeight`).
 */
export function fitLabelInBox(
  text: string,
  maxWidth: number,
  maxHeight: number,
  options: {
    maxFontSize: number;
    minFontSize: number;
    bold?: boolean;
    allowWrap?: boolean;
    lineHeightRatio?: number;
  },
): FittedLabel {
  const clean = text.trim().replace(/\s+/g, " ");
  const bold = options.bold ?? false;
  const allowWrap = options.allowWrap ?? true;
  const lhRatio = options.lineHeightRatio ?? 1.22;
  const safeW = Math.max(12, maxWidth);
  const safeH = Math.max(6, maxHeight);

  if (clean === "") {
    return { lines: [], fontSize: options.minFontSize, lineHeight: options.minFontSize * lhRatio, maxLineWidth: 0 };
  }

  const maxSingleWidthAt1 = Math.max(0.1, estimateLabelWidth(clean, 1, bold));
  const singleFont = Math.min(options.maxFontSize, safeW / maxSingleWidthAt1, safeH / lhRatio);

  if (!allowWrap || singleFont >= Math.max(options.minFontSize, options.maxFontSize * 0.84)) {
    const fs = Math.min(options.maxFontSize, Math.max(1.8, Math.min(safeW / maxSingleWidthAt1, safeH / lhRatio)));
    return {
      lines: [clean],
      fontSize: Math.round(fs * 100) / 100,
      lineHeight: Math.round(fs * lhRatio * 100) / 100,
      maxLineWidth: estimateLabelWidth(clean, fs, bold),
    };
  }

  // Try 2 balanced lines and pick whichever of 1-line or 2-line gives a larger readable font.
  const two = splitIntoTwoLines(clean);
  const maxTwoWidthAt1 = Math.max(
    0.1,
    estimateLabelWidth(two[0], 1, bold),
    estimateLabelWidth(two[1], 1, bold),
  );
  const twoFont = Math.min(options.maxFontSize, safeW / maxTwoWidthAt1, safeH / (2 * lhRatio));

  if (twoFont > singleFont) {
    const fs = Math.max(1.8, twoFont);
    const lh = fs * lhRatio;
    return {
      lines: two,
      fontSize: Math.round(fs * 100) / 100,
      lineHeight: Math.round(lh * 100) / 100,
      maxLineWidth: Math.max(estimateLabelWidth(two[0], fs, bold), estimateLabelWidth(two[1], fs, bold)),
    };
  }

  const fs = Math.max(1.8, singleFont);
  return {
    lines: [clean],
    fontSize: Math.round(fs * 100) / 100,
    lineHeight: Math.round(fs * lhRatio * 100) / 100,
    maxLineWidth: estimateLabelWidth(clean, fs, bold),
  };
}
