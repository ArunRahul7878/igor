"use client";
/** One part drawn large from its card, labels as printed. The drawing is the guided build's own `PartCloseup`. */
import { useMemo } from "react";
import type { IGORPlan, Library } from "../../src/parts";
import { PartCloseup } from "../../src/render/breadboard/part-closeup";

export default function PartPicture({ library, board, part, variant, label }: { library: Library; board: string; part: string; variant?: string; label: string }) {
  const plan = useMemo(
    () =>
      ({
        igor_plan: "1.0",
        title: "Part",
        board,
        parts: [{ ref: "X1", part, ...(variant === undefined ? {} : { variant }) }],
        connections: [{ from: "X1.A", to: "board.GND" }],
      }) as IGORPlan,
    [board, part, variant],
  );
  return (
    <div role="img" aria-label={label} className="w-full overflow-hidden rounded-lg [&_svg]:scale-[0.72]">
      <PartCloseup library={library} plan={plan} ref_="X1" title={label} />
    </div>
  );
}
