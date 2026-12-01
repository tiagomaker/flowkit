import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "endpoint/index": "src/endpoint/index.ts",
    "graph/index": "src/graph/index.ts",
    "cli/main": "src/cli/main.ts",
  },
  format: ["esm"],
  target: "node22",
  platform: "node",
  dts: { entry: ["src/index.ts", "src/endpoint/index.ts", "src/graph/index.ts"] },
  sourcemap: true,
  clean: true,
  splitting: true,
  treeshake: true,
});
