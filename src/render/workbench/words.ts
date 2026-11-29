/**
 * Hole names on the bench (brief bench3, follow-up 4). The drawing shows letters across and numbers down,
 * and the stage pages say "e19", so the bench says "hole e19" everywhere. The planner's own sentences
 * ("one leg in column 19, row e") are rewritten here, at display, with no new wording of their own.
 */
const SIDED = /\b(?:the )?(left|right) breadboard, column (\d+), row ([a-j])\b/gi;
const PLAIN = /\bcolumn (\d+), row ([a-j])\b/gi;
const REVERSED = /\brow ([a-j]),? column (\d+)\b/gi;

/** `text` with every "column 19, row e" (and "row e, column 19") said as "hole e19". */
export function holeNames(text: string): string {
  return text
    .replace(SIDED, (_m, side: string, col: string, row: string) => `hole ${row.toLowerCase()}${col} on the ${side.toLowerCase()} breadboard`)
    .replace(PLAIN, (_m, col: string, row: string) => `hole ${row.toLowerCase()}${col}`)
    .replace(REVERSED, (_m, row: string, col: string) => `hole ${row.toLowerCase()}${col}`);
}
