// Copyright (c) 2026 Abolfazlrwm
// One message bubble.
import type { Client, Pending } from "../client";
import { formatFull, formatNumber, formatTime, linkify } from "../format";
import type { Attachment, Message } from "../types";
import { Attachments } from "./Media";

export function Text({ text }: { text: string }) {
  return (
    <p class="text" dir="auto">
      {linkify(text).map((part, index) =>
        part.href ? (
          <a key={index} href={part.href} target="_blank" rel="noopener noreferrer" dir="ltr">{part.text}</a>
        ) : (
          part.text
        ),
      )}
    </p>
  );
}

interface Props {
  client: Client;
  message: Message;
  own: boolean;
  showSender: boolean;
  read: boolean;
  replied?: Message;
  onReply(message: Message): void;
  onEdit(message: Message): void;
  onOpenMedia(items: Attachment[], index: number): void;
  onJump(seq: number): void;
}

export function MessageItem({ client, message, own, showSender, read, replied, onReply, onEdit, onOpenMedia, onJump }: Props) {
  const sender = client.person(message.sender_id);
  if (message.deleted_at) {
    return (
      <div class={`message ${own ? "own" : ""} deleted`} data-seq={message.seq}>
        <div class="bubble"><p class="text muted">پیام حذف شد</p></div>
      </div>
    );
  }
  const actions = (
    <div class="actions">
      <button class="icon" title="پاسخ" aria-label="پاسخ" onClick={() => onReply(message)}>↩</button>
      {message.text && (
        <button class="icon" title="کپی" aria-label="کپی" onClick={() => void navigator.clipboard?.writeText(message.text ?? "")}>⧉</button>
      )}
      {own && message.text !== null && !message.encrypted && (
        <button class="icon" title="ویرایش" aria-label="ویرایش" onClick={() => onEdit(message)} data-testid="edit">✎</button>
      )}
      {own && (
        <button class="icon danger" title="حذف" aria-label="حذف" data-testid="delete"
          onClick={() => confirm("این پیام برای همه حذف شود؟") && void client.remove(message.conversation_id, message.seq)}>🗑</button>
      )}
    </div>
  );
  return (
    <div class={`message ${own ? "own" : ""}`} data-seq={message.seq} data-testid="message">
      <div class="bubble">
        {showSender && !own && <span class="sender" style={{ "--hue": 200 }}>{sender?.display_name ?? "…"}</span>}
        {replied && (
          <button class="reply-quote" onClick={() => onJump(replied.seq)}>
            <span class="sender">{client.person(replied.sender_id)?.display_name ?? ""}</span>
            <span>{replied.deleted_at ? "پیام حذف شد" : replied.text ?? "📎 پیوست"}</span>
          </button>
        )}
        {message.attachments.length > 0 && <Attachments api={client.api} items={message.attachments} onOpen={onOpenMedia} />}
        {message.text && <Text text={message.text} />}
        {message.e2ee === "failed" && (
          <p class="text muted" data-testid="undecryptable">🔒 این پیام برای این دستگاه رمزگذاری نشده یا قابل خواندن نیست.</p>
        )}
        <span class="meta" title={formatFull(message.created_at)}>
          {message.encrypted && <span class="lock" title="رمزنگاری سرتاسری" aria-label="رمزنگاری سرتاسری">🔒</span>}
          {message.edited_at && <span class="edited">ویرایش‌شده</span>}
          <span>{formatTime(message.created_at)}</span>
          {own && <span class={`ticks ${read ? "read" : ""}`} data-testid={read ? "read" : "sent"}>{read ? "✓✓" : "✓"}</span>}
        </span>
      </div>
      {actions}
    </div>
  );
}

export function PendingItem({ client, item }: { client: Client; item: Pending }) {
  const progress = item.files.length ? item.files.reduce((sum, file) => sum + file.progress, 0) / item.files.length : 1;
  return (
    <div class="message own pending" data-testid="pending">
      <div class="bubble">
        {item.files.length > 0 && (
          <div class="upload">
            <span>📎 {formatNumber(item.files.length)} فایل</span>
            <progress max={1} value={progress} />
          </div>
        )}
        {item.text && <Text text={item.text} />}
        <span class="meta">
          {item.status === "failed" ? (
            <span class="error">
              {item.error ?? "ارسال نشد"}
              <button class="link" onClick={() => client.retry(item.client_id)}>تلاش دوباره</button>
              <button class="link" onClick={() => client.discard(item.client_id)}>حذف</button>
            </span>
          ) : (
            <span class="clock" aria-label="در حال ارسال">🕓</span>
          )}
        </span>
      </div>
    </div>
  );
}
