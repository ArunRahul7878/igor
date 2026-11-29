import { defineConfig } from "vitest/config";
import { fastInclude, propertyInclude, shared, testOptions } from "./vitest.shared";

// The whole suite (`npm test`, and `npx vitest run <file>` for any one file).
// Tiers: vitest.fast.config.mts (`npm run test:fast`) and vitest.property.config.mts (`npm run test:property`).
export default defineConfig({
  ...shared,
  test: { ...testOptions, include: [...fastInclude, ...propertyInclude] },
});
