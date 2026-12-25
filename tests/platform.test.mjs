// Copyright (c) 2026 Abolfazlrwm
// End-to-end tests for channels, call signalling, bots and the updates API,
// stories and administration.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { ADMIN_USERNAME, BASE, api, clientId, connect, isEvent, mf, register, startServer, stopServer } from "./harness.mjs";

before(startServer);
after(stopServer);

async function upload(token, name, mime, bytes = randomBytes(1500)) {
  const created = await api("POST", "/v2/media", { token, body: { name, mime, size: bytes.length } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const put = await mf.dispatchFetch(`${BASE}/v2/media/${created.body.id}/chunks/0`, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}` },
    body: bytes,
  });
  assert.equal(put.status, 200);
  const done = await api("POST", `/v2/media/${created.body.id}/complete`, { token });
  return done.body;
}

async function direct(a, b) {
  return (await api("POST", "/v2/conversations", { token: a.token, body: { kind: "direct", peer_id: b.account.id } })).body.id;
}

describe("Chapar 2 platform", () => {
  test("public channels: only admins post, anyone can find and join", async () => {
    const owner = await register("chown");
    const reader = await register("chrd");
    const handle = `news${Date.now().toString(36)}`.slice(0, 20);
    const channel = await api("POST", "/v2/conversations", {
      token: owner.token,
      body: { kind: "channel", title: "اخبار چاپار", handle: `#${handle}`, description: "تازه‌ها" },
    });
    assert.equal(channel.status, 201, JSON.stringify(channel.body));
    assert.equal(channel.body.kind, "channel");
    assert.equal(channel.body.handle, handle);
    assert.equal(channel.body.description, "تازه‌ها");
    const taken = await api("POST", "/v2/conversations", { token: reader.token, body: { kind: "channel", title: "x", handle } });
    assert.equal(taken.status, 409);

    const found = await api("GET", `/v2/channels/search?q=%23${handle.slice(0, 5)}`, { token: reader.token });
    assert.ok(found.body.some((c) => c.handle === handle && c.members === 1));
    const joined = await api("POST", `/v2/channels/${handle}/join`, { token: reader.token });
    assert.equal(joined.status, 201);
    assert.equal(joined.body.role, "member");
    assert.equal((await api("POST", `/v2/channels/${handle}/join`, { token: reader.token })).status, 200);
    assert.equal((await api("POST", "/v2/channels/nochannelhere/join", { token: reader.token })).status, 404);

    const live = await connect(reader.token);
    const denied = await api("POST", `/v2/conversations/${channel.body.id}/messages`, {
      token: reader.token,
      body: { client_id: clientId(), text: "من هم بنویسم؟" },
    });
    assert.equal(denied.status, 403);
    const post = await api("POST", `/v2/conversations/${channel.body.id}/messages`, {
      token: owner.token,
      body: { client_id: clientId(), text: "نسخهٔ ۲ منتشر شد" },
    });
    assert.equal(post.status, 201);
    await live.waitFor(isEvent("message.new", (e) => e.message.id === post.body.id), "channel post");
    assert.equal((await api("POST", `/v2/conversations/${channel.body.id}/signal`, { token: owner.token, body: { kind: "ring" } })).status, 400);
    assert.equal((await api("DELETE", `/v2/conversations/${channel.body.id}/members/me`, { token: reader.token })).status, 204);
    live.close();
  });

  test("call signalling is relayed live and never buffered", async () => {
    const alice = await register("cla");
    const bob = await register("clb");
    const eve = await register("cle");
    const id = await direct(alice, bob);
    const config = await api("GET", "/v2/calls/config", { token: alice.token });
    assert.ok(config.body.ice_servers[0].urls.some((url) => url.startsWith("stun:")));

    const bobLive = await connect(bob.token);
    await bobLive.waitFor((f) => f.type === "hello", "hello");
    const ring = await api("POST", `/v2/conversations/${id}/signal`, { token: alice.token, body: { kind: "ring", data: { video: true } } });
    assert.equal(ring.status, 200);
    assert.equal(ring.body.count, 1);
    const ringing = await bobLive.waitFor(isEvent("call.signal", (e) => e.kind === "ring"), "ring");
    assert.equal(ringing.seq, undefined, "signals are ephemeral");
    assert.equal(ringing.event.from, alice.account.id);
    assert.deepEqual(ringing.event.data, { video: true });

    const offer = { type: "offer", sdp: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n" };
    await api("POST", `/v2/conversations/${id}/signal`, { token: alice.token, body: { to: bob.account.id, kind: "offer", data: offer } });
    const got = await bobLive.waitFor(isEvent("call.signal", (e) => e.kind === "offer"), "offer");
    assert.deepEqual(got.event.data, offer);

    assert.equal((await api("POST", `/v2/conversations/${id}/signal`, { token: alice.token, body: { kind: "evil" } })).status, 400);
    assert.equal((await api("POST", `/v2/conversations/${id}/signal`, { token: eve.token, body: { kind: "ring" } })).status, 404);
    assert.equal(
      (await api("POST", `/v2/conversations/${id}/signal`, { token: alice.token, body: { to: eve.account.id, kind: "ring" } })).status,
      404,
      "cannot signal non-members",
    );
    const polled = await api("GET", "/v2/updates?since=0", { token: bob.token });
    assert.ok(!polled.body.events.some((e) => e.event.type === "call.signal"));
    bobLive.close();
  });

  test("bots: tokens, polling updates, replies, rotation and deletion", async () => {
    const owner = await register("botown");
    const plain = await api("POST", "/v2/bots", { token: owner.token, body: { username: "helper", display_name: "x" } });
    assert.equal(plain.status, 400, "bot names end with bot");
    const name = `h${Date.now().toString(36)}_bot`;
    const created = await api("POST", "/v2/bots", { token: owner.token, body: { username: name, display_name: "دستیار" } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.account.bot, true);
    const bot = { token: created.body.token, account: created.body.account };

    const me = await api("GET", "/v2/me", { token: bot.token });
    assert.equal(me.body.bot, true);
    assert.equal((await api("POST", "/v2/sessions", { body: { username: name, password: "anything123" } })).status, 401);
    assert.equal((await api("POST", "/v2/bots", { token: bot.token, body: { username: "sub_bot", display_name: "x" } })).status, 403);
    const found = await api("GET", `/v2/accounts/search?q=${name.slice(0, 6)}`, { token: owner.token });
    assert.ok(found.body.some((a) => a.id === bot.account.id && a.bot));

    const group = await api("POST", "/v2/conversations", {
      token: owner.token,
      body: { kind: "group", title: "با ربات", member_ids: [bot.account.id] },
    });
    const start = (await api("GET", "/v2/updates", { token: bot.token })).body;
    assert.equal(start.resync, false);
    await api("POST", `/v2/conversations/${group.body.id}/messages`, { token: owner.token, body: { client_id: clientId(), text: "/start" } });
    const updates = await api("GET", `/v2/updates?since=${start.latest}`, { token: bot.token });
    const incoming = updates.body.events.find((e) => e.event.type === "message.new");
    assert.equal(incoming.event.message.text, "/start");
    assert.ok(updates.body.latest > start.latest);
    const empty = await api("GET", `/v2/updates?since=${updates.body.latest}`, { token: bot.token });
    assert.deepEqual(empty.body.events, []);
    const reply = await api("POST", `/v2/conversations/${group.body.id}/messages`, {
      token: bot.token,
      body: { client_id: clientId(), text: "سلام! من ربات هستم.", reply_to: incoming.event.message.seq },
    });
    assert.equal(reply.status, 201);

    const listed = await api("GET", "/v2/bots", { token: owner.token });
    assert.deepEqual(listed.body.map((b) => b.id), [bot.account.id]);
    const rotated = await api("POST", `/v2/bots/${bot.account.id}/token`, { token: owner.token });
    assert.equal(rotated.status, 200);
    assert.equal((await api("GET", "/v2/me", { token: bot.token })).status, 401, "old token revoked");
    assert.equal((await api("GET", "/v2/me", { token: rotated.body.token })).status, 200);
    const stranger = await register("botstr");
    assert.equal((await api("DELETE", `/v2/bots/${bot.account.id}`, { token: stranger.token })).status, 404);
    assert.equal((await api("DELETE", `/v2/bots/${bot.account.id}`, { token: owner.token })).status, 204);
    assert.equal((await api("GET", "/v2/me", { token: rotated.body.token })).status, 401);
  });

  test("stories reach contacts for a day, with view lists", async () => {
    const alice = await register("sta");
    const bob = await register("stb");
    const eve = await register("ste");
    await direct(alice, bob);
    const photo = await upload(alice.token, "story.jpg", "image/jpeg");
    const pdf = await upload(alice.token, "doc.pdf", "application/pdf");
    assert.equal((await api("POST", "/v2/stories", { token: alice.token, body: { media_id: pdf.id } })).status, 400);
    assert.equal((await api("POST", "/v2/stories", { token: bob.token, body: { media_id: photo.id } })).status, 400);
    const story = await api("POST", "/v2/stories", { token: alice.token, body: { media_id: photo.id, caption: "غروب" } });
    assert.equal(story.status, 201);
    assert.ok(story.body.expires_at - story.body.created_at === 24 * 3600 * 1000);

    const bobFeed = await api("GET", "/v2/stories", { token: bob.token });
    const group = bobFeed.body.find((g) => g.account.id === alice.account.id);
    assert.equal(group.stories[0].caption, "غروب");
    assert.equal(group.stories[0].viewed, false);
    assert.equal(group.stories[0].media.id, photo.id);
    const media = await mf.dispatchFetch(`${BASE}/v2/media/${photo.id}/content`, { headers: { authorization: `Bearer ${bob.token}` } });
    assert.equal(media.status, 200, "contacts can load story media");
    await media.arrayBuffer();

    const eveFeed = await api("GET", "/v2/stories", { token: eve.token });
    assert.ok(!eveFeed.body.some((g) => g.account.id === alice.account.id));
    const eveMedia = await mf.dispatchFetch(`${BASE}/v2/media/${photo.id}/content`, { headers: { authorization: `Bearer ${eve.token}` } });
    assert.equal(eveMedia.status, 404);
    await eveMedia.arrayBuffer();
    assert.equal((await api("POST", `/v2/stories/${story.body.id}/view`, { token: eve.token })).status, 404);

    assert.equal((await api("POST", `/v2/stories/${story.body.id}/view`, { token: bob.token })).status, 204);
    assert.equal((await api("GET", "/v2/stories", { token: bob.token })).body.find((g) => g.account.id === alice.account.id).stories[0].viewed, true);
    const views = await api("GET", `/v2/stories/${story.body.id}/views`, { token: alice.token });
    assert.deepEqual(views.body.map((v) => v.account.id), [bob.account.id]);
    assert.equal((await api("GET", `/v2/stories/${story.body.id}/views`, { token: bob.token })).status, 403);
    const own = await api("GET", "/v2/stories", { token: alice.token });
    assert.equal(own.body[0].account.id, alice.account.id, "own stories come first");
    assert.equal((await api("DELETE", `/v2/stories/${story.body.id}`, { token: alice.token })).status, 204);
    assert.ok(!(await api("GET", "/v2/stories", { token: bob.token })).body.some((g) => g.account.id === alice.account.id));
  });

  test("administration: stats, account list and disabling", async () => {
    const res = await api("POST", "/v2/accounts", {
      body: { username: ADMIN_USERNAME, display_name: "مدیر", password: "correct horse battery" },
    });
    const admin = res.status === 201 ? res.body : (await api("POST", "/v2/sessions", { body: { username: ADMIN_USERNAME, password: "correct horse battery" } })).body;
    const user = await register("adu");
    assert.deepEqual((await api("GET", "/v2/admin/me", { token: admin.token })).body, { admin: true });
    assert.deepEqual((await api("GET", "/v2/admin/me", { token: user.token })).body, { admin: false });
    assert.equal((await api("GET", "/v2/admin/stats", { token: user.token })).status, 403);

    const stats = await api("GET", "/v2/admin/stats", { token: admin.token });
    assert.equal(stats.status, 200);
    assert.ok(stats.body.accounts >= 2);
    assert.ok(stats.body.messages > 0);
    assert.equal(stats.body.storage_limit_bytes, 5 * 1024 ** 3);
    const list = await api("GET", `/v2/admin/accounts?q=${user.username.slice(0, 4)}`, { token: admin.token });
    assert.ok(list.body.some((row) => row.account.id === user.account.id && row.sessions === 1));

    const disabled = await api("POST", `/v2/admin/accounts/${user.account.id}/disable`, { token: admin.token, body: { disabled: true } });
    assert.equal(disabled.status, 200);
    assert.equal((await api("GET", "/v2/me", { token: user.token })).status, 401);
    assert.equal((await api("POST", "/v2/sessions", { body: { username: user.username, password: user.password } })).status, 401);
    await api("POST", `/v2/admin/accounts/${user.account.id}/disable`, { token: admin.token, body: { disabled: false } });
    assert.equal((await api("POST", "/v2/sessions", { body: { username: user.username, password: user.password } })).status, 201);
    assert.equal(
      (await api("POST", `/v2/admin/accounts/${admin.account.id}/disable`, { token: admin.token, body: { disabled: true } })).status,
      400,
    );
  });
  test("secret chats: device keys, ciphertext only, no edits", async () => {
    const alice = await register("sca");
    const bob = await register("scb");
    const deviceKey = () => createECDH("prime256v1").generateKeys().toString("base64url");
    const aliceKey = deviceKey();

    assert.equal((await api("PUT", "/v2/keys", { token: alice.token, body: { public_key: "bm90LWEta2V5" } })).status, 400);
    const registered = await api("PUT", "/v2/keys", { token: alice.token, body: { public_key: aliceKey } });
    assert.equal(registered.status, 200, JSON.stringify(registered.body));
    assert.equal(registered.body.active, true);
    assert.equal((await api("PUT", "/v2/keys", { token: bob.token, body: { public_key: deviceKey() } })).status, 200);
    const published = await api("GET", `/v2/keys/${alice.account.id}`, { token: bob.token });
    assert.deepEqual(published.body.map((key) => [key.public_key, key.active]), [[aliceKey, true]]);
    assert.equal((await api("GET", "/v2/keys/01JNOSUCHACCOUNT0000000000", { token: bob.token })).status, 404);

    const created = await api("POST", "/v2/conversations", { token: alice.token, body: { kind: "secret", peer_id: bob.account.id } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.kind, "direct");
    assert.equal(created.body.secret, true);
    assert.equal(created.body.peer.id, bob.account.id);
    const again = await api("POST", "/v2/conversations", { token: bob.token, body: { kind: "secret", peer_id: alice.account.id } });
    assert.equal(again.status, 200);
    assert.equal(again.body.id, created.body.id);
    const plain = await api("POST", "/v2/conversations", { token: alice.token, body: { kind: "direct", peer_id: bob.account.id } });
    assert.notEqual(plain.body.id, created.body.id);
    assert.equal(plain.body.secret, false);
    assert.equal((await api("POST", "/v2/conversations", { token: alice.token, body: { kind: "secret", peer_id: alice.account.id } })).status, 400);

    const id = created.body.id;
    const leaked = await api("POST", `/v2/conversations/${id}/messages`, { token: alice.token, body: { client_id: clientId(), text: "plain" } });
    assert.equal(leaked.status, 400);
    const mixed = await api("POST", `/v2/conversations/${id}/messages`, {
      token: alice.token,
      body: { client_id: clientId(), text: "plain", encrypted: '{"v":1}' },
    });
    assert.equal(mixed.status, 400);
    const misplaced = await api("POST", `/v2/conversations/${plain.body.id}/messages`, {
      token: alice.token,
      body: { client_id: clientId(), encrypted: '{"v":1}' },
    });
    assert.equal(misplaced.status, 400);

    const live = await connect(bob.token);
    const envelope = JSON.stringify({ v: 1, f: "fp", s: "c2FsdA", i: "aXY", c: "Y2lwaGVy", k: { fp: "d3JhcHBlZA" } });
    const sent = await api("POST", `/v2/conversations/${id}/messages`, {
      token: alice.token,
      body: { client_id: clientId(), encrypted: envelope },
    });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    assert.equal(sent.body.text, null);
    assert.equal(sent.body.encrypted, envelope);
    const event = await live.waitFor(isEvent("message.new", (e) => e.message.id === sent.body.id), "secret message");
    assert.equal(event.event.message.encrypted, envelope);
    live.close();

    const page = await api("GET", `/v2/conversations/${id}/messages`, { token: bob.token });
    assert.equal(page.body.messages.at(-1).encrypted, envelope);
    const listed = (await api("GET", "/v2/conversations", { token: bob.token })).body.find((c) => c.id === id);
    assert.equal(listed.secret, true);
    assert.equal(listed.last_message.preview, "");

    const edit = await api("PATCH", `/v2/conversations/${id}/messages/${sent.body.seq}`, { token: alice.token, body: { text: "x" } });
    assert.equal(edit.status, 400);
    const removed = await api("DELETE", `/v2/conversations/${id}/messages/${sent.body.seq}`, { token: alice.token });
    assert.equal(removed.status, 200);
    assert.ok(removed.body.deleted_at);
    assert.equal(removed.body.encrypted, undefined);

    // Logging out keeps the key (older messages stay verifiable) but marks it inactive.
    assert.equal((await api("DELETE", "/v2/sessions/current", { token: alice.token })).status, 204);
    const after = await api("GET", `/v2/keys/${alice.account.id}`, { token: bob.token });
    assert.deepEqual(after.body.map((key) => [key.public_key, key.active]), [[aliceKey, false]]);
  });
});
