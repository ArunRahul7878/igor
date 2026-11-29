/**
 * Spec firmware-and-bridge task 2.5: after the pure `sha256Hex` reuse, the
 * manifest still hashes the committed images exactly as Node's crypto does.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseManifest, sha256Hex } from "./firmware-manifest";
import { sha256Hex as pureSha256Hex } from "./sha256";

const DIR = resolve(__dirname, "../../public/firmware");

describe("firmware manifest hashing", () => {
  const parsed = parseManifest(JSON.parse(readFileSync(resolve(DIR, "manifest.json"), "utf8")));
  it("parses", () => expect(parsed.ok).toBe(true));
  it("every committed image hashes to its manifest entry with the pure SHA-256", async () => {
    if (!parsed.ok) return;
    for (const f of parsed.manifest.files) {
      const bytes = new Uint8Array(readFileSync(resolve(DIR, f.path)));
      const viaManifest = await sha256Hex(bytes);
      expect(viaManifest).toBe(f.sha256);
      expect(pureSha256Hex(bytes)).toBe(createHash("sha256").update(bytes).digest("hex"));
    }
  });
});
