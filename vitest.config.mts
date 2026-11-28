import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "tests/property/**/*.test.ts", "tests/contract/**/*.test.ts"],
    testTimeout: 60_000,
    passWithNoTests: true,
  },
});
