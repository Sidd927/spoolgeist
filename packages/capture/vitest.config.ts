import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { name: "capture", include: ["src/**/*.test.ts"], environment: "node" },
});
