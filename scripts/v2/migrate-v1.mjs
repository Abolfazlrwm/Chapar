// Copyright (c) 2026 Abolfazlrwm
// Moves accounts, conversations and message history from Chapar 1.x into a
// Chapar 2 server through its admin import API.
//
//   node scripts/v2/migrate-v1.mjs --db <v1 D1 name> --to https://chapar.example.workers.dev \
//        --token <admin token> [--local] [--out new-passwords.csv]
//   node scripts/v2/migrate-v1.mjs --from-json export.json --to ... --token ...
//
// Passwords from 1.x are not reused: every migrated account receives a new
// random password, written to the CSV file for the administrator to share.
// Running the script again is safe; existing items are skipped.
import { execFileSync } from "node:child_process";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ITERATIONS = 100_000;
const PAGE = 500;
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function newPassword(length = 12) {
  return Array.from(randomBytes(length), (byte) => ALPHABET[byte % ALPHABET.length]).join("");
}

/** Same storage format the server uses: pbkdf2-sha256$iterations$salt$hash. */
export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, ITERATIONS, 32, "sha256");
  return `pbkdf2-sha256$${ITERATIONS}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;

/** Reads a 1.x D1 database through wrangler. */
export function wranglerSource(database, local) {
  const run = (sql) => {
    const output = execFileSync(
      process.platform === "win32" ? "npx.cmd" : "npx",
      ["wrangler", "d1", "execute", database, local ? "--local" : "--remote", "--json", "--command", sql],
      { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, shell: process.platform === "win32" },
    );
    return JSON.parse(output)[0]?.results ?? [];
  };
  const optional = (sql) => {
    try {
      return run(sql);
    } catch {
      return [];
    }
  };
  return {
    users: () => run("SELECT id, username, display_name, created_at FROM users ORDER BY created_at"),
    chats: () => run("SELECT id, type, title, created_at FROM chats ORDER BY created_at"),
    members: () => run("SELECT chat_id, user_id FROM chat_members"),
    roles: () => optional("SELECT chat_id, user_id, role FROM group_roles"),
    messages: (chatId, offset) => {
      try {
        return run(
          `SELECT m.id, m.sender_id, m.text, m.created_at FROM messages m
           LEFT JOIN message_details d ON d.message_id = m.id
           WHERE m.chat_id = ${quote(chatId)} AND COALESCE(d.deleted_at, 0) = 0
           ORDER BY m.created_at, m.id LIMIT ${PAGE} OFFSET ${offset}`,
        );
      } catch {
        return run(
          `SELECT id, sender_id, text, created_at FROM messages WHERE chat_id = ${quote(chatId)}
           ORDER BY created_at, id LIMIT ${PAGE} OFFSET ${offset}`,
        );
      }
    },
  };
}

/** Reads a JSON export: { users, chats, chat_members, group_roles?, messages }. */
export function jsonSource(data) {
  return {
    users: () => [...data.users].sort((a, b) => a.created_at - b.created_at),
    chats: () => data.chats,
    members: () => data.chat_members,
    roles: () => data.group_roles ?? [],
    messages: (chatId, offset) =>
      data.messages
        .filter((m) => m.chat_id === chatId && !m.deleted_at)
        .sort((a, b) => a.created_at - b.created_at || String(a.id).localeCompare(String(b.id)))
        .slice(offset, offset + PAGE),
  };
}

export async function migrate({ source, target, token, log = console.log }) {
  const post = async (body) => {
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetch(`${target.replace(/\/$/, "")}/v2/admin/import`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      }).catch((error) => ({ ok: false, status: 0, text: async () => String(error) }));
      if (response.ok) return response.json();
      if ((response.status === 0 || response.status >= 500) && attempt < 4) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
        continue;
      }
      throw new Error(`import failed (${response.status}): ${await response.text()}`);
    }
  };
  const summary = { accounts: 0, conversations: 0, messages: 0, problems: [], passwords: [] };

  const users = source.users();
  const createdAt = new Map(users.map((user) => [user.id, Number(user.created_at) || 0]));
  const ref = (userId) => `${userId}@${createdAt.get(userId) ?? 0}`;
  for (let i = 0; i < users.length; i += 200) {
    const batch = users.slice(i, i + 200).map((user) => {
      const password = newPassword();
      return {
        password,
        record: {
          legacy_id: String(user.id),
          username: String(user.username).toLowerCase(),
          display_name: user.display_name || user.username,
          created_at: Number(user.created_at) || 0,
          password_hash: hashPassword(password),
        },
      };
    });
    const result = await post({ type: "accounts", accounts: batch.map((item) => item.record) });
    for (const name of result.created_names) {
      const item = batch.find((entry) => entry.record.username === name);
      if (item) summary.passwords.push({ username: name, password: item.password });
    }
    summary.accounts += result.created;
    summary.problems.push(...result.problems);
    log(`accounts: ${Math.min(i + 200, users.length)}/${users.length}`);
  }

  const members = source.members();
  const roles = new Map(source.roles().map((row) => [`${row.chat_id}|${row.user_id}`, row.role]));
  const chats = source.chats();
  for (let i = 0; i < chats.length; i += 20) {
    const batch = chats.slice(i, i + 20).map((chat) => ({
      legacy_id: String(chat.id),
      kind: chat.type === "dm" ? "direct" : "group",
      title: chat.title ?? null,
      created_at: Number(chat.created_at) || 0,
      members: members
        .filter((member) => member.chat_id === chat.id)
        .map((member) => ({ legacy_id: ref(member.user_id), role: roles.get(`${chat.id}|${member.user_id}`) ?? null })),
    }));
    const result = await post({ type: "conversations", conversations: batch });
    summary.conversations += result.created;
    summary.problems.push(...result.problems);
    log(`conversations: ${Math.min(i + 20, chats.length)}/${chats.length}`);
  }

  for (const chat of chats) {
    for (let offset = 0; ; offset += PAGE) {
      const page = source.messages(chat.id, offset);
      if (!page.length) break;
      const result = await post({
        type: "messages",
        conversation_legacy_id: String(chat.id),
        conversation_created_at: Number(chat.created_at) || 0,
        messages: page.map((message) => ({
          legacy_id: String(message.id),
          sender_legacy_id: ref(message.sender_id),
          text: String(message.text ?? ""),
          created_at: Number(message.created_at) || 0,
        })),
      });
      summary.messages += result.created;
      if (page.length < PAGE) break;
    }
  }
  log(`messages: ${summary.messages}`);
  return summary;
}

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const target = argument("to");
  const token = argument("token") ?? process.env.CHAPAR_ADMIN_TOKEN;
  const json = argument("from-json");
  const database = argument("db");
  if (!target || !token || (!json && !database)) {
    console.error("usage: migrate-v1.mjs (--db <name> [--local] | --from-json <file>) --to <url> --token <admin token> [--out <csv>]");
    process.exit(2);
  }
  const source = json ? jsonSource(JSON.parse(readFileSync(json, "utf8"))) : wranglerSource(database, process.argv.includes("--local"));
  const summary = await migrate({ source, target, token });
  const out = argument("out") ?? "chapar-v1-new-passwords.csv";
  writeFileSync(out, ["username,password", ...summary.passwords.map((p) => `${p.username},${p.password}`)].join("\n") + "\n", { mode: 0o600 });
  console.log(`done: ${summary.accounts} accounts, ${summary.conversations} conversations, ${summary.messages} messages`);
  if (summary.problems.length) console.log(`problems:\n  ${summary.problems.join("\n  ")}`);
  console.log(`new passwords written to ${out} — keep it private and share each password only with its owner.`);
}
