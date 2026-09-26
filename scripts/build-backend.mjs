import { build } from "esbuild";
await build({
  entryPoints: ["apps/backend/src/main.ts"],
  outfile: "apps/backend/dist/main.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: true,
});
