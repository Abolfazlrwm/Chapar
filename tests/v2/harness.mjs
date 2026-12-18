// Copyright (c) 2026 Abolfazlrwm
// Shared harness for the Chapar 2 end-to-end tests: boots the real
// WebAssembly build in Miniflare with local D1 and Durable Objects.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

export const SIGNING_KEY = "test-signing-key-0123456789abcdef0123456789";
export const ADMIN_USERNAME = "rootadmin";
/** Fixed VAPID private key (base64url, 32 bytes) for tests. */
export const VAPID_PRIVATE_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1)).toString("base64url");
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const serverDir = join(root, "crates", "server");
const buildDir = join(serverDir, "build");
export const BASE = "http://chapar.test";

export let mf;
/** Set when started with `{ http: true }`. */
export let serverUrl;

async function applyMigrations() {
  const db = await mf.getD1Database("DB");
  const migrationsDir = join(serverDir, "migrations");
  for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
    const sql = readFileSync(join(migrationsDir, file), "utf8")
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    for (const statement of sql.split(";").map((part) => part.trim()).filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
}

export async function startServer(options = {}) {
  const entry = join(buildDir, "index.js");
  if (!existsSync(entry)) {
    throw new Error("Missing crates/server/build/index.js — run `npm run build:v2` first");
  }
  mf = new Miniflare(convertV4MiniflareOptions({
    modulesRoot: buildDir,
    modules: [
      { type: "ESModule", path: entry },
      { type: "CompiledWasm", path: join(buildDir, "index_bg.wasm") },
    ],
    compatibilityDate: "2026-10-01",
    d1Databases: { DB: "chapar-v2-test" },
    bindings: {
      MEDIA_SIGNING_KEY: SIGNING_KEY,
      VAPID_PRIVATE_KEY,
      VAPID_SUBJECT: "mailto:test@chapar.invalid",
      ADMIN_USERNAMES: ADMIN_USERNAME,
    },
    ...(typeof options.outbound === "function" ? { outboundService: options.outbound } : {}),
    ...(options.http ? { host: "127.0.0.1", port: 0 } : {}),
    durableObjects: {
      CONVERSATION: { className: "Conversation", useSQLite: true },
      INBOX: { className: "Inbox", useSQLite: true },
      MEDIA: { className: "MediaStore", useSQLite: true },
    },
  }));
  serverUrl = await mf.ready;
  await applyMigrations();
  return serverUrl;
}

export async function stopServer() {
  await mf?.dispose();
}

// ---------- helpers ----------

export async function api(method, path, { token, body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (token) init.headers.authorization = `Bearer ${token}`;
  if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const response = await mf.dispatchFetch(`${BASE}${path}`, init);
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
}

let counter = 0;
export function uniqueName(prefix) {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter}`.toLowerCase().slice(0, 32);
}

export function clientId() {
  return `c-${crypto.randomUUID()}`;
}

export async function register(prefix, displayName = prefix) {
  const username = uniqueName(prefix);
  const res = await api("POST", "/v2/accounts", {
    body: { username, display_name: displayName, password: "correct horse battery", device_name: "test" },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { ...res.body, username, password: "correct horse battery" };
}

/** Opens the live stream and collects frames. */
export async function connect(token, since) {
  const query = since === undefined ? "" : `?since=${since}`;
  const response = await mf.dispatchFetch(`${BASE}/v2/live${query}`, {
    headers: { upgrade: "websocket", "sec-websocket-protocol": `chapar.v2, ${token}` },
  });
  assert.equal(response.status, 101);
  assert.equal(response.headers.get("sec-websocket-protocol"), "chapar.v2");
  const socket = response.webSocket;
  const frames = [];
  const waiters = [];
  let closed = null;
  socket.addEventListener("message", (event) => {
    if (event.data === "pong") {
      frames.push({ type: "pong" });
    } else {
      frames.push(JSON.parse(event.data));
    }
    for (const waiter of [...waiters]) waiter();
  });
  socket.addEventListener("close", (event) => {
    closed = { code: event.code, reason: event.reason };
    for (const waiter of [...waiters]) waiter();
  });
  socket.accept();

  async function waitFor(predicate, label, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = frames.find(predicate);
      if (found) return found;
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for ${label}; frames: ${JSON.stringify(frames)}`);
      }
      await new Promise((resolve) => {
        waiters.push(resolve);
        setTimeout(resolve, 50);
      });
      waiters.length = 0;
    }
  }

  return {
    frames,
    socket,
    waitFor,
    get closed() {
      return closed;
    },
    async waitForClose(timeoutMs = 5000) {
      const deadline = Date.now() + timeoutMs;
      while (!closed && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
      return closed;
    },
    close() {
      try {
        socket.close(1000, "done");
      } catch {}
    },
  };
}

export const isEvent = (type, extra = () => true) => (frame) =>
  frame.type === "event" && frame.event.type === type && extra(frame.event);

