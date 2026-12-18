// Copyright (c) 2026 Abolfazlrwm
// Builds the Chapar web client into web/dist.
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(repo, "web");
const { version } = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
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
  define: { __APP_VERSION__: JSON.stringify(version) },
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
