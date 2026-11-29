import { defineConfig } from "vitest/config";
import { fastInclude, shared, testOptions } from "./vitest.shared";

export default defineConfig({ ...shared, test: { ...testOptions, include: fastInclude } });
