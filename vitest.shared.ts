import { fileURLToPath } from "node:url";

/** Settings every tier shares. */
export const shared = {
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
};

export const testOptions = {
  environment: "node" as const,
  testTimeout: 60_000,
  // Reuse workers across files: each file otherwise pays ~3.7 s of worker startup.
  isolate: false,
  passWithNoTests: true,
};

/** Everything that is not a property test: unit, contract, component, fixtures, hooks, app routes. */
export const fastInclude = [
  "src/**/*.test.ts",
  "scripts/**/*.test.ts",
  "tests/contract/**/*.test.ts",
  "tests/fixtures/**/*.test.ts",
  "tests/component/**/*.test.tsx",
  "tests/hooks/**/*.test.ts",
  "app/**/*.test.{ts,tsx}",
  "power/**/*.test.ts",
];

/** Every property test (fast-check, 500-run floor). */
export const propertyInclude = ["tests/property/**/*.test.ts"];
