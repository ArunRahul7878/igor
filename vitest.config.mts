import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: [
      "src/**/*.test.ts",
      "scripts/**/*.test.ts",
      "tests/property/**/*.test.ts",
      "tests/contract/**/*.test.ts",
      "tests/fixtures/**/*.test.ts",
      "tests/component/**/*.test.tsx",
      "tests/hooks/**/*.test.ts",
      "app/api/**/*.test.ts",
      "scripts/**/*.test.ts",
      "power/**/*.test.ts",
    ],
    testTimeout: 60_000,
    // Reuse workers across files: each file otherwise pays ~3.7 s of worker startup.
    isolate: false,
    passWithNoTests: true,
  },
});
