// Copyright (c) 2026 Abolfazlrwm
// Conversation list, search and new chats.
import { useEffect, useState } from "preact/hooks";
import type { Client } from "../client";
import { formatListTime, formatNumber, KIND_LABEL } from "../format";
import { useStore } from "../store";
import type { Account, ChannelResult, Conversation } from "../types";
import { StoryStrip } from "./Stories";
import { Avatar } from "./common";

function preview(client: Client, conversation: Conversation): string {
  const last = conversation.last_message;
  if (!last) return conversation.secret ? "🔒 گفتگوی محرمانه" : "گفتگوی جدید";
  if (last.preview === null) return "پیام حذف شد";
  if (conversation.secret && !last.preview) {
    return last.sender_id === client.store.get().me.id ? "شما: 🔒 پیام محرمانه" : "🔒 پیام محرمانه";
  }
  const kind = last.attachment_kind
    ? `${KIND_LABEL[last.attachment_kind]}${last.attachment_count > 1 ? ` (${formatNumber(last.attachment_count)})` : ""}`
    : "";
  const text = [kind, last.preview].filter(Boolean).join(" · ");
  const me = client.store.get().me.id;
  if (last.sender_id === me) return `شما: ${text}`;
  if (conversation.kind === "group") return `${client.person(last.sender_id)?.display_name ?? ""}: ${text}`;
  return text;
}

export function Sidebar({ client, onMenu, onNewGroup }: { client: Client; onMenu(): void; onNewGroup(): void }) {
  const conversations = useStore(client.store, (s) => s.conversations);
  const activeId = useStore(client.store, (s) => s.activeId);
  const live = useStore(client.store, (s) => s.live);
  useStore(client.store, (s) => s.people);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Account[]>([]);
  const [channels, setChannels] = useState<ChannelResult[]>([]);

  useEffect(() => {
    const raw = query.trim();
    const channel = raw.startsWith("#");
    const term = raw.replace(/^[@#]/, "");
    setResults([]);
    setChannels([]);
    if (term.length < 2 || !/^[a-zA-Z0-9_]+$/.test(term)) return;
    const timer = setTimeout(() => {
      if (channel) client.api.searchChannels(term).then(setChannels).catch(() => undefined);
      else client.api.search(term).then(setResults).catch(() => undefined);
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  async function joinChannel(channel: ChannelResult) {
    const conversation = await client.api.joinChannel(channel.handle);
    await client.refreshConversations();
    setQuery("");
    location.hash = `#/c/${conversation.id}`;
  }

  async function startChat(account: Account) {
    const conversation = await client.api.createDirect(account.id);
    await client.refreshConversations();
    setQuery("");
    location.hash = `#/c/${conversation.id}`;
  }

  const filter = query.trim().toLowerCase();
  const list = Object.values(conversations)
    .filter((c) => !filter || client.title(c).toLowerCase().includes(filter) || c.peer?.username.includes(filter))
    .sort((a, b) => b.updated_at - a.updated_at);

  return (
    <aside class="sidebar">
      <header class="sidebar-head">
        <button class="icon" onClick={onMenu} aria-label="منو" data-testid="menu">☰</button>
        <input class="search" type="search" placeholder="جستجو، @کاربر یا #کانال" value={query}
          onInput={(e) => setQuery(e.currentTarget.value)} data-testid="search" />
        <button class="icon" onClick={onNewGroup} aria-label="گروه جدید" title="گروه جدید" data-testid="new-group">👥</button>
      </header>
      {live !== "online" && (
        <div class={`connection ${live}`} role="status">{live === "connecting" ? "در حال اتصال…" : "در انتظار شبکه…"}</div>
      )}
      {!query && <StoryStrip client={client} />}
      <ul class="conversation-list" role="list">
        {channels.map((channel) => (
          <li key={`ch-${channel.id}`}>
            <button class="conversation result" onClick={() => void joinChannel(channel)} data-testid={`channel-${channel.handle}`}>
              <Avatar id={channel.id} name={channel.title ?? channel.handle} />
              <span class="body">
                <span class="title">📢 {channel.title}</span>
                <span class="preview" dir="ltr">#{channel.handle} · {formatNumber(channel.members)}</span>
              </span>
            </button>
          </li>
        ))}
        {results.map((account) => (
          <li key={`r-${account.id}`}>
            <button class="conversation result" onClick={() => void startChat(account)} data-testid={`result-${account.username}`}>
              <Avatar id={account.id} name={account.display_name} />
              <span class="body">
                <span class="title">{account.bot ? "🤖 " : ""}{account.display_name}</span>
                <span class="preview" dir="ltr">@{account.username}</span>
              </span>
            </button>
          </li>
        ))}
        {list.map((conversation) => {
          const title = client.title(conversation);
          const muted = conversation.muted_until !== null && conversation.muted_until > Date.now();
          return (
            <li key={conversation.id}>
              <a class={`conversation ${conversation.id === activeId ? "active" : ""}`} href={`#/c/${conversation.id}`}
                data-testid={`conversation-${conversation.id}`}>
                <Avatar id={conversation.peer?.id ?? conversation.id} name={title} />
                <span class="body">
                  <span class="row">
                    <span class={`title ${conversation.secret ? "secret" : ""}`}>
                      {conversation.secret ? "🔒 " : conversation.kind === "group" ? "👥 " : conversation.kind === "channel" ? "📢 " : conversation.peer?.bot ? "🤖 " : ""}{title}
                    </span>
                    <span class="time">{conversation.last_message ? formatListTime(conversation.last_message.at) : ""}</span>
                  </span>
                  <span class="row">
                    <span class="preview">{preview(client, conversation)}</span>
                    {muted && <span class="muted" aria-label="بی‌صدا">🔕</span>}
                    {conversation.unread > 0 && (
                      <span class={`badge ${muted ? "quiet" : ""}`} data-testid="unread">{formatNumber(conversation.unread)}</span>
                    )}
                  </span>
                </span>
              </a>
            </li>
          );
        })}
        {!list.length && !results.length && !channels.length && <li class="empty">برای شروع، نام کاربری دوستتان را جستجو کنید.</li>}
      </ul>
    </aside>
  );
}
