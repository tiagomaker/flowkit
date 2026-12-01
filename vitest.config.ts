import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (path: string) => fileURLToPath(new URL(`./src/${path}`, import.meta.url));

export default defineConfig({
  resolve: {
    // Templates import the published package name; tests run them against the source.
    alias: [
      { find: /^wa-flowkit\/endpoint$/, replacement: src("endpoint/index.ts") },
      { find: /^wa-flowkit\/graph$/, replacement: src("graph/index.ts") },
      { find: /^wa-flowkit$/, replacement: src("index.ts") },
    ],
  },
  test: {
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/cli/main.ts"],
      reporter: ["text", "lcov"],
    },
  },
});
