// Copyright (c) 2026 Abolfazlrwm
// Live connection: resumable WebSocket with backoff, keep-alive and replay.
import { backoff } from "./api";
import type { LiveEvent, ServerFrame } from "./types";

export type LiveState = "connecting" | "online" | "offline";

export interface LiveHandlers {
  event(event: LiveEvent): void;
  /** The server could not replay everything; reload state. */
  resync(): void;
  /** Connected (again); `resumed` is false on the first connection. */
  ready(resumed: boolean): void;
  state(state: LiveState): void;
  revoked(): void;
}

const PING_MS = 25_000;

export class Live {
  private socket: WebSocket | null = null;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ping: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private connectedOnce = false;

  constructor(
    private base: string,
    private token: string,
    private cursorKey: string,
    private handlers: LiveHandlers,
  ) {
    window.addEventListener("online", this.wake);
    document.addEventListener("visibilitychange", this.wake);
  }

  private get cursor(): number | null {
    const raw = localStorage.getItem(this.cursorKey);
    return raw === null ? null : Number(raw);
  }

  private set cursor(value: number) {
    localStorage.setItem(this.cursorKey, String(value));
  }

  private wake = () => {
    if (!this.stopped && !this.socket && document.visibilityState !== "hidden") {
      if (this.timer) clearTimeout(this.timer);
      this.attempt = 0;
      this.open();
    }
  };

  start() {
    this.stopped = false;
    this.open();
  }

  stop() {
    this.stopped = true;
    window.removeEventListener("online", this.wake);
    document.removeEventListener("visibilitychange", this.wake);
    if (this.timer) clearTimeout(this.timer);
    if (this.ping) clearInterval(this.ping);
    this.socket?.close(1000, "bye");
    this.socket = null;
  }

  private open() {
    if (this.stopped) return;
    this.handlers.state("connecting");
    const origin = this.base || location.origin;
    const url = new URL("/v2/live", origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const cursor = this.cursor;
    if (cursor !== null) url.searchParams.set("since", String(cursor));
    const socket = new WebSocket(url, ["chapar.v2", this.token]);
    this.socket = socket;

    socket.onmessage = (message) => {
      if (message.data === "pong") return;
      const frame = JSON.parse(message.data) as ServerFrame;
      if (frame.type === "hello") {
        this.attempt = 0;
        const resumed = this.connectedOnce;
        this.connectedOnce = true;
        if (cursor === null) this.cursor = frame.seq;
        this.handlers.state("online");
        this.handlers.ready(resumed);
      } else if (frame.type === "resync") {
        this.handlers.resync();
      } else if (frame.type === "event") {
        if (frame.seq !== undefined) this.cursor = Math.max(this.cursor ?? 0, frame.seq);
        this.handlers.event(frame.event);
      }
    };
    socket.onopen = () => {
      if (this.ping) clearInterval(this.ping);
      this.ping = setInterval(() => socket.readyState === WebSocket.OPEN && socket.send("ping"), PING_MS);
    };
    socket.onclose = (event) => {
      if (this.ping) clearInterval(this.ping);
      if (this.socket === socket) this.socket = null;
      if (event.code === 4001) {
        this.stopped = true;
        this.handlers.revoked();
        return;
      }
      if (this.stopped) return;
      this.handlers.state("offline");
      this.timer = setTimeout(() => this.open(), backoff(this.attempt++, 1000, 30_000));
    };
  }
}
