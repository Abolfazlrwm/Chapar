// Copyright (c) 2026 Abolfazlrwm
// HTTP client for /v2 with retries for safe or idempotent requests.
import type {
  Account, AuthResponse, ChannelResult, Conversation, DeviceKey, GalleryItem, LinkItem, MediaLink, MediaView, Member,
  Message, MessagePage, Page, Session, Settings, SignalKind, Story, StoryGroup,
} from "./types";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

/** Thrown when the network is unreachable (the request may be retried later). */
export class OfflineError extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function backoff(attempt: number, base = 500, cap = 30_000): number {
  const exp = Math.min(cap, base * 2 ** attempt);
  return exp / 2 + Math.random() * (exp / 2);
}

interface RequestOptions {
  body?: unknown;
  raw?: BodyInit;
  headers?: Record<string, string>;
  /** Retry network failures and 5xx responses this many times. */
  retries?: number;
  signal?: AbortSignal;
}

export class Api {
  constructor(public base: string, public token: string | null = null) {}

  url(path: string): string {
    return this.base + path;
  }

  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const retries = options.retries ?? (method === "GET" ? 3 : 0);
    for (let attempt = 0; ; attempt += 1) {
      const headers: Record<string, string> = { ...(options.headers ?? {}) };
      if (this.token) headers.authorization = `Bearer ${this.token}`;
      let body = options.raw;
      if (options.body !== undefined) {
        headers["content-type"] = "application/json";
        body = JSON.stringify(options.body);
      }
      let response: Response;
      try {
        response = await fetch(this.url(path), { method, headers, body, signal: options.signal });
      } catch (error) {
        if (options.signal?.aborted) throw error;
        if (attempt < retries) {
          await sleep(backoff(attempt));
          continue;
        }
        throw new OfflineError("network unavailable");
      }
      if (response.status >= 500 && attempt < retries) {
        await sleep(backoff(attempt));
        continue;
      }
      if (response.status === 204) return undefined as T;
      const text = await response.text();
      const data = text ? JSON.parse(text) : null;
      if (!response.ok) {
        const error = data?.error ?? { code: "internal", message: response.statusText };
        throw new ApiError(response.status, error.code, error.message);
      }
      return data as T;
    }
  }

  // accounts & sessions
  register(username: string, display_name: string, password: string, device_name: string) {
    return this.request<AuthResponse>("POST", "/v2/accounts", { body: { username, display_name, password, device_name } });
  }
  login(username: string, password: string, device_name: string) {
    return this.request<AuthResponse>("POST", "/v2/sessions", { body: { username, password, device_name } });
  }
  logout() {
    return this.request<void>("DELETE", "/v2/sessions/current");
  }
  me() {
    return this.request<Account>("GET", "/v2/me");
  }
  updateMe(display_name: string) {
    return this.request<Account>("PATCH", "/v2/me", { body: { display_name } });
  }
  changePassword(current_password: string, new_password: string) {
    return this.request<{ ended_sessions: number }>("POST", "/v2/me/password", { body: { current_password, new_password } });
  }
  sessions() {
    return this.request<Session[]>("GET", "/v2/sessions");
  }
  endSession(id: string) {
    return this.request<void>("DELETE", `/v2/sessions/${id}`);
  }
  search(q: string) {
    return this.request<Account[]>("GET", `/v2/accounts/search?q=${encodeURIComponent(q)}`);
  }
  account(id: string) {
    return this.request<Account>("GET", `/v2/accounts/${id}`);
  }
  settings() {
    return this.request<Settings>("GET", "/v2/me/settings");
  }
  updateSettings(settings: Partial<Settings>) {
    return this.request<Settings>("PATCH", "/v2/me/settings", { body: settings });
  }

  // conversations
  conversations() {
    return this.request<Conversation[]>("GET", "/v2/conversations");
  }
  conversation(id: string) {
    return this.request<{ conversation: Conversation; members: Member[] }>("GET", `/v2/conversations/${id}`);
  }
  createDirect(peer_id: string) {
    return this.request<Conversation>("POST", "/v2/conversations", { body: { kind: "direct", peer_id }, retries: 3 });
  }
  createSecret(peer_id: string) {
    return this.request<Conversation>("POST", "/v2/conversations", { body: { kind: "secret", peer_id }, retries: 3 });
  }
  createGroup(title: string, member_ids: string[]) {
    return this.request<Conversation>("POST", "/v2/conversations", { body: { kind: "group", title, member_ids } });
  }
  addMembers(id: string, account_ids: string[]) {
    return this.request<{ conversation: Conversation; members: Member[] }>("POST", `/v2/conversations/${id}/members`, {
      body: { account_ids },
    });
  }
  leave(id: string) {
    return this.request<void>("DELETE", `/v2/conversations/${id}/members/me`);
  }
  mute(id: string, until: number | null) {
    return this.request<Conversation>("POST", `/v2/conversations/${id}/mute`, { body: { until } });
  }

  // messages
  messages(id: string, params: { before?: number; after?: number; changed_since?: number; limit?: number }) {
    const query = Object.entries(params)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}=${value}`)
      .join("&");
    return this.request<MessagePage>("GET", `/v2/conversations/${id}/messages${query ? `?${query}` : ""}`);
  }
  /** Idempotent thanks to client_id, so it is safe to retry. */
  send(id: string, body: {
    client_id: string;
    text?: string | null;
    reply_to?: number | null;
    attachments?: string[];
    encrypted?: string;
  }) {
    return this.request<Message>("POST", `/v2/conversations/${id}/messages`, { body, retries: 4 });
  }
  edit(id: string, seq: number, text: string) {
    return this.request<Message>("PATCH", `/v2/conversations/${id}/messages/${seq}`, { body: { text }, retries: 2 });
  }
  remove(id: string, seq: number) {
    return this.request<Message>("DELETE", `/v2/conversations/${id}/messages/${seq}`, { retries: 2 });
  }
  read(id: string, seq: number) {
    return this.request<{ seq: number }>("POST", `/v2/conversations/${id}/read`, { body: { seq }, retries: 2 });
  }
  typing(id: string) {
    return this.request<void>("POST", `/v2/conversations/${id}/typing`);
  }
  gallery(id: string, kind: string, before?: number) {
    const cursor = before ? `&before=${before}` : "";
    return this.request<Page<GalleryItem | LinkItem>>("GET", `/v2/conversations/${id}/media?kind=${kind}&limit=40${cursor}`);
  }

  // media
  createMedia(body: Record<string, unknown>) {
    return this.request<MediaView>("POST", "/v2/media", { body });
  }
  media(id: string) {
    return this.request<MediaView>("GET", `/v2/media/${id}`);
  }
  putChunk(id: string, index: number, data: Blob, signal?: AbortSignal) {
    return this.request<{ index: number; received: number }>("PUT", `/v2/media/${id}/chunks/${index}`, {
      raw: data,
      retries: 5,
      signal,
    });
  }
  completeMedia(id: string) {
    return this.request<MediaView>("POST", `/v2/media/${id}/complete`, { retries: 3 });
  }
  mediaLink(id: string) {
    return this.request<MediaLink>("GET", `/v2/media/${id}/link`);
  }

  // end-to-end encryption
  registerKey(public_key: string) {
    return this.request<DeviceKey>("PUT", "/v2/keys", { body: { public_key }, retries: 2 });
  }
  deviceKeys(accountId: string) {
    return this.request<DeviceKey[]>("GET", `/v2/keys/${accountId}`);
  }

  // channels
  createChannel(title: string, handle: string, description: string) {
    return this.request<Conversation>("POST", "/v2/conversations", {
      body: { kind: "channel", title, handle: handle || null, description: description || null },
    });
  }
  searchChannels(q: string) {
    return this.request<ChannelResult[]>("GET", `/v2/channels/search?q=${encodeURIComponent(q)}`);
  }
  joinChannel(handle: string) {
    return this.request<Conversation>("POST", `/v2/channels/${encodeURIComponent(handle)}/join`);
  }

  // calls
  callConfig(signal?: AbortSignal) {
    return this.request<{ ice_servers: RTCIceServer[] }>("GET", "/v2/calls/config", { signal });
  }
  signal(conversationId: string, kind: SignalKind, data: unknown = null, to?: string, signal?: AbortSignal) {
    return this.request<{ count: number }>("POST", `/v2/conversations/${conversationId}/signal`, {
      body: { kind, data, to: to ?? null },
      retries: 2,
      signal,
    });
  }

  // stories
  stories() {
    return this.request<StoryGroup[]>("GET", "/v2/stories");
  }
  createStory(media_id: string, caption: string | null) {
    return this.request<Story>("POST", "/v2/stories", { body: { media_id, caption } });
  }
  viewStory(id: string) {
    return this.request<void>("POST", `/v2/stories/${id}/view`);
  }
  storyViews(id: string) {
    return this.request<Array<{ account: Account; viewed_at: number }>>("GET", `/v2/stories/${id}/views`);
  }
  deleteStory(id: string) {
    return this.request<void>("DELETE", `/v2/stories/${id}`);
  }

  // bots
  bots() {
    return this.request<Account[]>("GET", "/v2/bots");
  }
  createBot(username: string, display_name: string) {
    return this.request<{ account: Account; token: string }>("POST", "/v2/bots", { body: { username, display_name } });
  }
  rotateBot(id: string) {
    return this.request<{ account: Account; token: string }>("POST", `/v2/bots/${id}/token`);
  }
  deleteBot(id: string) {
    return this.request<void>("DELETE", `/v2/bots/${id}`);
  }

  // administration
  adminMe() {
    return this.request<{ admin: boolean }>("GET", "/v2/admin/me");
  }
  adminStats() {
    return this.request<Record<string, number>>("GET", "/v2/admin/stats");
  }
  adminAccounts(q: string) {
    return this.request<Array<{ account: Account; disabled_at: number | null; sessions: number; last_seen_at: number | null; media_bytes: number }>>(
      "GET",
      `/v2/admin/accounts?q=${encodeURIComponent(q)}`,
    );
  }
  adminDisable(id: string, disabled: boolean) {
    return this.request<{ disabled: boolean }>("POST", `/v2/admin/accounts/${id}/disable`, { body: { disabled } });
  }

  // push
  pushKey() {
    return this.request<{ public_key: string }>("GET", "/v2/push/key");
  }
  subscribePush(subscription: PushSubscriptionJSON) {
    return this.request<{ id: string }>("POST", "/v2/push/subscriptions", { body: subscription });
  }
  unsubscribePush(id: string) {
    return this.request<void>("DELETE", `/v2/push/subscriptions/${id}`);
  }
}
