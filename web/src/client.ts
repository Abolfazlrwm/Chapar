// Copyright (c) 2026 Abolfazlrwm
// Signed-in session: conversation and message state, live updates, outbox.
import { Api, ApiError, OfflineError, backoff } from "./api";
import { Live, type LiveState } from "./live";
import { Store } from "./store";
import { uploadFile } from "./upload";
import type { Account, Conversation, LiveEvent, Member, Message } from "./types";

export interface ChatData {
  messages: Message[];
  hasMore: boolean;
  loaded: boolean;
  lastVersion: number;
  members: Member[];
  /** account id -> last read seq of the other members */
  reads: Record<string, number>;
}

export interface PendingFile {
  name: string;
  progress: number;
}

export interface Pending {
  client_id: string;
  conversation_id: string;
  text: string | null;
  reply_to: number | null;
  attachments: string[];
  files: PendingFile[];
  created_at: number;
  status: "uploading" | "sending" | "failed";
  error?: string;
}

export interface AppState {
  me: Account;
  conversations: Record<string, Conversation>;
  chats: Record<string, ChatData>;
  activeId: string | null;
  live: LiveState;
  pending: Pending[];
  typing: Record<string, Record<string, number>>;
  people: Record<string, Account>;
}

const PAGE = 50;
const CACHED_MESSAGES = 60;
const CACHED_CHATS = 20;
const TYPING_MS = 5000;

export function newClientId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return "c" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function emptyChat(): ChatData {
  return { messages: [], hasMore: true, loaded: false, lastVersion: 0, members: [], reads: {} };
}

