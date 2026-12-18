// Copyright (c) 2026 Abolfazlrwm
// One-command deployment of Chapar 2 to Cloudflare (free plan).
//
//   node scripts/v2/deploy.mjs [--name chapar] [--admin alice,bob] [--dry-run]
//
// Needs Node, Rust with the wasm32 target and worker-build, plus a logged-in
// wrangler (or CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID in CI).
// Steps: find or create the D1 database, apply migrations, build the web
// client, deploy the Worker, and create any missing secrets.
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const serverDir = join(root, "crates", "server");
const configPath = join(serverDir, "wrangler.toml");
const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : fallback;
};
const dryRun = argv.includes("--dry-run");
const database = option("name", "chapar-v2");
const admins = option("admin", process.env.CHAPAR_ADMINS ?? "");
const npx = process.platform === "win32" ? "npx.cmd" : "npx";

function run(args, { cwd = serverDir, input, capture = true } = {}) {
  const shown = `npx ${args.join(" ")}`;
  if (dryRun) {
    console.log(`[dry-run] ${shown}`);
    return "";
  }
  console.log(`> ${shown}`);
  return execFileSync(npx, args, {
    cwd,
    input,
    encoding: "utf8",
    stdio: capture ? ["pipe", "pipe", "inherit"] : ["pipe", "inherit", "inherit"],
    env: { ...process.env, CI: "1" },
    shell: process.platform === "win32",
    maxBuffer: 64 * 1024 * 1024,
  });
}

function step(title) {
  console.log(`\n== ${title}`);
}

step("Cloudflare account");
run(["wrangler", "whoami"], { capture: false });

step(`D1 database "${database}"`);
let databaseId = "";
if (!dryRun) {
  const list = JSON.parse(run(["wrangler", "d1", "list", "--json"]) || "[]");
  databaseId = list.find((db) => db.name === database)?.uuid ?? "";
  if (!databaseId) {
    const created = run(["wrangler", "d1", "create", database]);
    databaseId = /"?database_id"?\s*[:=]\s*"([0-9a-f-]{36})"/.exec(created)?.[1] ?? "";
    if (!databaseId) throw new Error(`could not read the new database id:\n${created}`);
  }
  const config = readFileSync(configPath, "utf8")
    .replace(/database_name = ".*"/, `database_name = "${database}"`)
    .replace(/database_id = ".*"/, `database_id = "${databaseId}"`);
  writeFileSync(configPath, config);
  console.log(`database id: ${databaseId}`);
}
run(["wrangler", "d1", "migrations", "apply", database, "--remote"], { capture: false });

step("Web client");
if (dryRun) console.log("[dry-run] npm run build:web");
else execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build:web"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });

step("Worker");
const deployed = run(["wrangler", "deploy"]);
const url = /https:\/\/[^\s]+\.workers\.dev/.exec(deployed)?.[0];
if (deployed) console.log(deployed.trim().split("\n").slice(-6).join("\n"));

step("Secrets");
const existing = new Set(dryRun ? [] : JSON.parse(run(["wrangler", "secret", "list", "--format", "json"]) || "[]").map((s) => s.name));
function secret(name, value) {
  if (existing.has(name) && name !== "ADMIN_USERNAMES") {
    console.log(`${name}: already set`);
    return;
  }
  run(["wrangler", "secret", "put", name], { input: `${value}\n` });
}
secret("MEDIA_SIGNING_KEY", randomBytes(36).toString("base64url"));
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
secret("VAPID_PRIVATE_KEY", privateKey.export({ format: "jwk" }).d);
if (admins) secret("ADMIN_USERNAMES", admins);

console.log(`\nDone.${url ? ` Chapar is live at ${url}` : ""}`);
console.log("Register the administrator account (the username given with --admin) first.");
