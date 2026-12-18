// Copyright (c) 2026 Abolfazlrwm
// Create a group.
import { useEffect, useState } from "preact/hooks";
import type { Client } from "../client";
import { describe } from "../client";
import type { Account } from "../types";
import { Avatar, Modal } from "./common";

export function GroupDialog({ client, onClose }: { client: Client; onClose(): void }) {
  const [kind, setKind] = useState<"group" | "channel">("group");
  const [handle, setHandle] = useState("");
  const [description, setDescription] = useState("");
  const [title, setTitle] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Account[]>([]);
  const [chosen, setChosen] = useState<Account[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    const term = query.trim().replace(/^@/, "");
    if (term.length < 2) return setResults([]);
    const timer = setTimeout(() => client.api.search(term).then(setResults).catch(() => undefined), 250);
    return () => clearTimeout(timer);
  }, [query]);

  async function create() {
    try {
      const conversation =
        kind === "channel"
          ? await client.api.createChannel(title, handle, description)
          : await client.api.createGroup(title, chosen.map((account) => account.id));
      await client.refreshConversations();
      location.hash = `#/c/${conversation.id}`;
      onClose();
    } catch (failure) {
      setError(describe(failure));
    }
  }

  const me = client.store.get().me.id;
  return (
    <Modal title={kind === "channel" ? "کانال جدید" : "گروه جدید"} onClose={onClose}>
      <div class="tabs" role="tablist">
        <button role="tab" aria-selected={kind === "group"} onClick={() => setKind("group")}>گروه</button>
        <button role="tab" aria-selected={kind === "channel"} onClick={() => setKind("channel")} data-testid="kind-channel">کانال</button>
      </div>
      <label>
        {kind === "channel" ? "نام کانال" : "نام گروه"}
        <input value={title} onInput={(e) => setTitle(e.currentTarget.value)} data-testid="group-title" />
      </label>
      {kind === "channel" && (
        <>
          <label>
            شناسهٔ عمومی (اختیاری، برای پیدا شدن با #)
            <input dir="ltr" placeholder="chapar_news" value={handle} onInput={(e) => setHandle(e.currentTarget.value)} data-testid="channel-handle" />
          </label>
          <label>
            توضیح
            <input value={description} onInput={(e) => setDescription(e.currentTarget.value)} />
          </label>
        </>
      )}
      {kind === "group" && (<>
      <label>
        افزودن عضو
        <input value={query} placeholder="نام کاربری" dir="ltr" onInput={(e) => setQuery(e.currentTarget.value)} data-testid="group-search" />
      </label>
      <ul class="pick-list">
        {results.filter((a) => a.id !== me && !chosen.some((c) => c.id === a.id)).map((account) => (
          <li key={account.id}>
            <button onClick={() => setChosen([...chosen, account])} data-testid={`pick-${account.username}`}>
              <Avatar id={account.id} name={account.display_name} size={32} /> {account.display_name} <span dir="ltr">@{account.username}</span>
            </button>
          </li>
        ))}
      </ul>
      <div class="chosen">
        {chosen.map((account) => (
          <span class="chip" key={account.id}>
            {account.display_name}
            <button class="icon" onClick={() => setChosen(chosen.filter((c) => c.id !== account.id))} aria-label="حذف">✕</button>
          </span>
        ))}
      </div>
      </>)}
      {error && <p class="error">{error}</p>}
      <button class="primary" disabled={!title.trim()} onClick={() => void create()} data-testid="group-create">
        {kind === "channel" ? "ساخت کانال" : "ساخت گروه"}
      </button>
    </Modal>
  );
}
