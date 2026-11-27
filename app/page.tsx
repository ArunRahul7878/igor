import { readdirSync } from "node:fs";
import { join } from "node:path";

// Runs on the server when the page is built. Counts files only; no domain logic.
function countJson(dir: string): number {
  try {
    return readdirSync(join(process.cwd(), "data", dir)).filter((f) =>
      f.endsWith(".json"),
    ).length;
  } catch {
    return 0;
  }
}

export default function Home() {
  const cards = countJson("parts");
  const boards = countJson("boards");

  return (
    <main>
      <h1>IGOR</h1>
      <p>
        Other tools draw the circuit. IGOR makes sure the one on your desk
        works.
      </p>
      <p>
        {cards} part cards, {boards} board profile{boards === 1 ? "" : "s"}
      </p>
    </main>
  );
}
