// Copyright (c) 2026 Abolfazlrwm
// Enables Cloudflare Realtime TURN for calls behind strict networks.
//
//   npm run turn -- <TURN key id> <TURN key API token>
//
// Create the key in the Cloudflare dashboard: Realtime -> TURN Server -> Create.
// The script checks that the key works, then stores it as Worker secrets
// (TURN_KEY_ID, TURN_KEY_API_TOKEN). The server hands out credentials that
// expire after one day, so the key itself never reaches the apps.
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const serverDir = join(dirname(fileURLToPath(import.meta.url)), "..", "crates", "server");
const [keyId, token] = process.argv.slice(2).map((value) => value?.trim());
if (!keyId || !token) {
  console.error("usage: npm run turn -- <TURN key id> <TURN key API token>");
  process.exit(2);
}

const response = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`, {
  method: "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  body: JSON.stringify({ ttl: 300 }),
});
if (!response.ok) {
  console.error(`Cloudflare rejected the key (HTTP ${response.status}): ${await response.text()}`);
  process.exit(1);
}
const { iceServers } = await response.json();
const relays = [iceServers].flat().filter((server) => server?.username);
console.log(`Key works: ${relays.flatMap((server) => [server.urls].flat()).length} relay addresses.`);

const npx = process.platform === "win32" ? "npx.cmd" : "npx";
for (const [name, value] of [["TURN_KEY_ID", keyId], ["TURN_KEY_API_TOKEN", token]]) {
  execFileSync(npx, ["wrangler", "secret", "put", name], {
    cwd: serverDir,
    input: `${value}\n`,
    stdio: ["pipe", "inherit", "inherit"],
    shell: process.platform === "win32",
  });
}
console.log("TURN is enabled. New calls use the relay automatically; no app update is needed.");
