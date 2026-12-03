"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BridgeClient, commandApi } from "../../src/bridge/client";
import type { CommandApi, ConnectOutcome } from "../../src/bridge/client";
import { boardErrorText, linkErrorText } from "../../src/bridge/messages";
import { LinkError } from "../../src/bridge/client";
import { stopBoard } from "../../src/bridge/board-session";
import { verifyStoredConfig } from "../../src/bridge/pin-sync";
import type { Reply, CommandName } from "../../src/bridge/protocol";
import { SIM_BOARD_PROFILE, SimFirmware } from "../../src/bridge/sim-firmware";
import { emptyWorld } from "../../src/bridge/sim-world";
import type { SimWorld } from "../../src/bridge/sim-world";
import { WebSerialTransport, requestBoardPort, webSerialSupported } from "../../src/bridge/web-serial-transport";
import { useLibraryContext } from "../check/library";
import FirstContact from "./first-contact";
import InstallPanel from "./install-panel";
import { PortHelp, PortHelpToggle } from "./port-help";
import { CONNECT_EXAMPLES, DEFAULT_CONNECT_PLAN, connectPlanFor } from "./plan-config";

type Support = "checking" | "yes" | "phone" | "no";
type Link =
  | { kind: "none" }
  | { kind: "connecting"; via: "board" | "sim" }
  | { kind: "ready"; via: "board" | "sim"; firmware: string; proto: string; board: string }
  | { kind: "problem"; text: string };

const subscribeNever = (): (() => void) => () => undefined;
function detectSupport(): Support {
  if (webSerialSupported()) return "yes";
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ? "phone" : "no";
}

function failure(r: Reply<CommandName>): string {
  if (r.ok) return "";
  return r.kind === "error" ? boardErrorText(r.err) : "The board restarted while that was running.";
}
function linkProblem(e: unknown): string {
  return e instanceof LinkError ? linkErrorText(e.kind) : "Something went wrong with the connection.";
}

