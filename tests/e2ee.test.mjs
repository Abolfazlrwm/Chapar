// Copyright (c) 2026 Abolfazlrwm
// Unit tests for the client-side end-to-end encryption (web/src/e2ee.ts),
// run in Node with its built-in Web Crypto and small in-memory stand-ins for
// IndexedDB, localStorage and the HTTP API.
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let e2ee;

/** Minimal asynchronous IndexedDB: one database per simulated device. */
function memoryIndexedDB() {
  const stores = new Map();
  const request = (run) => {
    const req = {};
    queueMicrotask(() => {
      try {
        req.result = run();
        req.onsuccess?.();
      } catch (error) {
        req.error = error;
        req.onerror?.();
      }
    });
    return req;
  };
  return {
    open() {
      const req = {};
      queueMicrotask(() => {
        req.result = {
          createObjectStore: (name) => stores.set(name, new Map()),
          transaction: (name) => ({
            objectStore: () => {
              const store = stores.get(name);
              return {
                get: (key) => request(() => store.get(key)),
                put: (value, key) => request(() => store.set(key, value) && key),
                delete: (key) => request(() => store.delete(key) && undefined),
              };
            },
          }),
          close() {},
        };
        if (!stores.size) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

/** Shared key directory standing in for PUT /v2/keys and GET /v2/keys/{id}. */
class Directory {
  keys = new Map();
  api(accountId, token = randomBytes(16).toString("hex")) {
    return {
      token,
      url: (path) => `https://chapar.test${path}`,
      registerKey: async (public_key) => {
        const list = this.keys.get(accountId) ?? [];
        if (!list.some((key) => key.public_key === public_key)) {
          list.unshift({ public_key, active: true, created_at: Date.now(), updated_at: Date.now() });
        }
        this.keys.set(accountId, list);
        return list[0];
      },
      deviceKeys: async (id) => structuredClone(this.keys.get(id) ?? []),
    };
  }
  deactivate(accountId, publicKey) {
    for (const key of this.keys.get(accountId) ?? []) if (key.public_key === publicKey) key.active = false;
  }
}

/** A signed-in device: its own key storage and an E2ee engine. */
async function device(directory, accountId) {
  globalThis.indexedDB = memoryIndexedDB();
  const engine = new e2ee.E2ee(directory.api(accountId), accountId);
  const identity = await engine.identity();
  await engine.register();
  return { engine, identity };
}

before(async () => {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  };
  const bundle = await build({
    entryPoints: [join(root, "web", "src", "e2ee.ts")],
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
    logLevel: "silent",
  });
  const file = join(mkdtempSync(join(tmpdir(), "chapar-e2ee-")), "e2ee.mjs");
  writeFileSync(file, bundle.outputFiles[0].text);
  e2ee = await import(pathToFileURL(file).href);
});

describe("end-to-end encryption", () => {
  const conversation = "01JCONVERSATION00000000000";

  test("both people and all their devices can read; others cannot", async () => {
    const directory = new Directory();
    const alice = await device(directory, "alice");
    const bob = await device(directory, "bob");
    const bobPhone = await device(directory, "bob");
    const payload = {
      t: "سلام، این پیام محرمانه است 🔒",
      a: [{ id: "M1", kind: "photo", name: "a.jpg", mime: "image/jpeg", size: 9, width: 1, height: 1, duration_ms: null, thumbnail: null, secret: { key: "k", iv: "i" } }],
    };
    const envelope = await alice.engine.encrypt(conversation, "bob", "c1", payload);
    assert.ok(!envelope.includes("سلام"), "plaintext must not leak");
    const wrapped = Object.keys(JSON.parse(envelope).k);
    assert.equal(wrapped.length, 3, "alice + two devices of bob");

    assert.deepEqual(await bob.engine.decrypt(conversation, "alice", "c1", envelope), payload);
    assert.deepEqual(await bobPhone.engine.decrypt(conversation, "alice", "c1", envelope), payload);
    assert.deepEqual(await alice.engine.decrypt(conversation, "alice", "c1", envelope), payload);

    const eve = await device(directory, "eve");
    await assert.rejects(eve.engine.decrypt(conversation, "alice", "c1", envelope), (error) => error.reason === "not-for-device");
  });

  test("ciphertext is bound to conversation, sender and message", async () => {
    const directory = new Directory();
    const alice = await device(directory, "alice");
    const bob = await device(directory, "bob");
    const envelope = await alice.engine.encrypt(conversation, "bob", "c2", { t: "hi" });
    const invalid = (error) => error.reason === "invalid" || error.reason === "unknown-sender";
    await assert.rejects(bob.engine.decrypt("01JOTHERCONVERSATION000000", "alice", "c2", envelope), invalid);
    await assert.rejects(bob.engine.decrypt(conversation, "alice", "c3", envelope), invalid);
    await assert.rejects(bob.engine.decrypt(conversation, "bob", "c2", envelope), invalid);
    const tampered = JSON.parse(envelope);
    tampered.c = tampered.c.slice(0, -2) + (tampered.c.endsWith("AA") ? "BB" : "AA");
    await assert.rejects(bob.engine.decrypt(conversation, "alice", "c2", JSON.stringify(tampered)), invalid);
    await assert.rejects(bob.engine.decrypt(conversation, "alice", "c2", "{nope"), invalid);
  });

  test("new devices cannot read older messages; ended sessions get no new ones", async () => {
    const directory = new Directory();
    const alice = await device(directory, "alice");
    const bob = await device(directory, "bob");
    const before = await alice.engine.encrypt(conversation, "bob", "c4", { t: "old" });
    const bobLaptop = await device(directory, "bob");
    await assert.rejects(bobLaptop.engine.decrypt(conversation, "alice", "c4", before), (error) => error.reason === "not-for-device");

    directory.deactivate("bob", bob.identity.publicKey);
    const after = await alice.engine.encrypt(conversation, "bob", "c5", { t: "new" });
    assert.deepEqual(await bobLaptop.engine.decrypt(conversation, "alice", "c5", after), { t: "new" });
    await assert.rejects(bob.engine.decrypt(conversation, "alice", "c5", after), (error) => error.reason === "not-for-device");
    // Messages sent before the session ended stay readable by the recipient.
    assert.deepEqual(await bob.engine.decrypt(conversation, "alice", "c4", before), { t: "old" });
  });

  test("refuses to send when the other person has no device key", async () => {
    const directory = new Directory();
    const alice = await device(directory, "alice");
    assert.equal(await alice.engine.canReceive("carol"), false);
    await assert.rejects(alice.engine.encrypt(conversation, "carol", "c6", { t: "x" }), (error) => error.reason === "no-peer-device");
  });

  test("safety codes match on both sides and change with new devices", async () => {
    const directory = new Directory();
    const alice = await device(directory, "alice");
    const bob = await device(directory, "bob");
    const fromAlice = await alice.engine.safetyCode("bob");
    assert.match(fromAlice, /^\d{60}$/);
    assert.equal(await bob.engine.safetyCode("alice"), fromAlice);
    await device(directory, "bob");
    assert.notEqual(await alice.engine.safetyCode("bob"), fromAlice);
  });

  test("files are encrypted per server chunk and restored exactly", async () => {
    for (const size of [0, 1, e2ee.PLAIN_CHUNK, e2ee.PLAIN_CHUNK + 1, 3 * e2ee.CHUNK_BYTES + 12345]) {
      const plain = randomBytes(size);
      const cipher = await e2ee.fileCipher(new Blob([plain]));
      const encryptedSize = e2ee.encryptedSize(size);
      const chunks = Math.max(1, Math.ceil(encryptedSize / e2ee.CHUNK_BYTES));
      const parts = [];
      for (let index = 0; index < chunks; index += 1) parts.push(await cipher.chunk(index));
      const sealed = await new Blob(parts).arrayBuffer();
      assert.equal(sealed.byteLength, encryptedSize, `size ${size}`);
      assert.ok(parts.slice(0, -1).every((part) => part.size === e2ee.CHUNK_BYTES), "full chunks match the server chunk size");
      const opened = await e2ee.decryptFile(sealed, cipher.secret, "application/octet-stream");
      assert.ok(Buffer.from(await opened.arrayBuffer()).equals(plain), `round trip ${size}`);
    }
    const cipher = await e2ee.fileCipher(new Blob([randomBytes(100)]));
    const sealed = new Uint8Array(await (await cipher.chunk(0)).arrayBuffer());
    sealed[5] ^= 1;
    await assert.rejects(e2ee.decryptFile(sealed.buffer, cipher.secret, "x/y"));
  });
});
