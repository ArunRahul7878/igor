/**
 * First contact with a real board (spec firmware-and-bridge task 7.3): what to
 * watch the first time, each item beside the board-profile hand checks it bears
 * on. Reads the profile; writes nothing. Only a person ticks a hand check.
 */
import { SIM_BOARD_PROFILE } from "../../src/bridge/sim-firmware";

interface HandCheckView {
  id: string;
  what: string;
  done: boolean;
}

export const FIRST_CONTACT_ITEMS: readonly { title: string; detail: string; checks: readonly string[] }[] = [
  { title: "Install IGOR", detail: "Install IGOR on my board writes the four images and the board restarts.", checks: ["first-contact-flash", "usb-chip-marking", "auto-reset"] },
  { title: "The boot message", detail: "After the port opens, the page shows what the board reported in its boot message, and opening the port should not restart it.", checks: ["first-contact-boot-event", "auto-reset", "vin-on-usb"] },
  { title: "The port list", detail: "Chrome offers only ports with the USB ids in the board profile.", checks: ["first-contact-port-filter", "usb-chip-marking"] },
  { title: "Safe state", detail: "After every test, and 10 s after the page goes quiet, every pin is released.", checks: ["first-contact-safe-state", "rail-3v3", "adc-attenuation-ranges"] },
];

function handChecks(): HandCheckView[] {
  const trust = (SIM_BOARD_PROFILE as unknown as { trust?: { hand_checks?: HandCheckView[] } }).trust;
  return trust?.hand_checks ?? [];
}

export default function FirstContact() {
  const checks = handChecks();
  return (
    <section aria-label="First contact" className="rounded-xl border border-[#2a322e] bg-[#151a18] p-4">
      <h2 className="text-[17px] font-semibold text-[#ebe7db]">First time with a real board</h2>
      <p className="mt-1 text-sm text-[#9ba39c]">
        IGOR has not run on a real board yet. Watch these the first time, and write what you see into the board&apos;s hand checks. The page never ticks them.
      </p>
      <ol className="mt-3 flex flex-col gap-3">
        {FIRST_CONTACT_ITEMS.map((item) => (
          <li key={item.title} className="text-[15px] text-[#ebe7db]">
            <strong>{item.title}.</strong> {item.detail}
            <ul className="mt-1 flex flex-col gap-0.5 text-sm text-[#9ba39c]">
              {item.checks.map((id) => {
                const c = checks.find((h) => h.id === id);
                return (
                  <li key={id} data-check={id}>
                    Hand check <code>{id}</code>: {c === undefined ? "not in the board profile" : c.done ? "done by a person" : "open"}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}
