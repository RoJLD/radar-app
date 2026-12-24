import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**"],
      reporter: ["text", "json-summary"],
      reportsDirectory: "coverage",
      // The floor: pnpm coverage fails under it. Raise it as the stage moves (brain standards list --applicable).
      thresholds: { lines: 50, functions: 50, branches: 50, statements: 50 },
    },
  },
});
