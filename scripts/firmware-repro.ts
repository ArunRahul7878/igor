/**
 * Reproducibility check for the firmware images (spec firmware-and-bridge task 8.1):
 * clone the repository twice into fresh temporary folders, run `npm run firmware:build`
 * in each, and compare the SHA-256 of every image. Exits 1 when any image differs and
 * prints where.
 *
 *   npm run firmware:repro            (clones HEAD of this checkout)
 *
 * The clones share this checkout's node_modules (a symlink) and the PlatformIO packages in
 * ~/.platformio; nothing is downloaded. The temporary folders are removed afterwards.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(__dirname, "..");

interface Image { path: string; sha256: string; bytes: Uint8Array }

function buildIn(dir: string): Image[] {
  execFileSync("git", ["clone", "--quiet", "--no-hardlinks", ROOT, dir], { stdio: "inherit" });
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  execFileSync("npm", ["run", "--silent", "firmware:build"], { cwd: dir, stdio: "inherit" });
  const manifest = JSON.parse(readFileSync(join(dir, "public/firmware/manifest.json"), "utf8")) as { files: { path: string }[] };
  return manifest.files.map((f) => {
    const bytes = new Uint8Array(readFileSync(join(dir, "public/firmware", f.path)));
    return { path: f.path, bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
  });
}

function firstDifferences(a: Uint8Array, b: Uint8Array, max = 8): string {
  const out: number[] = [];
  for (let i = 0; i < Math.max(a.length, b.length) && out.length < max; i++) if (a[i] !== b[i]) out.push(i);
  return out.map((i) => `0x${i.toString(16)}`).join(", ");
}

function main(): void {
  const dirs = [mkdtempSync(join(tmpdir(), "igor-repro-a-")), mkdtempSync(join(tmpdir(), "igor-repro-b-"))];
  try {
    const [a, b] = dirs.map((d) => buildIn(join(d, "igor"))) as [Image[], Image[]];
    let same = true;
    for (const x of a) {
      const y = b.find((i) => i.path === x.path);
      if (y === undefined || y.sha256 !== x.sha256) {
        same = false;
        console.log(`DIFFERS ${x.path}: ${x.sha256} vs ${y?.sha256 ?? "missing"}; first differing offsets ${y ? firstDifferences(x.bytes, y.bytes) : "-"}`);
      } else console.log(`same    ${x.path} ${x.sha256}`);
    }
    const committed = JSON.parse(readFileSync(join(ROOT, "public/firmware/manifest.json"), "utf8")) as { files: { path: string; sha256: string }[] };
    for (const f of committed.files) {
      const x = a.find((i) => i.path === f.path);
      console.log(`${x?.sha256 === f.sha256 ? "matches" : "NOT    "} the committed manifest: ${f.path}`);
    }
    process.exitCode = same ? 0 : 1;
  } finally {
    for (const d of dirs) if (existsSync(d)) rmSync(d, { recursive: true, force: true });
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(__filename)) main();
