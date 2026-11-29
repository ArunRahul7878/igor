import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-4 py-12">
      <h1 className="text-5xl font-bold tracking-tight">IGOR</h1>
      <p className="mt-6 text-xl leading-relaxed">
        IGOR checks an AI-written wiring plan for your ESP32 against real part data, and tells
        you what will fail before you touch a wire. Rules decide; the AI only reads and talks.
      </p>
      <Link
        href="/build/preview?demo=judge"
        className="mt-8 flex min-h-16 items-center justify-center rounded-md bg-[#e8b44a] px-6 text-xl font-bold text-[#14110a]"
      >
        30-second demo
      </Link>
      <p className="mt-2 text-sm text-[#a9aca4]">
        No hardware needed: a meter check catches a wiring mistake before power, you fix it, it comes alive.
      </p>
      <Link
        href="/build/preview"
        className="mt-4 flex min-h-14 items-center justify-center rounded-md border border-[#e8b44a] px-6 text-lg font-semibold text-[#e8b44a]"
      >
        See a guided build
      </Link>
      <p className="mt-2 text-sm text-[#a9aca4]">
        Blink + button on an ESP32, one wire at a time, with a meter check before power.
      </p>
      <Link
        href="/check"
        className="mt-4 flex min-h-14 items-center justify-center rounded-md border border-[#e8b44a] px-6 text-lg font-semibold text-[#e8b44a]"
      >
        Check a plan
      </Link>
      <Link
        href="/connect"
        className="mt-4 flex min-h-12 items-center justify-center rounded-md border border-[#5c665f] px-6 text-base font-semibold text-[#cfcbbf]"
      >
        Connect a board
      </Link>
      <p className="mt-2 text-sm text-[#a9aca4]">
        Link IGOR to your ESP32 over USB, or try the link with the simulator.
      </p>
      <p className="mt-6 text-sm text-[#a9aca4]">Yes, master. Bring the plan.</p>
    </main>
  );
}
