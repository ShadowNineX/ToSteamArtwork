import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  outDir: "dist",
  clean: true,
  platform: "node",
  format: "esm",
  fixedExtension: true,
  dts: false,
  sourcemap: true,
  banner: "#!/usr/bin/env bun",
});
