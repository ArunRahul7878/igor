"use client";

/**
 * Help for an empty port list ("No compatible devices found"). One text for the
 * Connect page and the "Put it on my board" strip on the wiring sheets page.
 * The chip names in the list come from the board profile's USB filter, so the
 * text only names chips the list can actually show.
 */
import { useState } from "react";
import { SIM_BOARD_PROFILE } from "../../src/bridge/sim-firmware";

function chipList(): string {
  const chips = [...new Set((SIM_BOARD_PROFILE.usb_serial?.usb_ids ?? []).map((u) => u.chip))];
  if (chips.length === 0) return "";
  if (chips.length === 1) return chips[0]!;
  return `${chips.slice(0, -1).join(", ")} or ${chips[chips.length - 1]}`;
}

const CHIPS = chipList();

export const PORT_HELP_TITLE = "No board in the list?";

/** A piece of a help item: plain words, or a link that opens in a new tab. */
export type HelpPart = string | { text: string; href: string };

export const CP210X_DRIVER_URL = "https://www.silabs.com/developers/usb-to-uart-bridge-vcp-drivers";

/** The help items, in order. Each item is one paragraph of parts; a link is part of a sentence. */
export const PORT_HELP_ITEMS: readonly (readonly HelpPart[])[] = [
  ["The USB cable may only charge. Use a cable that carries data."],
  [
    "The driver for the board's USB chip may be missing. Windows usually needs it. Mac and Linux usually do not.",
    " To tell which chip on Windows, open Device Manager. An entry with a yellow mark named \"CP2102 USB to UART Bridge Controller\" means a CP210x chip. \"USB2.0-Serial\" or \"USB Serial\" means a CH340 chip. You can also read the small chip near the USB socket.",
    " CP210x: install the ",
    { text: "Silicon Labs CP210x driver", href: CP210X_DRIVER_URL },
    ". CH340: install the CH341SER driver from WCH (wch-ic.com).",
    CHIPS === "" ? "" : ` The list only shows boards with a ${CHIPS} chip.`,
    " After installing, unplug the board, plug it in again and press the button again.",
  ].filter((p) => p !== ""),
  ["Another program may be holding the port, for example the Arduino Serial Monitor or another IGOR tab. Close it."],
  ["Unplug the board, plug it in again and press the button again."],
];

/** The same items as plain text (tests, and anywhere links cannot be shown). */
export const PORT_HELP_STEPS: readonly string[] = PORT_HELP_ITEMS.map((item) => item.map((p) => (typeof p === "string" ? p : p.text)).join(""));

/** The help block itself. */
export function PortHelp({ testId = "port-help" }: { testId?: string }) {
  return (
    <section aria-label={PORT_HELP_TITLE} data-testid={testId} className="rounded-lg border border-[#3a443f] bg-[#151a18] px-3 py-2 text-sm text-[#ebe7db]">
      <h3 className="font-semibold text-[#f2b33d]">{PORT_HELP_TITLE}</h3>
      <ol className="mt-1 list-decimal space-y-1 pl-5 text-[#cfcbbf]">
        {PORT_HELP_ITEMS.map((item, i) => (
          <li key={i}>
            {item.map((p, j) =>
              typeof p === "string" ? (
                p
              ) : (
                <a key={j} href={p.href} target="_blank" rel="noopener noreferrer" className="text-[#f2b33d] underline underline-offset-2 hover:text-[#f7c560]">
                  {p.text}
                </a>
              ),
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** A small link that opens the same help, for a person looking at an empty port list. */
export function PortHelpToggle() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        data-testid="port-help-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="cursor-pointer self-start text-sm text-[#9ba39c] underline underline-offset-2 hover:text-[#ebe7db]"
      >
        Board not in the list?
      </button>
      {open && <PortHelp />}
    </div>
  );
}
