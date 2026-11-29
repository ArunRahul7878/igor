import { defineConfig } from "vitest/config";
import { propertyInclude, shared, testOptions } from "./vitest.shared";

export default defineConfig({ ...shared, test: { ...testOptions, include: propertyInclude } });
