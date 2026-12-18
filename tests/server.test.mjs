// Copyright (c) 2026 Abolfazlrwm
// End-to-end tests for accounts, conversations, messages and live delivery.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  BASE,
  api,
  clientId,
  connect,
  isEvent,
  mf,
  register,
  startServer,
  stopServer,
  uniqueName,
} from "./harness.mjs";

before(startServer);
after(stopServer);

// ---------- tests ----------

describe("Chapar 2 server", () => {
  test("health reports the service version", async () => {
    const res = await api("GET", "/v2/health");
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.match(res.body.version, /^2\./);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    assert.equal(res.headers.get("cache-control"), "no-store");
  });

  test("unknown routes and missing auth use the error envelope", async () => {
    const missing = await api("GET", "/v2/me");
    assert.equal(missing.status, 401);
    assert.equal(missing.body.error.code, "unauthorized");
    const bogus = await api("GET", "/v2/me", { token: "chp2_" + "x".repeat(43) });
    assert.equal(bogus.status, 401);
    const preflight = await mf.dispatchFetch(`${BASE}/v2/me`, { method: "OPTIONS" });
    assert.equal(preflight.status, 204);
    assert.match(preflight.headers.get("access-control-allow-headers"), /authorization/);
  });

  test("registration validates input and rejects duplicates", async () => {
    const alice = await register("alice", "  آلیس  ");
    assert.equal(alice.account.display_name, "آلیس");
    assert.match(alice.token, /^chp2_[A-Za-z0-9_-]{43}$/);
    assert.equal(alice.session.current, true);

    const duplicate = await api("POST", "/v2/accounts", {
      body: { username: alice.username.toUpperCase(), display_name: "x", password: "12345678" },
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, "conflict");

    const badName = await api("POST", "/v2/accounts", {
      body: { username: "9lives", display_name: "x", password: "12345678" },
    });
    assert.equal(badName.status, 400);
    const shortPassword = await api("POST", "/v2/accounts", {
      body: { username: uniqueName("shorty"), display_name: "x", password: "1234" },
    });
    assert.equal(shortPassword.status, 400);
    const badJson = await mf.dispatchFetch(`${BASE}/v2/accounts`, { method: "POST", body: "{nope" });
    assert.equal(badJson.status, 400);
  });

  test("login, profile, search and session management", async () => {
    const user = await register("logan");
    const wrong = await api("POST", "/v2/sessions", { body: { username: user.username, password: "wrong password" } });
    assert.equal(wrong.status, 401);
    const unknown = await api("POST", "/v2/sessions", { body: { username: "nobody_here", password: "whatever1" } });
    assert.equal(unknown.status, 401);

    const login = await api("POST", "/v2/sessions", {
      body: { username: user.username, password: user.password, device_name: "Laptop" },
    });
    assert.equal(login.status, 201);
    const token = login.body.token;

    const me = await api("GET", "/v2/me", { token });
    assert.equal(me.body.id, user.account.id);
    const renamed = await api("PATCH", "/v2/me", { token, body: { display_name: "Logan R" } });
    assert.equal(renamed.body.display_name, "Logan R");

    const found = await api("GET", `/v2/accounts/search?q=@${user.username.slice(0, 6)}`, { token });
    assert.ok(found.body.some((account) => account.id === user.account.id));
    const byId = await api("GET", `/v2/accounts/${user.account.id}`, { token });
    assert.equal(byId.body.username, user.username);

    const sessions = await api("GET", "/v2/sessions", { token });
    assert.equal(sessions.body.length, 2);
    assert.equal(sessions.body.filter((session) => session.current).length, 1);

    // End the first session from the second one.
    const ended = await api("DELETE", `/v2/sessions/${user.session.id}`, { token });
    assert.equal(ended.status, 204);
    assert.equal((await api("GET", "/v2/me", { token: user.token })).status, 401);

    const logout = await api("DELETE", "/v2/sessions/current", { token });
    assert.equal(logout.status, 204);
    assert.equal((await api("GET", "/v2/me", { token })).status, 401);
  });

  test("repeated wrong passwords lock the username", async () => {
    const user = await register("locked");
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const res = await api("POST", "/v2/sessions", { body: { username: user.username, password: "bad password" } });
      assert.equal(res.status, 401);
    }
    const locked = await api("POST", "/v2/sessions", { body: { username: user.username, password: user.password } });
    assert.equal(locked.status, 429);
    assert.equal(locked.body.error.code, "rate_limited");
  });

  test("direct conversation: idempotent send, live delivery, read receipts, history sync", async () => {
    const alice = await register("ali");
    const bob = await register("bob");

    const created = await api("POST", "/v2/conversations", {
      token: alice.token,
      body: { kind: "direct", peer_id: bob.account.id },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.peer.id, bob.account.id);
    const id = created.body.id;

    const again = await api("POST", "/v2/conversations", {
      token: bob.token,
      body: { kind: "direct", peer_id: alice.account.id },
    });
    assert.equal(again.status, 200);
    assert.equal(again.body.id, id);
    assert.equal(again.body.peer.id, alice.account.id);

    const bobLive = await connect(bob.token);
    const aliceLive = await connect(alice.token);
    await bobLive.waitFor((f) => f.type === "hello", "hello");

    // Send, then retry with the same client_id (e.g. after a lost response).
    const cid = clientId();
    const sent = await api("POST", `/v2/conversations/${id}/messages`, {
      token: alice.token,
      body: { client_id: cid, text: "  سلام باب!\r\nخوبی؟ " },
    });
    assert.equal(sent.status, 201);
    assert.equal(sent.body.seq, 1);
    assert.equal(sent.body.text, "سلام باب!\nخوبی؟");
    const retry = await api("POST", `/v2/conversations/${id}/messages`, {
      token: alice.token,
      body: { client_id: cid, text: "سلام باب!" },
    });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.id, sent.body.id);

    const delivered = await bobLive.waitFor(isEvent("message.new"), "message.new for bob");
    assert.equal(delivered.event.message.id, sent.body.id);
    assert.ok(delivered.seq >= 1);
    await aliceLive.waitFor(isEvent("message.new"), "echo to sender devices");
    assert.equal(bobLive.frames.filter(isEvent("message.new")).length, 1, "retry must not re-broadcast");

    // Unread counters and previews come from the conversation index.
    const bobList = await api("GET", "/v2/conversations", { token: bob.token });
    const entry = bobList.body.find((c) => c.id === id);
    assert.equal(entry.unread, 1);
    assert.equal(entry.last_message.preview, "سلام باب! خوبی؟");
    const aliceEntry = (await api("GET", "/v2/conversations", { token: alice.token })).body.find((c) => c.id === id);
    assert.equal(aliceEntry.unread, 0, "own messages are read");

    // Typing indicators reach only the other participant.
    assert.equal((await api("POST", `/v2/conversations/${id}/typing`, { token: bob.token })).status, 204);
    const typing = await aliceLive.waitFor(isEvent("typing"), "typing");
    assert.equal(typing.seq, undefined, "typing is ephemeral");

    const read = await api("POST", `/v2/conversations/${id}/read`, { token: bob.token, body: { seq: 99 } });
    assert.equal(read.body.seq, 1, "read cursor is clamped to the last message");
    const receipt = await aliceLive.waitFor(isEvent("read"), "read receipt");
    assert.equal(receipt.event.account_id, bob.account.id);
    const afterRead = (await api("GET", "/v2/conversations", { token: bob.token })).body.find((c) => c.id === id);
    assert.equal(afterRead.unread, 0);

    // Pagination.
    for (let i = 2; i <= 6; i += 1) {
      await api("POST", `/v2/conversations/${id}/messages`, {
        token: i % 2 ? alice.token : bob.token,
        body: { client_id: clientId(), text: `پیام ${i}` },
      });
    }
    const latest = await api("GET", `/v2/conversations/${id}/messages?limit=2`, { token: bob.token });
    assert.deepEqual(latest.body.messages.map((m) => m.seq), [5, 6]);
    assert.equal(latest.body.has_more, true);
    assert.equal(latest.body.last_seq, 6);
    const older = await api("GET", `/v2/conversations/${id}/messages?before=5&limit=10`, { token: bob.token });
    assert.deepEqual(older.body.messages.map((m) => m.seq), [1, 2, 3, 4]);
    assert.equal(older.body.has_more, false);
    const newer = await api("GET", `/v2/conversations/${id}/messages?after=4`, { token: bob.token });
    assert.deepEqual(newer.body.messages.map((m) => m.seq), [5, 6]);
    const conflicting = await api("GET", `/v2/conversations/${id}/messages?after=1&before=3`, { token: bob.token });
    assert.equal(conflicting.status, 400);

    // Reply, edit, delete and incremental change sync.
    const reply = await api("POST", `/v2/conversations/${id}/messages`, {
      token: bob.token,
      body: { client_id: clientId(), text: "جواب", reply_to: 1 },
    });
    assert.equal(reply.body.reply_to, 1);
    const badReply = await api("POST", `/v2/conversations/${id}/messages`, {
      token: bob.token,
      body: { client_id: clientId(), text: "x", reply_to: 500 },
    });
    assert.equal(badReply.status, 400);

    const versionBefore = latest.body.last_version;
    const forbidden = await api("PATCH", `/v2/conversations/${id}/messages/1`, { token: bob.token, body: { text: "hack" } });
    assert.equal(forbidden.status, 403);
    const edited = await api("PATCH", `/v2/conversations/${id}/messages/1`, { token: alice.token, body: { text: "ویرایش شد" } });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.text, "ویرایش شد");
    assert.ok(edited.body.edited_at);
    await bobLive.waitFor(isEvent("message.updated", (e) => e.message.seq === 1), "edit event");

    const removed = await api("DELETE", `/v2/conversations/${id}/messages/7`, { token: bob.token });
    assert.equal(removed.body.text, null);
    assert.ok(removed.body.deleted_at);
    const editDeleted = await api("PATCH", `/v2/conversations/${id}/messages/7`, { token: bob.token, body: { text: "x" } });
    assert.equal(editDeleted.status, 409);
    const preview = (await api("GET", "/v2/conversations", { token: alice.token })).body.find((c) => c.id === id);
    assert.equal(preview.last_message.preview, null, "deleted last message clears the preview");

    const changes = await api("GET", `/v2/conversations/${id}/messages?changed_since=${versionBefore}`, { token: alice.token });
    assert.deepEqual(changes.body.messages.map((m) => m.seq), [1, 7], "ordered by version, latest state only");
    assert.ok(changes.body.messages.some((m) => m.seq === 1 && m.text === "ویرایش شد"));
    assert.ok(changes.body.messages.some((m) => m.seq === 7 && m.deleted_at));
    for (let i = 1; i < changes.body.messages.length; i += 1) {
      assert.ok(changes.body.messages[i].version > changes.body.messages[i - 1].version);
    }

    // Keep-alive ping is answered without waking application code.
    bobLive.socket.send("ping");
    await bobLive.waitFor((f) => f.type === "pong", "pong");

    // Resume: replay only what was missed.
    const lastSeen = bobLive.frames.filter((f) => f.type === "event" && f.seq).at(-1).seq;
    bobLive.close();
    await api("POST", `/v2/conversations/${id}/messages`, {
      token: alice.token,
      body: { client_id: clientId(), text: "وقتی آفلاین بودی" },
    });
    const resumed = await connect(bob.token, lastSeen);
    const hello = await resumed.waitFor((f) => f.type === "hello", "hello");
    assert.ok(hello.seq > lastSeen);
    const replayed = await resumed.waitFor(isEvent("message.new", (e) => e.message.text === "وقتی آفلاین بودی"), "replay");
    assert.ok(replayed.seq > lastSeen);
    assert.ok(resumed.frames.every((f) => f.type !== "event" || f.seq > lastSeen));
    const tooNew = await connect(bob.token, 1_000_000);
    await tooNew.waitFor((f) => f.type === "resync", "resync");

    // Logging out closes that session's sockets: nothing more reaches them.
    const logout = await api("DELETE", "/v2/sessions/current", { token: bob.token });
    assert.equal(logout.status, 204);
    const framesAtLogout = resumed.frames.length;
    await api("POST", `/v2/conversations/${id}/messages`, {
      token: alice.token,
      body: { client_id: clientId(), text: "after logout" },
    });
    await aliceLive.waitFor(isEvent("message.new", (e) => e.message.text === "after logout"), "control delivery");
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(resumed.frames.length, framesAtLogout, "revoked session receives no events");
    if (resumed.closed) assert.equal(resumed.closed.code, 4001);
    const reconnect = await mf.dispatchFetch(`${BASE}/v2/live`, {
      headers: { upgrade: "websocket", "sec-websocket-protocol": `chapar.v2, ${bob.token}` },
    });
    assert.equal(reconnect.status, 401, "revoked token cannot reconnect");
    tooNew.close();
    aliceLive.close();
  });

  test("saved messages: a direct conversation with oneself", async () => {
    const solo = await register("solo");
    const created = await api("POST", "/v2/conversations", {
      token: solo.token,
      body: { kind: "direct", peer_id: solo.account.id },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.peer.id, solo.account.id);
    const sent = await api("POST", `/v2/conversations/${created.body.id}/messages`, {
      token: solo.token,
      body: { client_id: clientId(), text: "یادداشت" },
    });
    assert.equal(sent.status, 201);
  });

  test("groups: membership, permissions, leaving and ownership transfer", async () => {
    const owner = await register("own");
    const member = await register("mem");
    const outsider = await register("out");

    const group = await api("POST", "/v2/conversations", {
      token: owner.token,
      body: { kind: "group", title: "تیم چاپار", member_ids: [member.account.id, member.account.id] },
    });
    assert.equal(group.status, 201);
    assert.equal(group.body.role, "owner");
    const id = group.body.id;

    const unknownMember = await api("POST", "/v2/conversations", {
      token: owner.token,
      body: { kind: "group", title: "x", member_ids: ["01ARZ3NDEKTSV4RRFFQ69G5FAV"] },
    });
    assert.equal(unknownMember.status, 400);

    const hidden = await api("GET", `/v2/conversations/${id}/messages`, { token: outsider.token });
    assert.equal(hidden.status, 404, "non-members cannot tell the group exists");
    const hiddenSend = await api("POST", `/v2/conversations/${id}/messages`, {
      token: outsider.token,
      body: { client_id: clientId(), text: "hi" },
    });
    assert.equal(hiddenSend.status, 404);

    const notAllowed = await api("POST", `/v2/conversations/${id}/members`, {
      token: member.token,
      body: { account_ids: [outsider.account.id] },
    });
    assert.equal(notAllowed.status, 403);

    const outsiderLive = await connect(outsider.token);
    const added = await api("POST", `/v2/conversations/${id}/members`, {
      token: owner.token,
      body: { account_ids: [outsider.account.id] },
    });
    assert.equal(added.status, 200);
    assert.equal(added.body.members.length, 3);
    await outsiderLive.waitFor(isEvent("conversation.updated"), "added notification");

    const sent = await api("POST", `/v2/conversations/${id}/messages`, {
      token: outsider.token,
      body: { client_id: clientId(), text: "ممنون که اضافه‌ام کردید" },
    });
    assert.equal(sent.status, 201);

    const directLeave = await api("POST", "/v2/conversations", {
      token: owner.token,
      body: { kind: "direct", peer_id: member.account.id },
    });
    const cannotLeave = await api("DELETE", `/v2/conversations/${directLeave.body.id}/members/me`, { token: owner.token });
    assert.equal(cannotLeave.status, 400);

    assert.equal((await api("DELETE", `/v2/conversations/${id}/members/me`, { token: owner.token })).status, 204);
    const detail = await api("GET", `/v2/conversations/${id}`, { token: member.token });
    assert.equal(detail.body.members.length, 2);
    const newOwner = detail.body.members.find((m) => m.role === "owner");
    assert.equal(newOwner.account.id, member.account.id, "longest-standing member becomes owner");
    const ownerGone = await api("GET", `/v2/conversations/${id}/messages`, { token: owner.token });
    assert.equal(ownerGone.status, 404);
    outsiderLive.close();
  });

  test("large groups fan out through the alarm queue", async () => {
    const owner = await register("big");
    const members = [];
    for (let i = 0; i < 19; i += 1) members.push(await register(`m${i}x`));
    const group = await api("POST", "/v2/conversations", {
      token: owner.token,
      body: { kind: "group", title: "گروه بزرگ", member_ids: members.map((m) => m.account.id) },
    });
    assert.equal(group.status, 201);
    const sockets = await Promise.all([owner, ...members].map((user) => connect(user.token)));
    const sent = await api("POST", `/v2/conversations/${group.body.id}/messages`, {
      token: owner.token,
      body: { client_id: clientId(), text: "سلام به همه" },
    });
    assert.equal(sent.status, 201);
    await Promise.all(
      sockets.map((socket, index) =>
        socket.waitFor(isEvent("message.new", (e) => e.message.id === sent.body.id), `delivery to socket ${index}`, 10_000),
      ),
    );
    for (const socket of sockets) socket.close();
  });
  test("changing the password signs out every other device", async () => {
    const user = await register("pwchg");
    const laptop = await api("POST", "/v2/sessions", { body: { username: user.username, password: user.password, device_name: "laptop" } });
    assert.equal(laptop.status, 201);
    const short = await api("POST", "/v2/me/password", { token: user.token, body: { current_password: user.password, new_password: "short" } });
    assert.equal(short.status, 400);
    const wrong = await api("POST", "/v2/me/password", { token: user.token, body: { current_password: "not my password", new_password: "a brand new secret" } });
    assert.equal(wrong.status, 403);
    const changed = await api("POST", "/v2/me/password", {
      token: user.token,
      body: { current_password: user.password, new_password: "a brand new secret" },
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal(changed.body.ended_sessions, 1);
    assert.equal((await api("GET", "/v2/me", { token: user.token })).status, 200);
    assert.equal((await api("GET", "/v2/me", { token: laptop.body.token })).status, 401);
    assert.equal((await api("POST", "/v2/sessions", { body: { username: user.username, password: user.password } })).status, 401);
    assert.equal((await api("POST", "/v2/sessions", { body: { username: user.username, password: "a brand new secret" } })).status, 201);
  });
});
