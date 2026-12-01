import { defineWorkspace } from "vitest/config";

export default defineWorkspace([
  "packages/core/vitest.config.ts",
  "packages/app/vitest.config.ts",
  "packages/capture/vitest.config.ts",
]);
