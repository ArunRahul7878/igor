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
        href="/check"
        className="mt-8 flex min-h-16 items-center justify-center rounded-md bg-[#e8b44a] px-6 text-xl font-bold text-[#14110a]"
      >
        Check a plan
      </Link>
      <p className="mt-6 text-sm text-[#a9aca4]">Yes, master. Bring the plan.</p>
    </main>
  );
}
