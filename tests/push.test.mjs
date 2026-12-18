// Copyright (c) 2026 Abolfazlrwm
// End-to-end tests for Web Push: the push service is simulated by
// intercepting the Worker's outbound requests; payloads are decrypted here
// with Node's crypto as an independent check of the Rust implementation.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createECDH, createPublicKey, hkdfSync, createDecipheriv, randomBytes, verify } from "node:crypto";
import { api, clientId, connect, register, startServer, stopServer } from "./harness.mjs";

const captured = [];

async function outbound(request) {
  captured.push({
    url: request.url,
    headers: Object.fromEntries(request.headers),
    body: Buffer.from(await request.arrayBuffer()),
  });
  return new Response(null, { status: request.url.includes("/gone-") ? 410 : 201 });
}

before(() => startServer({ outbound }));
after(stopServer);

let endpointCounter = 0;

function device(prefix = "dev") {
  endpointCounter += 1;
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    ecdh,
    auth,
    endpoint: `https://fcm.googleapis.com/fcm/send/${prefix}-${endpointCounter}`,
    subscription(endpoint = this.endpoint) {
      return {
        endpoint,
        keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") },
      };
    },
  };
}

function decrypt(dev, body) {
  const salt = body.subarray(0, 16);
  const recordSize = body.readUInt32BE(16);
  const idLength = body[20];
  const keyId = body.subarray(21, 21 + idLength);
  const sealed = body.subarray(21 + idLength);
  const shared = dev.ecdh.computeSecret(keyId);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), dev.ecdh.getPublicKey(), keyId]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, dev.auth, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
  assert.equal(recordSize, 4096);
  assert.equal(plain.at(-1), 2, "single-record padding delimiter");
  return JSON.parse(plain.subarray(0, plain.length - 1).toString("utf8"));
}

function verifyVapid(header, publicKey) {
  const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
  assert.ok(match, header);
  const [, jwt, key] = match;
  assert.equal(key, publicKey);
  const [head, claims, signature] = jwt.split(".");
  const point = Buffer.from(key, "base64url");
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: point.subarray(1, 33).toString("base64url"),
    y: point.subarray(33, 65).toString("base64url"),
  };
  const ok = verify(
    "sha256",
    Buffer.from(`${head}.${claims}`),
    { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" },
    Buffer.from(signature, "base64url"),
  );
  assert.ok(ok, "VAPID JWT signature verifies");
  return JSON.parse(Buffer.from(claims, "base64url").toString("utf8"));
}

async function waitForPush(endpoint, from, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = captured.slice(from).find((entry) => entry.url === endpoint);
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`no push to ${endpoint}; saw ${captured.slice(from).map((c) => c.url).join(", ")}`);
}

async function expectNoPush(endpoint, from, waitMs = 600) {
  await new Promise((resolve) => setTimeout(resolve, waitMs));
  assert.equal(captured.slice(from).filter((entry) => entry.url === endpoint).length, 0, `unexpected push to ${endpoint}`);
}