function mergeMessages(existing: Message[], incoming: Message[]): Message[] {
  const bySeq = new Map(existing.map((message) => [message.seq, message]));
  for (const message of incoming) {
    const current = bySeq.get(message.seq);
    if (!current || current.version <= message.version) bySeq.set(message.seq, message);
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

export class Client {
  readonly store: Store<AppState>;
  private live: Live;
  private flushing = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private flushAttempt = 0;
  private lastTyping = 0;
  private readTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private fetchingPeople = new Set<string>();
  private readonly accountId: string;
  /** Receives WebRTC signalling (see call.ts). */
  onSignal: ((event: Extract<LiveEvent, { type: "call.signal" }>) => void) | null = null;

  constructor(readonly api: Api, me: Account, private onRevoked: () => void) {
    this.accountId = me.id;
    const cached = this.load<{ conversations: Record<string, Conversation>; chats: Record<string, ChatData> }>("cache");
    const people: Record<string, Account> = { [me.id]: me };
    for (const conversation of Object.values(cached?.conversations ?? {})) {
      if (conversation.peer) people[conversation.peer.id] = conversation.peer;
    }
    this.store = new Store<AppState>({
      me,
      conversations: cached?.conversations ?? {},
      chats: Object.fromEntries(
        Object.entries(cached?.chats ?? {}).map(([id, chat]) => [id, { ...chat, loaded: false }]),
      ),
      activeId: null,
      live: "connecting",
      pending: this.load<Pending[]>("outbox")?.map((item) => ({ ...item, status: "sending" as const })) ?? [],
      typing: {},
      people,
    });
    this.live = new Live(api.base, api.token!, this.key("cursor"), {
      event: (event) => this.apply(event),
      resync: () => void this.resync(),
      ready: (resumed) => void this.onReady(resumed),
      state: (live) => this.store.set({ live }),
      revoked: () => this.onRevoked(),
    });
    window.addEventListener("focus", this.onFocus);
  }

  // ---------- persistence ----------

  private key(name: string) {
    return `chapar2:${name}:${this.accountId}`;
  }

  private load<T>(name: string): T | null {
    try {
      const raw = localStorage.getItem(this.key(name));
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  private persist() {
    const state = this.store.get();
    const chats = Object.entries(state.chats)
      .filter(([, chat]) => chat.messages.length)
      .sort(([a], [b]) => (state.conversations[b]?.updated_at ?? 0) - (state.conversations[a]?.updated_at ?? 0))
      .slice(0, CACHED_CHATS)
      .map(([id, chat]) => [id, { ...chat, messages: chat.messages.slice(-CACHED_MESSAGES), hasMore: true }]);
    try {
      localStorage.setItem(this.key("cache"), JSON.stringify({ conversations: state.conversations, chats: Object.fromEntries(chats) }));
      localStorage.setItem(
        this.key("outbox"),
        JSON.stringify(state.pending.filter((item) => item.attachments.length === item.files.length)),
      );
    } catch {
      // Storage full: the cache is only an optimisation.
    }
  }

  // ---------- lifecycle ----------

  async start() {
    this.live.start();
    await this.refreshConversations().catch(() => undefined);
    this.scheduleFlush(0);
  }

  stop() {
    this.live.stop();
    window.removeEventListener("focus", this.onFocus);
    if (this.flushTimer) clearTimeout(this.flushTimer);
  }

  private onFocus = () => {
    const active = this.store.get().activeId;
    if (active) this.markRead(active);
  };

  private async onReady(resumed: boolean) {
    if (!resumed) return;
    // Back online: pick up anything the replay buffer did not cover.
    await this.refreshConversations().catch(() => undefined);
    for (const [id, chat] of Object.entries(this.store.get().chats)) {
      if (chat.loaded) await this.catchUp(id).catch(() => undefined);
    }
    this.scheduleFlush(0);
  }

  private async resync() {
    await this.refreshConversations().catch(() => undefined);
    const active = this.store.get().activeId;
    this.store.set((state) => ({
      chats: Object.fromEntries(Object.entries(state.chats).map(([id, chat]) => [id, { ...chat, loaded: false }])),
    }));
    if (active) await this.open(active);
  }

  async refreshConversations() {
    const list = await this.api.conversations();
    const people = { ...this.store.get().people };
    for (const conversation of list) if (conversation.peer) people[conversation.peer.id] = conversation.peer;
    this.store.set({ conversations: Object.fromEntries(list.map((c) => [c.id, c])), people });
    this.persist();
  }

  // ---------- people ----------

  person(id: string): Account | undefined {
    const known = this.store.get().people[id];
    if (!known && !this.fetchingPeople.has(id)) {
      this.fetchingPeople.add(id);
      this.api
        .account(id)
        .then((account) => this.store.set((state) => ({ people: { ...state.people, [id]: account } })))
        .catch(() => undefined);
    }
    return known;
  }

  title(conversation: Conversation): string {
    if (conversation.kind !== "direct") return conversation.title ?? (conversation.kind === "channel" ? "کانال" : "گروه");
    if (conversation.peer?.id === this.store.get().me.id) return "پیام‌های ذخیره‌شده";
    return conversation.peer?.display_name ?? "گفتگو";
  }

  // ---------- chats ----------

  private updateChat(id: string, update: (chat: ChatData) => Partial<ChatData>) {
    this.store.set((state) => {
      const chat = state.chats[id] ?? emptyChat();
      return { chats: { ...state.chats, [id]: { ...chat, ...update(chat) } } };
    });
  }

  async open(id: string | null) {
    this.store.set({ activeId: id });
    if (!id) return;
    const chat = this.store.get().chats[id];
    if (!chat?.loaded) {
      const [page, detail] = await Promise.all([this.api.messages(id, { limit: PAGE }), this.api.conversation(id)]);
      const reads = Object.fromEntries(detail.members.map((member) => [member.account.id, member.last_read_seq]));
      const people = { ...this.store.get().people };
      for (const member of detail.members) people[member.account.id] = member.account;
      this.store.set({ people });
      this.updateChat(id, (current) => ({
        messages: mergeMessages(current.messages.filter((m) => m.seq > (page.messages[0]?.seq ?? Infinity)), page.messages),
        hasMore: page.has_more,
        loaded: true,
        lastVersion: Math.max(current.lastVersion, page.last_version),
        members: detail.members,
        reads,
      }));
      this.persist();
    }
    this.markRead(id);
  }

  async loadOlder(id: string) {
    const chat = this.store.get().chats[id];
    if (!chat?.hasMore || !chat.messages.length) return;
    const page = await this.api.messages(id, { before: chat.messages[0].seq, limit: PAGE });
    this.updateChat(id, (current) => ({ messages: mergeMessages(current.messages, page.messages), hasMore: page.has_more }));
  }

  private async catchUp(id: string) {
    for (let guard = 0; guard < 20; guard += 1) {
      const chat = this.store.get().chats[id];
      const page = await this.api.messages(id, { changed_since: chat.lastVersion, limit: 200 });
      this.updateChat(id, (current) => ({
        messages: mergeMessages(current.messages, page.messages),
        lastVersion: Math.max(current.lastVersion, ...page.messages.map((m) => m.version)),
      }));
      if (!page.has_more) break;
    }
    this.persist();
  }

  markRead(id: string) {
    if (document.visibilityState === "hidden" || !document.hasFocus?.()) return;
    if (this.store.get().activeId !== id) return;
    const conversation = this.store.get().conversations[id];
    if (!conversation || conversation.last_read_seq >= conversation.last_seq) return;
    clearTimeout(this.readTimers.get(id));
    this.readTimers.set(
      id,
      setTimeout(() => {
        const current = this.store.get().conversations[id];
        if (!current) return;
        this.api.read(id, current.last_seq).catch(() => undefined);
        this.store.set((state) => ({
          conversations: { ...state.conversations, [id]: { ...current, last_read_seq: current.last_seq, unread: 0 } },
        }));
      }, 300),
    );
  }

  typing(id: string) {
    const now = Date.now();
    if (now - this.lastTyping < 4000) return;
    this.lastTyping = now;
    this.api.typing(id).catch(() => undefined);
  }

  // ---------- live events ----------

  private apply(event: LiveEvent) {
    const state = this.store.get();
    switch (event.type) {
      case "message.new":
      case "message.updated": {
        const { message } = event;
        const id = event.conversation_id;
        if (state.chats[id]) {
          this.updateChat(id, (chat) => ({
            messages: mergeMessages(chat.messages, [message]),
            lastVersion: Math.max(chat.lastVersion, message.version),
          }));
        }
        if (event.type === "message.new") {
          this.store.set((current) => ({
            pending: current.pending.filter((item) => item.client_id !== message.client_id),
            typing: { ...current.typing, [id]: { ...(current.typing[id] ?? {}), [message.sender_id]: 0 } },
          }));
          const conversation = state.conversations[id];
          if (!conversation) {
            void this.refreshConversations();
          } else if (message.seq > conversation.last_seq) {
            const own = message.sender_id === state.me.id;
            const updated: Conversation = {
              ...conversation,
              last_seq: message.seq,
              last_read_seq: own ? message.seq : conversation.last_read_seq,
              unread: own ? 0 : conversation.unread + 1,
              updated_at: message.created_at,
              last_message: {
                seq: message.seq,
                sender_id: message.sender_id,
                preview: message.text ?? "",
                attachment_kind: message.attachments[0]?.kind ?? null,
                attachment_count: message.attachments.length,
                at: message.created_at,
              },
            };
            this.store.set((current) => ({ conversations: { ...current.conversations, [id]: updated } }));
            this.markRead(id);
            if (!own) this.notify(updated, message);
          }
        } else {
          const conversation = state.conversations[id];
          if (conversation?.last_message?.seq === message.seq) {
            this.store.set((current) => ({
              conversations: {
                ...current.conversations,
                [id]: {
                  ...conversation,
                  last_message: { ...conversation.last_message!, preview: message.deleted_at ? null : message.text ?? "" },
                },
              },
            }));
          }
        }
        this.persist();
        break;
      }
      case "read": {
        const id = event.conversation_id;
        if (event.account_id === state.me.id) {
          const conversation = state.conversations[id];
          if (conversation && event.seq > conversation.last_read_seq) {
            this.store.set((current) => ({
              conversations: {
                ...current.conversations,
                [id]: { ...conversation, last_read_seq: event.seq, unread: Math.max(0, conversation.last_seq - event.seq) },
              },
            }));
          }
        } else if (state.chats[id]) {
          this.updateChat(id, (chat) => ({
            reads: { ...chat.reads, [event.account_id]: Math.max(chat.reads[event.account_id] ?? 0, event.seq) },
          }));
        }
        break;
      }
      case "typing": {
        const id = event.conversation_id;
        this.store.set((current) => ({
          typing: { ...current.typing, [id]: { ...(current.typing[id] ?? {}), [event.account_id]: Date.now() + TYPING_MS } },
        }));
        setTimeout(() => this.store.set((current) => ({ typing: { ...current.typing } })), TYPING_MS + 50);
        break;
      }
      case "call.signal": {
        this.onSignal?.(event);
        break;
      }
      case "conversation.updated": {
        void this.refreshConversations();
        if (state.chats[event.conversation_id]) {
          this.updateChat(event.conversation_id, () => ({ loaded: false }));
          if (state.activeId === event.conversation_id) void this.open(event.conversation_id);
        }
        break;
      }
    }
  }

  private notify(conversation: Conversation, message: Message) {
    const visible = document.visibilityState === "visible" && document.hasFocus?.();
    if (visible || !("Notification" in window) || Notification.permission !== "granted") return;
    if (conversation.muted_until && conversation.muted_until > Date.now()) return;
    const sender = this.person(message.sender_id)?.display_name ?? "";
    const title = conversation.kind === "group" ? `${sender} در ${this.title(conversation)}` : sender || "چاپار";
    const body = message.text ?? (message.attachments.length ? "📎 پیوست" : "");
    try {
      new Notification(title, { body, tag: conversation.id });
    } catch {
      // Some browsers only allow notifications from a service worker.
    }
  }

  // ---------- sending ----------

  async send(conversationId: string, text: string, files: File[], replyTo: number | null, voice = false) {
    const pending: Pending = {
      client_id: newClientId(),
      conversation_id: conversationId,
      text: text.trim() || null,
      reply_to: replyTo,
      attachments: [],
      files: files.map((file) => ({ name: file.name, progress: 0 })),
      created_at: Date.now(),
      status: files.length ? "uploading" : "sending",
    };
    this.store.set((state) => ({ pending: [...state.pending, pending] }));
    this.persist();
    if (files.length) {
      try {
        for (const [index, file] of files.entries()) {
          const media = await uploadFile(this.api, file, {
            voice,
            onProgress: (progress) => this.patchPending(pending.client_id, (item) => ({
              files: item.files.map((entry, i) => (i === index ? { ...entry, progress } : entry)),
            })),
          });
          this.patchPending(pending.client_id, (item) => ({ attachments: [...item.attachments, media.id] }));
        }
        this.patchPending(pending.client_id, () => ({ status: "sending" }));
      } catch (error) {
        this.patchPending(pending.client_id, () => ({ status: "failed", error: describe(error) }));
        return;
      }
    }
    this.scheduleFlush(0);
  }

  retry(clientId: string) {
    this.patchPending(clientId, (item) => ({ status: item.attachments.length === item.files.length ? "sending" : "failed" }));
    this.flushAttempt = 0;
    this.scheduleFlush(0);
  }

  discard(clientId: string) {
    this.store.set((state) => ({ pending: state.pending.filter((item) => item.client_id !== clientId) }));
    this.persist();
  }

  private patchPending(clientId: string, update: (item: Pending) => Partial<Pending>) {
    this.store.set((state) => ({
      pending: state.pending.map((item) => (item.client_id === clientId ? { ...item, ...update(item) } : item)),
    }));
  }

  private scheduleFlush(delay: number) {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => void this.flush(), delay);
  }

  /** Sends queued messages in order; network errors keep them queued. */
  private async flush() {
    if (this.flushing) return;
    this.flushing = true;
    try {
      for (;;) {
        const next = this.store.get().pending.find((item) => item.status === "sending");
        if (!next) break;
        try {
          const message = await this.api.send(next.conversation_id, {
            client_id: next.client_id,
            text: next.text,
            reply_to: next.reply_to,
            attachments: next.attachments,
          });
          this.flushAttempt = 0;
          this.apply({ type: "message.new", conversation_id: next.conversation_id, message });
          this.discard(next.client_id);
        } catch (error) {
          if (error instanceof OfflineError || (error instanceof ApiError && error.status >= 500)) {
            this.scheduleFlush(backoff(this.flushAttempt++, 1000, 30_000));
            return;
          }
          this.patchPending(next.client_id, () => ({ status: "failed", error: describe(error) }));
        }
      }
    } finally {
      this.flushing = false;
      this.persist();
    }
  }

  async edit(conversationId: string, seq: number, text: string) {
    const message = await this.api.edit(conversationId, seq, text);
    this.apply({ type: "message.updated", conversation_id: conversationId, message });
  }

  async remove(conversationId: string, seq: number) {
    const message = await this.api.remove(conversationId, seq);
    this.apply({ type: "message.updated", conversation_id: conversationId, message });
  }
}

export function describe(error: unknown): string {
  if (error instanceof OfflineError) return "اتصال اینترنت برقرار نیست";
  if (error instanceof ApiError) return errorText(error.code, error.message);
  return error instanceof Error ? error.message : String(error);
}

export function errorText(code: string, fallback: string): string {
  const messages: Record<string, string> = {
    unauthorized: "نام کاربری یا رمز عبور نادرست است",
    rate_limited: "تلاش‌ها بیش از حد مجاز بود؛ کمی بعد دوباره امتحان کنید",
    conflict: "این مورد قبلاً وجود دارد یا با وضعیت فعلی سازگار نیست",
    payload_too_large: "حجم بیش از حد مجاز است",
    not_found: "پیدا نشد",
    forbidden: "اجازهٔ این کار را ندارید",
    bad_request: "ورودی نامعتبر است",
  };
  if (code === "conflict" && /Username/.test(fallback)) return "این نام کاربری قبلاً گرفته شده است";
  if (code === "bad_request" && /Username/.test(fallback)) return "نام کاربری باید ۳ تا ۳۲ نویسه از a-z، 0-9 و _ باشد و با حرف شروع شود";
  if (code === "bad_request" && /Password/.test(fallback)) return "رمز عبور باید دست‌کم ۸ نویسه باشد";
  if (code === "payload_too_large" && /quota/.test(fallback)) return "فضای ذخیره‌سازی شما پر شده است";
  return messages[code] ?? fallback;
}
