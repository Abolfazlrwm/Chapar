// Copyright (c) 2026 Abolfazlrwm
// Prints a fresh VAPID key pair for Chapar 2 Web Push.
//   node scripts/v2/generate-vapid.mjs
// Store the private key with: npx wrangler secret put VAPID_PRIVATE_KEY
import { generateKeyPairSync } from "node:crypto";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = privateKey.export({ format: "jwk" });
const point = Buffer.concat([
  Buffer.from([4]),
  Buffer.from(jwk.x, "base64url"),
  Buffer.from(jwk.y, "base64url"),
]);
console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
console.log(`VAPID_PUBLIC_KEY=${point.toString("base64url")}`);
void publicKey;
