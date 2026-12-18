// Copyright (c) 2026 Abolfazlrwm
// Migration from Chapar 1.x: a sample export is imported twice (idempotent)
// and the result is checked through the public API.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { ADMIN_USERNAME, api, startServer, stopServer } from "./harness.mjs";
import { jsonSource, migrate } from "../../scripts/v2/migrate-v1.mjs";

let target;
before(async () => {
  target = String(await startServer({ http: true })).replace(/\/$/, "");
});
after(stopServer);

const T = 1_700_000_000_000;
const sample = {
  users: [
    { id: "u-1", username: "Sara", display_name: "سارا", created_at: T },
    { id: "u-2", username: "reza", display_name: "رضا", created_at: T + 1 },
    { id: "u-3", username: "bad name!", display_name: "x", created_at: T + 2 },
  ],
  chats: [
    { id: "c-dm", type: "dm", title: null, created_at: T + 10 },
    { id: "c-group", type: "group", title: "خانواده", created_at: T + 20 },
  ],
  chat_members: [
    { chat_id: "c-dm", user_id: "u-1" },
    { chat_id: "c-dm", user_id: "u-2" },
    { chat_id: "c-group", user_id: "u-1" },
    { chat_id: "c-group", user_id: "u-2" },
  ],
  group_roles: [{ chat_id: "c-group", user_id: "u-2", role: "owner" }],
  messages: [
    ...Array.from({ length: 620 }, (_, i) => ({
      id: `m-${i}`,
      chat_id: "c-dm",
      sender_id: i % 2 ? "u-2" : "u-1",
      text: `پیام ${i}`,
      created_at: T + 100 + i,
    })),
    { id: "g-1", chat_id: "c-group", sender_id: "u-2", text: "سلام خانواده https://example.com", created_at: T + 50 },
    { id: "g-2", chat_id: "c-group", sender_id: "u-1", text: "پاک شده", created_at: T + 60, deleted_at: T + 70 },
  ],
};

describe("Chapar 1.x migration", () => {
  test("imports accounts, conversations and history idempotently", async () => {
    const admin = (await api("POST", "/v2/accounts", {
      body: { username: ADMIN_USERNAME, display_name: "مدیر", password: "correct horse battery" },
    })).body;
    const quiet = () => undefined;

    const first = await migrate({ source: jsonSource(sample), target, token: admin.token, log: quiet });
    assert.equal(first.accounts, 2);
    assert.equal(first.conversations, 2);
    assert.equal(first.messages, 621);
    assert.ok(first.problems.some((p) => p.includes("bad name!")));
    assert.deepEqual(first.passwords.map((p) => p.username).sort(), ["reza", "sara"]);

    const again = await migrate({ source: jsonSource(sample), target, token: admin.token, log: quiet });
    assert.deepEqual([again.accounts, again.conversations, again.messages], [0, 0, 0], "re-running changes nothing");

    // Sign in with the new password and read the imported history.
    const sara = first.passwords.find((p) => p.username === "sara");
    const login = await api("POST", "/v2/sessions", { body: { username: "sara", password: sara.password } });
    assert.equal(login.status, 201);
    assert.equal(login.body.account.display_name, "سارا");
    const list = await api("GET", "/v2/conversations", { token: login.body.token });
    assert.equal(list.body.length, 2);
    const dm = list.body.find((c) => c.kind === "direct");
    assert.equal(dm.peer.username, "reza");
    assert.equal(dm.last_seq, 620);
    assert.equal(dm.unread, 0, "imported history counts as read");
    assert.equal(dm.last_message.preview, "پیام 619");
    const page = await api("GET", `/v2/conversations/${dm.id}/messages?limit=3`, { token: login.body.token });
    assert.deepEqual(page.body.messages.map((m) => m.text), ["پیام 617", "پیام 618", "پیام 619"]);
    assert.equal(page.body.messages[0].created_at, T + 100 + 617, "original times are kept");

    const group = list.body.find((c) => c.kind === "group");
    assert.equal(group.title, "خانواده");
    const detail = await api("GET", `/v2/conversations/${group.id}`, { token: login.body.token });
    assert.equal(detail.body.members.find((m) => m.account.username === "reza").role, "owner");
    const groupMessages = await api("GET", `/v2/conversations/${group.id}/messages`, { token: login.body.token });
    assert.deepEqual(groupMessages.body.messages.map((m) => m.text), ["سلام خانواده https://example.com"], "deleted messages stay deleted");
    const links = await api("GET", `/v2/conversations/${group.id}/media?kind=links`, { token: login.body.token });
    assert.deepEqual(links.body.items.map((l) => l.url), ["https://example.com"]);

    // Only administrators may import.
    const denied = await api("POST", "/v2/admin/import", { token: login.body.token, body: { type: "accounts", accounts: [] } });
    assert.equal(denied.status, 403);
  });
});