async function send(user, conversationId, text) {
  const res = await api("POST", `/v2/conversations/${conversationId}/messages`, {
    token: user.token,
    body: { client_id: clientId(), text },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

describe("Chapar 2 push notifications", () => {
  test("subscriptions are validated", async () => {
    const user = await register("psub");
    const dev = device();
    const key = await api("GET", "/v2/push/key", { token: user.token });
    assert.equal(key.status, 200);
    assert.equal(Buffer.from(key.body.public_key, "base64url").length, 65);

    const insecure = await api("POST", "/v2/push/subscriptions", {
      token: user.token,
      body: dev.subscription("http://fcm.googleapis.com/fcm/send/x"),
    });
    assert.equal(insecure.status, 400);
    const foreign = await api("POST", "/v2/push/subscriptions", {
      token: user.token,
      body: dev.subscription("https://attacker.example/collect"),
    });
    assert.equal(foreign.status, 400, "only real push services are contacted");
    const badKeys = await api("POST", "/v2/push/subscriptions", {
      token: user.token,
      body: { endpoint: dev.endpoint, keys: { p256dh: "AAAA", auth: "AAAA" } },
    });
    assert.equal(badKeys.status, 400);

    const ok = await api("POST", "/v2/push/subscriptions", { token: user.token, body: dev.subscription() });
    assert.equal(ok.status, 201);
    const again = await api("POST", "/v2/push/subscriptions", { token: user.token, body: dev.subscription() });
    assert.equal(again.body.id, ok.body.id, "re-subscribing the same endpoint is idempotent");
    assert.equal((await api("DELETE", `/v2/push/subscriptions/${ok.body.id}`, { token: user.token })).status, 204);
    assert.equal((await api("DELETE", `/v2/push/subscriptions/${ok.body.id}`, { token: user.token })).status, 404);
  });

  test("offline members get encrypted, signed notifications; online, muted and senders do not", async () => {
    const alice = await register("pal");
    const bob = await register("pbo");
    const publicKey = (await api("GET", "/v2/push/key", { token: bob.token })).body.public_key;
    const bobDevice = device("bob");
    const aliceDevice = device("alice");
    await api("POST", "/v2/push/subscriptions", { token: bob.token, body: bobDevice.subscription() });
    await api("POST", "/v2/push/subscriptions", { token: alice.token, body: aliceDevice.subscription() });
    const chat = await api("POST", "/v2/conversations", {
      token: alice.token,
      body: { kind: "direct", peer_id: bob.account.id },
    });
    const id = chat.body.id;

    // Bob is offline.
    let mark = captured.length;
    const message = await send(alice, id, "سلام باب، خبر داری؟");
    const push = await waitForPush(bobDevice.endpoint, mark);
    assert.equal(push.headers["content-encoding"], "aes128gcm");
    assert.equal(push.headers.ttl, "86400");
    assert.equal(push.headers.topic, id, "newer notifications replace older ones per conversation");
    const claims = verifyVapid(push.headers.authorization, publicKey);
    assert.equal(claims.aud, "https://fcm.googleapis.com");
    assert.equal(claims.sub, "mailto:test@chapar.invalid");
    assert.ok(claims.exp * 1000 > Date.now());
    const payload = decrypt(bobDevice, push.body);
    assert.deepEqual(
      { ...payload, at: undefined },
      {
        type: "message",
        conversation_id: id,
        message_id: message.id,
        seq: message.seq,
        sender_id: alice.account.id,
        preview: "سلام باب، خبر داری؟",
        attachment_kind: null,
        attachment_count: 0,
        at: undefined,
      },
    );
    await expectNoPush(aliceDevice.endpoint, mark, 100);

    // Online: delivered over the socket instead.
    const live = await connect(bob.token);
    await live.waitFor((frame) => frame.type === "hello", "hello");
    mark = captured.length;
    await send(alice, id, "آنلاینی؟");
    await expectNoPush(bobDevice.endpoint, mark);
    live.close();
    await new Promise((resolve) => setTimeout(resolve, 200));

    // Muted conversations stay silent until unmuted.
    const muted = await api("POST", `/v2/conversations/${id}/mute`, {
      token: bob.token,
      body: { until: Date.now() + 3_600_000 },
    });
    assert.equal(muted.status, 200);
    assert.ok(muted.body.muted_until > Date.now());
    mark = captured.length;
    await send(alice, id, "بی‌صدا");
    await expectNoPush(bobDevice.endpoint, mark);
    const past = await api("POST", `/v2/conversations/${id}/mute`, { token: bob.token, body: { until: 1 } });
    assert.equal(past.status, 400);
    const unmuted = await api("POST", `/v2/conversations/${id}/mute`, { token: bob.token, body: { until: null } });
    assert.equal(unmuted.body.muted_until, null);

    // Privacy: hide message text in notifications.
    const settings = await api("PATCH", "/v2/me/settings", { token: bob.token, body: { push_previews: false } });
    assert.deepEqual(settings.body, { push_previews: false });
    mark = captured.length;
    await send(alice, id, "متن خصوصی");
    const hidden = decrypt(bobDevice, (await waitForPush(bobDevice.endpoint, mark)).body);
    assert.equal(hidden.preview, null);
  });

  test("expired subscriptions and ended sessions stop receiving pushes", async () => {
    const alice = await register("pga");
    const bob = await register("pgb");
    const chat = await api("POST", "/v2/conversations", {
      token: alice.token,
      body: { kind: "direct", peer_id: bob.account.id },
    });
    const gone = device("gone");
    await api("POST", "/v2/push/subscriptions", { token: bob.token, body: gone.subscription() });
    let mark = captured.length;
    await send(alice, chat.body.id, "اول");
    await waitForPush(gone.endpoint, mark);
    // The push service answered 410 Gone, so the subscription is removed.
    await new Promise((resolve) => setTimeout(resolve, 300));
    mark = captured.length;
    await send(alice, chat.body.id, "دوم");
    await expectNoPush(gone.endpoint, mark);

    const phone = device("phone");
    await api("POST", "/v2/push/subscriptions", { token: bob.token, body: phone.subscription() });
    assert.equal((await api("DELETE", "/v2/sessions/current", { token: bob.token })).status, 204);
    mark = captured.length;
    await send(alice, chat.body.id, "بعد از خروج");
    await expectNoPush(phone.endpoint, mark);
  });
});
