import { build } from "esbuild";
await build({
  entryPoints: [
    "apps/backend/src/main.ts",
    "apps/backend/src/decision-smoke.ts",
    "apps/backend/src/browser-smoke.ts",
    "apps/backend/src/alhind-extract.ts",
    "apps/backend/src/flycreative-inspect.ts",
  ],
  outdir: "apps/backend/dist",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  // Playwright resolves its browser/protocol assets at runtime and must remain
  // next to the Node bundle rather than being flattened by esbuild.
  external: ["playwright"],
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: true,
});
