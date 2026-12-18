// Copyright (c) 2026 Abolfazlrwm
// Open conversation: header, message list and composer.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ApiError } from "../api";
import type { Client } from "../client";
import { describe } from "../client";
import { formatFull } from "../format";
import { useStore } from "../store";
import type { Attachment, Message } from "../types";
import { Avatar, Modal, Spinner } from "./common";
import { Composer } from "./Composer";
import { Lightbox } from "./Media";
import { MessageItem, PendingItem } from "./MessageItem";

const dayFormat = new Intl.DateTimeFormat("fa-IR", { dateStyle: "full" });

export function Chat({ client, id, onGallery, onBack, onCall }: {
  client: Client;
  id: string;
  onGallery(): void;
  onBack(): void;
  onCall(peerId: string, video: boolean): void;
}) {
  const conversation = useStore(client.store, (s) => s.conversations[id]);
  const chat = useStore(client.store, (s) => s.chats[id]);
  const me = useStore(client.store, (s) => s.me.id);
  const pending = useStore(client.store, (s) => s.pending.filter((item) => item.conversation_id === id));
  const typing = useStore(client.store, (s) => s.typing[id] ?? {});
  useStore(client.store, (s) => s.people);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [viewer, setViewer] = useState<{ items: Attachment[]; index: number } | null>(null);
  const [error, setError] = useState("");
  const [safety, setSafety] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const previousHeight = useRef(0);

  useEffect(() => {
    setReplyTo(null);
    setEditing(null);
    setError("");
    stick.current = true;
    client.open(id).catch((failure) => {
      // A link to a chat this account cannot see (e.g. after switching accounts).
      if (failure instanceof ApiError && failure.status === 404) location.hash = "";
      else setError("بارگذاری پیام‌ها ممکن نشد؛ با برقراری اتصال دوباره تلاش می‌شود.");
    });
  }, [id]);

  const messages = chat?.messages ?? [];
  const count = messages.length + pending.length;

  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    if (stick.current) {
      element.scrollTop = element.scrollHeight;
    } else if (previousHeight.current && element.scrollTop < 40) {
      element.scrollTop += element.scrollHeight - previousHeight.current;
    }
    previousHeight.current = element.scrollHeight;
  }, [count, id]);

  async function onScroll() {
    const element = list.current!;
    stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
    if (stick.current) client.markRead(id);
    if (element.scrollTop < 120 && chat?.hasMore && chat.loaded) {
      previousHeight.current = element.scrollHeight;
      await client.loadOlder(id).catch(() => undefined);
    }
  }

  if (!conversation) return <section class="chat empty-chat"><Spinner /></section>;

  const title = client.title(conversation);
  const others = Object.entries(chat?.reads ?? {}).filter(([account]) => account !== me);
  const maxOtherRead = others.reduce((max, [, seq]) => Math.max(max, seq), 0);
  const typers = Object.entries(typing)
    .filter(([account, until]) => account !== me && until > Date.now())
    .map(([account]) => client.person(account)?.display_name ?? "");
  const memberCount = chat?.members.length ?? 0;
  const status = typers.length
    ? `${typers.join("، ")} در حال نوشتن…`
    : conversation.secret
      ? "گفتگوی محرمانه · رمزنگاری سرتاسری"
      : conversation.kind === "channel"
      ? `${conversation.handle ? `#${conversation.handle} · ` : ""}${memberCount.toLocaleString("fa-IR")} دنبال‌کننده`
      : conversation.kind === "group"
        ? `${memberCount.toLocaleString("fa-IR")} عضو`
        : conversation.peer?.bot
          ? "ربات"
          : conversation.peer
            ? `@${conversation.peer.username}`
            : "";
  const canPost = conversation.kind !== "channel" || conversation.role !== "member";
  const callPeer =
    conversation.kind === "direct" && conversation.peer && conversation.peer.id !== me && !conversation.peer.bot
      ? conversation.peer.id
      : null;
  const muted = conversation.muted_until !== null && conversation.muted_until > Date.now();
  const secret = Boolean(conversation.secret);

  async function startSecret() {
    if (!callPeer) return;
    try {
      const created = await client.startSecret(callPeer);
      location.hash = `#/c/${created.id}`;
    } catch (failure) {
      setError(describe(failure));
    }
  }

  async function showSafetyCode() {
    if (!conversation.peer) return;
    try {
      setSafety(await client.e2ee.safetyCode(conversation.peer.id));
    } catch (failure) {
      setError(describe(failure));
    }
  }
  const bySeq = new Map(messages.map((message) => [message.seq, message]));

  async function toggleMute() {
    const until = muted ? null : Date.now() + 365 * 24 * 3600 * 1000;
    await client.api.mute(id, until);
    await client.refreshConversations();
  }

  function jump(seq: number) {
    list.current?.querySelector(`[data-seq="${seq}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  let lastDay = "";
  return (
    <section class="chat" data-testid="chat">
      <header class="chat-head">
        <button class="icon back" onClick={onBack} aria-label="بازگشت">→</button>
        <Avatar id={conversation.peer?.id ?? conversation.id} name={title} size={38} />
        <div class="chat-title">
          <h2 class={secret ? "secret" : ""}>{secret && <span aria-label="محرمانه">🔒 </span>}{title}</h2>
          <span class={`status ${typers.length ? "typing" : ""}`} data-testid="chat-status">{status}</span>
        </div>
        {callPeer && (
          <>
            <button class="icon" onClick={() => onCall(callPeer, false)} aria-label="تماس صوتی" title="تماس صوتی" data-testid="call-voice">📞</button>
            <button class="icon" onClick={() => onCall(callPeer, true)} aria-label="تماس تصویری" title="تماس تصویری" data-testid="call-video">🎥</button>
          </>
        )}
        <button class="icon" onClick={() => void toggleMute()} aria-label={muted ? "صدادار" : "بی‌صدا"} title={muted ? "صدادار کردن" : "بی‌صدا کردن"}>
          {muted ? "🔕" : "🔔"}
        </button>
        {callPeer && !secret && (
          <button class="icon" onClick={() => void startSecret()} aria-label="گفتگوی محرمانه" title="شروع گفتگوی محرمانه (رمزنگاری سرتاسری)" data-testid="start-secret">🔒</button>
        )}
        {secret ? (
          <button class="icon" onClick={() => void showSafetyCode()} aria-label="کد امنیتی" title="کد امنیتی رمزنگاری" data-testid="safety-code">🔑</button>
        ) : (
          <button class="icon" onClick={onGallery} aria-label="رسانه‌ها" title="رسانه‌ها، فایل‌ها و پیوندها" data-testid="open-gallery">🗂</button>
        )}
      </header>
      <div class="messages" ref={list} onScroll={() => void onScroll()} data-testid="messages">
        {!chat?.loaded && !messages.length && <div class="center"><Spinner /></div>}
        {chat?.loaded && !chat.hasMore && (
          secret ? (
            <div class="secret-intro" data-testid="secret-intro">
              🔒 پیام‌ها و فایل‌های این گفتگو روی دستگاه‌های شما و مخاطب رمزنگاری می‌شوند؛ سرور نمی‌تواند آن‌ها را بخواند.
              برای اطمینان، «کد امنیتی» را با مخاطب مقایسه کنید.
            </div>
          ) : (
            <div class="day">آغاز گفتگو</div>
          )
        )}
        {error && <div class="error center">{error}</div>}
        {messages.map((message, index) => {
          const dayLabel = dayFormat.format(message.created_at);
          const separator = dayLabel !== lastDay ? <div class="day" key={`d-${message.seq}`}>{dayLabel}</div> : null;
          lastDay = dayLabel;
          const previous = messages[index - 1];
          const showSender = conversation.kind === "group" && (!previous || previous.sender_id !== message.sender_id || Boolean(separator));
          const own = message.sender_id === me;
          return (
            <>
              {separator}
              <MessageItem key={message.seq} client={client} message={message} own={own} showSender={showSender}
                read={own && maxOtherRead >= message.seq}
                replied={message.reply_to ? bySeq.get(message.reply_to) : undefined}
                onReply={(m) => { setEditing(null); setReplyTo(m); }}
                onEdit={(m) => { setReplyTo(null); setEditing(m); }}
                onOpenMedia={(items, i) => setViewer({ items, index: i })}
                onJump={jump} />
            </>
          );
        })}
        {pending.map((item) => <PendingItem key={item.client_id} client={client} item={item} />)}
      </div>
      {canPost ? (
        <Composer client={client} conversationId={id} replyTo={replyTo} editing={editing}
          onDone={() => { setReplyTo(null); setEditing(null); stick.current = true; }} />
      ) : (
        <div class="composer readonly" data-testid="readonly">
          {conversation.description ?? "فقط مدیران کانال می‌توانند پیام بفرستند."}
        </div>
      )}
      {viewer && <Lightbox api={client.api} items={viewer.items} index={viewer.index} onClose={() => setViewer(null)} />}
      {safety && (
        <Modal title="کد امنیتی" onClose={() => setSafety(null)}>
          <p class="hint">
            این ۶۰ رقم را حضوری یا از راه دیگری با {title} مقایسه کنید. اگر روی هر دو دستگاه یکسان باشد، کسی بین شما و
            مخاطب قرار نگرفته است. با ورود هر یک از شما روی دستگاه تازه، کد تغییر می‌کند.
          </p>
          <div class="safety-code" dir="ltr" data-testid="safety-digits">
            {safety.match(/.{5}/g)!.map((group, index) => <span key={index}>{group}</span>)}
          </div>
        </Modal>
      )}
      <span hidden>{formatFull(conversation.updated_at)}</span>
    </section>
  );
}