/** `makeSim` lets a test start the simulator in another state (for example already running a project). */
export default function ConnectClient({ makeSim }: { makeSim?: (world: SimWorld) => SimFirmware } = {}) {
  const support = useSyncExternalStore(subscribeNever, detectSupport, () => "checking" as Support);
  const [link, setLink] = useState<Link>({ kind: "none" });
  /** The port list was closed with no port chosen: show what usually causes an empty list. */
  const [noPort, setNoPort] = useState(false);
  const [log, setLog] = useState<{ id: number; tone: "ok" | "bad"; text: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [simLed, setSimLed] = useState(false);
  const [simPressed, setSimPressed] = useState(false);
  const [boardMode, setBoardMode] = useState<"test" | "run">("test");
  const clientRef = useRef<BridgeClient | null>(null);
  const apiRef = useRef<CommandApi | null>(null);
  const simRef = useRef<SimFirmware | null>(null);
  const seq = useRef(0);
  const context = useLibraryContext();
  const [planId, setPlanId] = useState(DEFAULT_CONNECT_PLAN);
  // The pins come from the chosen plan through planBuild and runConfigFor; none is typed here.
  const chosen = useMemo(() => connectPlanFor(planId, context), [planId, context]);
  const PINS = chosen.ok && chosen.light !== null && chosen.button !== null ? { led: chosen.light, button: chosen.button } : null;
  const [reported, setReported] = useState<{ boot: string | null; stored: string | null }>({ boot: null, stored: null });

  useEffect(() => {
    return () => {
      void clientRef.current?.close();
    };
  }, []);

  const say = useCallback((tone: "ok" | "bad", text: string) => {
    setLog((l) => [{ id: ++seq.current, tone, text }, ...l].slice(0, 8));
  }, []);

  const finishConnect = useCallback(
    (client: BridgeClient, via: "board" | "sim", outcome: ConnectOutcome) => {
      if (outcome.status === "ready") {
        const h = outcome.hello;
        clientRef.current = client;
        apiRef.current = commandApi(client);
        client.onClosed((e) => {
          setLink({ kind: "problem", text: linkErrorText(e.kind) });
          clientRef.current = null;
          apiRef.current = null;
        });
        setBoardMode(h.mode);
        setLink({ kind: "ready", via, firmware: `${h.fw} ${h.fw_version}`, proto: `${h.proto}.${h.proto_minor}`, board: h.board });
        setReported({ boot: outcome.boot === null ? null : `reset reason ${outcome.boot.reset_reason}`, stored: h.config === null ? null : (h.config.title ?? h.config.plan_hash) });
        // Before anything else: a board that reports a stored config is checked against the chosen plan (Req 12.5, 12.6).
        if (h.config !== null && chosen.ok) {
          void verifyStoredConfig(commandApi(client), chosen.expected).then(
            (v) => !v.inSync && setLog((l) => [{ id: ++seq.current, tone: "bad" as const, text: `The board held settings that do not match "${chosen.title}". IGOR cleared them${v.cleared ? "" : " (the board did not confirm)"}; it stays in test mode.` }, ...l]),
            () => undefined,
          );
        }
      } else if (outcome.status === "proto_mismatch") {
        void client.close();
        setLink({ kind: "problem", text: `This board speaks protocol ${outcome.boardProto}; this IGOR speaks ${outcome.hostProto}. No tests were sent. Use "Install IGOR on my board" below to give it the current firmware.` });
      } else {
        void client.close();
        setLink({ kind: "problem", text: "Nothing on this port answered like IGOR firmware. Check you chose the ESP32's port. If the board does not have IGOR yet, use \"Install IGOR on my board\" below." });
      }
    },
    [chosen],
  );

  const connectBoard = async () => {
    setLog([]);
    setNoPort(false);
    setLink({ kind: "connecting", via: "board" });
    try {
      const port = await requestBoardPort(SIM_BOARD_PROFILE.usb_serial?.usb_ids ?? []);
      const transport = await WebSerialTransport.open(port);
      const client = new BridgeClient(transport);
      finishConnect(client, "board", await client.connect());
    } catch (e) {
      const cancelled = e instanceof DOMException && e.name === "NotFoundError";
      setNoPort(cancelled);
      setLink(cancelled ? { kind: "none" } : { kind: "problem", text: e instanceof LinkError ? linkProblem(e) : "Could not open the port. Another program (a serial monitor, the Arduino IDE) may be using it." });
    }
  };

  const connectSim = async () => {
    setLog([]);
    setLink({ kind: "connecting", via: "sim" });
    setSimPressed(false);
    setSimLed(false);
    const world = emptyWorld();
    if (PINS !== null) {
      world.ties[PINS.led.gpio] = { type: "led" };
      world.ties[PINS.button.gpio] = { type: "switch_to_ground", pressed: false };
    }
    const sim = makeSim !== undefined ? makeSim(world) : new SimFirmware({ world });
    sim.observe((o) => {
      if (o.type === "pin" && PINS !== null && o.pin === PINS.led.gpio) setSimLed(o.driven === 1);
    });
    simRef.current = sim;
    const client = new BridgeClient(sim);
    const connecting = client.connect();
    sim.powerOn();
    try {
      finishConnect(client, "sim", await connecting);
    } catch (e) {
      setLink({ kind: "problem", text: linkProblem(e) });
    }
  };

  const disconnect = async () => {
    await clientRef.current?.close();
    clientRef.current = null;
    apiRef.current = null;
    simRef.current = null;
    setLink({ kind: "none" });
  };

  const act = async (what: (api: CommandApi) => Promise<void>) => {
    const api = apiRef.current;
    if (api === null || busy) return;
    setBusy(true);
    try {
      await what(api);
    } catch (e) {
      say("bad", linkProblem(e));
    } finally {
      setBusy(false);
    }
  };

  /** A test refused because the board is running its project: remember that, so the page offers the way out. */
  const noteMode = (r: Reply<CommandName>): void => {
    if (!r.ok && r.kind === "error" && r.err.code === "E_WRONG_MODE") setBoardMode("run");
  };

  /** The same as Stop on the sheets page: release_all ends run mode and releases every pin. */
  const switchToTest = () =>
    act(async (api) => {
      const out = await stopBoard(api);
      if (out.ok) setBoardMode("test");
      say(out.ok ? "ok" : "bad", out.text);
    });

  const readStatus = () =>
    act(async (api) => {
      const r = await api.hello({});
      if (!r.ok) return say("bad", failure(r));
      const c = r.res.config;
      say("ok", `Board status: ${r.res.mode} mode, up ${(r.res.uptime_ms / 1000).toFixed(1)} s, last reset: ${r.res.reset_reason}. ${c === null ? "No project stored." : `Project stored: ${c.title ?? c.plan_hash}.`}`);
    });

  const blink = () =>
    act(async (api) => {
      if (PINS === null) return;
      say("ok", `Blinking the LED on ${PINS.led.label} (GPIO${PINS.led.gpio}) three times. Watch it.`);
      const r = await api.gpio_pulse({ pin: PINS.led.gpio, active: PINS.led.active, on_ms: 300, off_ms: 300, count: 3 });
      noteMode(r);
      say(r.ok ? "ok" : "bad", r.ok ? `Done: ${r.res.count} blinks sent.` : failure(r));
    });

  const readButton = () =>
    act(async (api) => {
      if (PINS === null) return;
      const r = await api.gpio_read({ pin: PINS.button.gpio, pull: "up" });
      noteMode(r);
      if (!r.ok) return say("bad", failure(r));
      say("ok", r.res.level === 0 ? `Button on ${PINS.button.label}: pressed (the pin reads low).` : `Button on ${PINS.button.label}: not pressed (the pin reads high).`);
    });

  const ready = link.kind === "ready" ? link : null;
  const box = "rounded-xl border border-[#2a322e] bg-[#151a18] p-4";
  const primary = "flex min-h-14 w-full items-center justify-center rounded-lg bg-[#f2b33d] px-5 text-lg font-bold text-[#1a1405] disabled:opacity-40";
  const secondary = "flex min-h-14 w-full items-center justify-center rounded-lg border border-[#3a443f] px-5 text-lg font-semibold text-[#ebe7db] disabled:opacity-40";

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 py-6">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link href="/" className="text-lg font-bold tracking-tight text-[#ebe7db]">IGOR</Link>
        <span className="text-[#5c665f]" aria-hidden>/</span>
        <h1 className="text-lg font-semibold text-[#ebe7db]">Connect a board</h1>
      </header>

      <p className="text-[17px] leading-relaxed text-[#cfcbbf]">
        Link IGOR to your ESP32 over USB, then prove the link with three small actions. No board? Use the simulator: it runs the same code.
      </p>

      <section aria-label="Plan" className={box}>
        <label className="flex flex-col gap-2 text-[16px] text-[#ebe7db]">
          <span className="font-semibold">Plan</span>
          <select className="min-h-12 rounded-lg border border-[#3a443f] bg-[#0f1311] px-3 text-[#ebe7db]" value={planId} onChange={(e) => setPlanId(e.target.value)} disabled={link.kind === "ready" || link.kind === "connecting"}>
            {CONNECT_EXAMPLES.map((e) => (
              <option key={e.id} value={e.id}>{e.title}</option>
            ))}
          </select>
        </label>
        {chosen.ok ? (
          <p className="mt-2 text-sm text-[#9ba39c]">Board settings built from this plan: {chosen.config.devices.length} parts, {chosen.expected.pins.length} pins.</p>
        ) : (
          <ul aria-label="Plan problems" className="mt-2 flex flex-col gap-1 text-[15px] text-[#ffd9d2]">
            {chosen.sentences.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Browser support" className={box}>
        {support === "checking" && <p className="text-[#9ba39c]">Checking this browser…</p>}
        {support === "yes" && <p className="text-[#ebe7db]"><strong className="text-[#f2b33d]">This browser can talk to a board.</strong> Web Serial is available.</p>}
        {support === "phone" && (
          <p className="text-[#ebe7db]"><strong className="text-[#f2b33d]">Phones cannot connect to a board.</strong> Web Serial only works in Chrome or Edge on a computer. You can still try the simulator below.</p>
        )}
        {support === "no" && (
          <p className="text-[#ebe7db]"><strong className="text-[#f2b33d]">This browser cannot talk to a board.</strong> Web Serial needs Chrome or Edge on a computer. Firefox and Safari do not have it. You can still try the simulator below.</p>
        )}
      </section>

      {ready === null && (
        <section aria-label="Connect" className="flex flex-col gap-3">
          <button type="button" className={primary} disabled={support !== "yes" || link.kind === "connecting"} onClick={connectBoard}>
            {link.kind === "connecting" && link.via === "board" ? "Connecting…" : "Connect my board"}
          </button>
          <button type="button" className={secondary} disabled={link.kind === "connecting"} onClick={connectSim}>
            {link.kind === "connecting" && link.via === "sim" ? "Starting the simulator…" : "No board: use the simulator"}
          </button>
          {link.kind === "problem" && (
            <p role="alert" className="rounded-lg border border-[#e5604d] bg-[#2a1714] px-3 py-2.5 text-[15px] leading-snug text-[#ffd9d2]">{link.text}</p>
          )}
          {support === "yes" && (noPort && link.kind === "none" ? <PortHelp /> : <PortHelpToggle />)}
        </section>
      )}

      {ready !== null && (
        <>
          <section aria-label="Board" className={box}>
            <p className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-[#9ba39c]">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#7fd18b]" aria-hidden />
              {ready.via === "sim" ? "Connected to the simulator" : "Connected to your board"}
            </p>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[16px]">
              <dt className="text-[#9ba39c]">Firmware</dt>
              <dd className="font-mono text-[#ebe7db]" style={{ fontFamily: "var(--font-plex-mono), monospace" }}>{ready.firmware}</dd>
              <dt className="text-[#9ba39c]">Protocol</dt>
              <dd className="font-mono text-[#ebe7db]" style={{ fontFamily: "var(--font-plex-mono), monospace" }}>{ready.proto}</dd>
              <dt className="text-[#9ba39c]">Board</dt>
              <dd className="font-mono text-[#ebe7db]" style={{ fontFamily: "var(--font-plex-mono), monospace" }}>{ready.board}</dd>
            </dl>
            <p className="mt-2 text-sm text-[#9ba39c]">
              The board reported these. {reported.boot !== null ? `Its boot message gave ${reported.boot}. ` : "No boot message arrived; IGOR asked it directly. "}
              {reported.stored !== null ? `It holds stored settings: ${reported.stored}.` : "It holds no stored settings."}
            </p>
          </section>

          {boardMode === "run" && (
            <section aria-label="Board is running" className={`${box} flex flex-col gap-3`}>
              <p role="status" className="text-[16px] text-[#ebe7db]">The board is running its project, so the tests below are switched off. Switch it to test mode to use them.</p>
              <button type="button" className={primary} disabled={busy} onClick={switchToTest}>Switch to test mode</button>
            </section>
          )}

          <section aria-label="Prove the link" className="flex flex-col gap-3">
            <button type="button" className={primary} disabled={busy} onClick={readStatus}>Read the board&apos;s status</button>
            <button type="button" className={primary} disabled={busy || PINS === null || boardMode === "run"} onClick={blink}>
              Blink the LED{PINS !== null ? ` on ${PINS.led.label}` : ""}
            </button>
            <button type="button" className={primary} disabled={busy || PINS === null || boardMode === "run"} onClick={readButton}>
              Read the button{PINS !== null ? ` on ${PINS.button.label}` : ""}
            </button>
            <p className="text-sm text-[#9ba39c]">
              These are the pins of the build IGOR planned for &ldquo;{chosen.title}&rdquo;.
            </p>
          </section>

          {ready.via === "sim" && PINS !== null && (
            <section aria-label="Simulated parts" className={`${box} flex items-center gap-4`}>
              <span
                role="img"
                aria-label={simLed ? "Simulated LED is on" : "Simulated LED is off"}
                className={`h-8 w-8 shrink-0 rounded-full border-2 ${simLed ? "border-[#ff8a7a] bg-[#ff5a45] shadow-[0_0_18px_#ff5a45]" : "border-[#5c665f] bg-[#2a1714]"}`}
              />
              <label className="flex flex-1 items-center gap-3 text-[16px] text-[#ebe7db]">
                <input
                  type="checkbox"
                  className="h-6 w-6 accent-[#f2b33d]"
                  checked={simPressed}
                  onChange={(e) => {
                    setSimPressed(e.target.checked);
                    if (e.target.checked) simRef.current?.pressButton(PINS.button.gpio);
                    else simRef.current?.releaseButton(PINS.button.gpio);
                  }}
                />
                Hold the virtual button down
              </label>
            </section>
          )}

          <button type="button" className={secondary} onClick={disconnect}>Disconnect</button>
        </>
      )}

      <FirstContact />

      {ready === null && <InstallPanel supported={support === "yes"} blocked={link.kind === "connecting" ? "Wait for the connection attempt to finish." : null} />}
      {ready !== null && ready.via === "board" && <p className="text-sm text-[#9ba39c]">To install or update IGOR on this board, disconnect first.</p>}

      {log.length > 0 && (
        <section aria-label="Results" aria-live="polite" className="flex flex-col gap-2">
          {log.map((l) => (
            <p key={l.id} className={`rounded-lg border px-3 py-2.5 text-[15px] leading-snug ${l.tone === "ok" ? "border-[#2a322e] bg-[#151a18] text-[#ebe7db]" : "border-[#e5604d] bg-[#2a1714] text-[#ffd9d2]"}`}>
              {l.text}
            </p>
          ))}
        </section>
      )}

    </main>
  );
}
