// Copyright (c) 2026 Abolfazlrwm
// Builds the Chapar 2 web client into web/dist.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web");
const dist = join(root, "dist");
const watch = process.argv.includes("--dev");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(root, "public"), dist, { recursive: true });

const common = {
  bundle: true,
  minify: !watch,
  sourcemap: watch ? "inline" : false,
  target: ["es2022"],
  legalComments: "none",
  charset: "utf8",
  logLevel: "info",
};
await build({
  ...common,
  entryPoints: [join(root, "src", "main.tsx")],
  outfile: join(dist, "app.js"),
  format: "esm",
  jsx: "automatic",
  jsxImportSource: "preact",
});
await build({ ...common, entryPoints: [join(root, "src", "sw.ts")], outfile: join(dist, "sw.js"), format: "iife" });
