// Copyright (c) 2026 Abolfazlrwm
// One-to-one voice/video calls with screen sharing over WebRTC.
import { newClientId, type Client } from "./client";
import { Store } from "./store";
import type { LiveEvent, SignalKind } from "./types";

type Signal = Extract<LiveEvent, { type: "call.signal" }>;

export type CallError = "network" | "interrupted" | "signalling" | "media" | "unsupported" | "unanswered" | "busy" | "declined";

interface Session {
  conversationId: string;
  peerId: string;
  id?: string; // Pre-2.2.1 clients do not tag their signals.
  controller: AbortController;
  outgoing: boolean;
}

export interface CallState {
  phase: "idle" | "outgoing" | "incoming" | "preparing" | "connecting" | "active" | "reconnecting" | "ended";
  conversationId: string | null;
  peerId: string | null;
  video: boolean;
  muted: boolean;
  cameraOff: boolean;
  sharing: boolean;
  local: MediaStream | null;
  remote: MediaStream | null;
  startedAt: number | null;
  error: CallError | null;
  canRetry: boolean;
}

const IDLE: CallState = {
  phase: "idle",
  conversationId: null,
  peerId: null,
  video: false,
  muted: false,
  cameraOff: false,
  sharing: false,
  local: null,
  remote: null,
  startedAt: null,
  error: null,
  canRetry: false,
};

const RING_TIMEOUT_MS = 45_000;
const CONNECT_TIMEOUT_MS = 25_000;
const RECONNECT_GRACE_MS = 12_000;

export class CallManager {
  readonly store = new Store<CallState>({ ...IDLE });
  private session: Session | null = null;
  private pc: RTCPeerConnection | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private screen: MediaStreamTrack | null = null;

  constructor(private client: Client) {
    client.onSignal = (signal) => this.handle(signal);
  }

  // Only one deadline is valid at a time: ringing, setup, recovery or dismissal.
  private deadline(ms: number, expire: () => void) {
    clearTimeout(this.timer);
    this.timer = setTimeout(expire, ms);
  }

  private begin(conversationId: string, peerId: string, video: boolean, outgoing: boolean, id?: string) {
    clearTimeout(this.timer);
    const session = { conversationId, peerId, outgoing, id, controller: new AbortController() };
    this.session = session;
    this.store.set({ ...IDLE, phase: outgoing ? "preparing" : "incoming", conversationId, peerId, video });
    return session;
  }

  private async send(session: Session, kind: SignalKind, data: object = {}) {
    // Final notifications must outlive cancellation of the attempt they close.
    const signal = kind === "hangup" || kind === "decline" ? undefined : session.controller.signal;
    const payload = session.id ? { ...data, call_id: session.id } : data;
    const { count } = await this.client.api.signal(session.conversationId, kind, payload, session.peerId, signal);
    // This is delivery to the inbox, not proof that the recipient is online.
    if (count === 0) throw new Error("Call signal not delivered");
  }

  private async media(session: Session) {
    const { video } = this.store.get();
    if (typeof RTCPeerConnection === "undefined") {
      this.end("unsupported", !session.outgoing);
      return false;
    }
    if (!session.outgoing) this.store.set({ phase: "preparing" });
    this.deadline(RING_TIMEOUT_MS, () => this.end("media", !session.outgoing));
    try {
      const local = await navigator.mediaDevices.getUserMedia({ audio: true, video });
      if (this.session !== session) {
        local.getTracks().forEach((track) => track.stop());
        return false;
      }
      this.store.set({ local });
      return true;
    } catch {
      if (this.session === session) this.end("media", !session.outgoing);
      return false;
    }
  }

  async start(conversationId: string, peerId: string, video: boolean) {
    if (this.store.get().phase !== "idle") return;
    const session = this.begin(conversationId, peerId, video, true, newClientId());
    if (!await this.media(session) || this.session !== session) return;
    this.store.set({ phase: "outgoing" });
    this.deadline(CONNECT_TIMEOUT_MS, () => this.end("signalling", true));
    try {
      await this.send(session, "ring", { video });
      // An accept or decline may arrive before the HTTP response.
      if (this.session !== session || this.store.get().phase !== "outgoing") return;
      this.deadline(RING_TIMEOUT_MS, () => this.end("unanswered", true));
    } catch {
      if (this.session === session && this.store.get().phase === "outgoing") this.end("signalling", true);
    }
  }

  async accept() {
    const session = this.session;
    if (!session || this.store.get().phase !== "incoming") return;
    if (await this.media(session) && this.session === session) await this.connect(session);
  }

  private async connect(session: Session) {
    this.store.set({ phase: "connecting" });
    this.deadline(CONNECT_TIMEOUT_MS, () => this.end("network", true));
    const config = await this.client.api.callConfig(session.controller.signal).catch(() => ({
      ice_servers: [{ urls: "stun:stun.l.google.com:19302" }],
    }));
    if (this.session !== session) return;
    try {
      const pc = new RTCPeerConnection({ iceServers: config.ice_servers });
      this.pc = pc;
      pc.onicecandidate = ({ candidate }) => {
        // Losing one candidate need not fail a call; other routes can still work.
        if (this.pc === pc && candidate) void this.send(session, "ice", candidate.toJSON()).catch(() => undefined);
      };
      pc.ontrack = ({ streams, track }) => {
        if (this.pc === pc) this.store.set({ remote: streams[0] ?? new MediaStream([track]) });
      };
      pc.onconnectionstatechange = pc.oniceconnectionstatechange = () => this.checkConnection(pc);
      const local = this.store.get().local!;
      local.getTracks().forEach((track) => pc.addTrack(track, local));
      if (session.outgoing) {
        await this.describe(session, pc, "offer");
      } else {
        await this.send(session, "accept");
      }
    } catch {
      this.setupFailed(session);
    }
  }

  private checkConnection(pc: RTCPeerConnection) {
    if (this.pc !== pc) return;
    const { phase, startedAt } = this.store.get();
    const ice = pc.iceConnectionState;
    const state = pc.connectionState;
    if (state === "failed" || ice === "failed") {
      this.end(startedAt === null ? "network" : "interrupted", true);
    } else if (state === "disconnected" || ice === "disconnected") {
      // Allow brief network changes. Repeated events cannot extend the grace period.
      if (phase !== "active") return;
      this.store.set({ phase: "reconnecting" });
      this.deadline(RECONNECT_GRACE_MS, () => this.end("interrupted", true));
    } else if (state === "connected" || (!state && (ice === "connected" || ice === "completed"))) {
      clearTimeout(this.timer);
      if (phase !== "active") this.store.set({ phase: "active", startedAt: startedAt ?? Date.now() });
    }
  }

  decline() {
    if (!this.session || this.store.get().phase !== "incoming") return;
    void this.send(this.session, "decline").catch(() => undefined);
    this.reset();
  }

  hangup() {
    if (this.session) this.end(null, !this.session.outgoing || this.store.get().phase !== "preparing");
    else this.reset();
  }

  dismiss() {
    if (this.store.get().phase === "ended") this.reset();
  }

  async retry() {
    const { phase, canRetry, conversationId, peerId, video } = this.store.get();
    if (phase !== "ended" || !canRetry || !conversationId || !peerId) return;
    this.reset();
    await this.start(conversationId, peerId, video);
  }

  toggleMute() {
    const muted = !this.store.get().muted;
    this.store.get().local?.getAudioTracks().forEach((track) => (track.enabled = !muted));
    this.store.set({ muted });
  }

  toggleCamera() {
    const cameraOff = !this.store.get().cameraOff;
    this.store.get().local?.getVideoTracks().forEach((track) => (track.enabled = !cameraOff));
    this.store.set({ cameraOff });
  }

  /** Replaces the outgoing video with the screen (or back to the camera). */
  async toggleScreen() {
    const pc = this.pc;
    const sender = pc?.getSenders().find((s) => s.track?.kind === "video");
    if (!pc || !sender) return;
    let track: MediaStreamTrack | undefined;
    try {
      if (this.screen) {
        await sender.replaceTrack(this.store.get().local?.getVideoTracks()[0] ?? null);
        if (this.pc !== pc) return;
        this.screen?.stop();
        this.screen = null;
        this.store.set({ sharing: false });
        return;
      }
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      track = stream.getVideoTracks()[0];
      if (this.pc !== pc || this.screen) return track.stop();
      await sender.replaceTrack(track);
      if (this.pc !== pc) return track.stop();
      this.screen = track;
      track.onended = () => {
        if (this.screen === track) void this.toggleScreen();
      };
      this.store.set({ sharing: true });
    } catch {
      track?.stop(); // Picker cancelled or the call ended during replacement.
    }
  }

  private handle(signal: Signal) {
    const state = this.store.get();
    const session = this.session;
    const data = signal.data as Record<string, unknown> | null;
    const id = typeof data?.call_id === "string" ? data.call_id : undefined;
    if (signal.kind === "ring") {
      if (session) {
        if (id && id === session.id && signal.from === session.peerId && signal.conversation_id === session.conversationId) return;
        void this.client.api.signal(signal.conversation_id, "busy", { call_id: id }, signal.from).catch(() => undefined);
        return;
      }
      this.begin(signal.conversation_id, signal.from, Boolean(data?.video), false, id);
      this.deadline(RING_TIMEOUT_MS, () => this.reset());
      return;
    }
    if (!session || signal.from !== session.peerId || signal.conversation_id !== session.conversationId) return;
    if (id && id !== session.id) return;
    switch (signal.kind) {
      case "accept":
        if (state.phase === "outgoing") void this.connect(session);
        return;
      case "offer":
      case "answer":
        if (state.phase !== "connecting" || !this.pc || (signal.kind === "answer") !== session.outgoing) return;
        void this.applyDescription(session, this.pc, signal.data as RTCSessionDescriptionInit).catch(() => this.setupFailed(session));
        return;
      case "ice":
        if (state.phase !== "connecting" && state.phase !== "active" && state.phase !== "reconnecting") return;
        if (this.pc?.remoteDescription) void this.pc.addIceCandidate(data as RTCIceCandidateInit).catch(() => undefined);
        else this.pendingIce.push(data as RTCIceCandidateInit);
        return;
      case "decline":
      case "busy":
        if (state.phase === "outgoing") this.end(signal.kind === "busy" ? "busy" : "declined", false);
        return;
      case "hangup":
        if (data?.reason === "connection_failed") this.end(state.startedAt === null ? "network" : "interrupted", false);
        else this.end(null, false);
        return;
    }
  }

  private async describe(session: Session, pc: RTCPeerConnection, kind: "offer" | "answer") {
    const description = kind === "offer" ? await pc.createOffer() : await pc.createAnswer();
    if (this.pc !== pc) return;
    await pc.setLocalDescription(description);
    if (this.pc === pc) await this.send(session, kind, { type: description.type, sdp: description.sdp });
  }

  private async applyDescription(session: Session, pc: RTCPeerConnection, description: RTCSessionDescriptionInit) {
    if (pc.remoteDescription) return;
    await pc.setRemoteDescription(description);
    if (this.pc !== pc) return;
    for (const candidate of this.pendingIce.splice(0)) await pc.addIceCandidate(candidate).catch(() => undefined);
    if (this.pc === pc && !session.outgoing) await this.describe(session, pc, "answer");
  }

  private setupFailed(session: Session) {
    if (this.session === session && this.store.get().phase === "connecting") this.end("signalling", true);
  }

  private end(error: CallError | null, notify: boolean) {
    const session = this.session;
    if (!session) return;
    const { conversationId, peerId, outgoing } = session;
    const { video } = this.store.get();
    const network = error === "network" || error === "interrupted";
    if (notify) {
      const reason = network ? { reason: "connection_failed" } : {};
      void this.send(session, "hangup", reason).catch(() => undefined);
    }
    const canRetry = outgoing && (network || error === "signalling" || error === "media");
    this.cleanup();
    this.store.set({ ...IDLE, phase: "ended", conversationId, peerId, video, error, canRetry });
    if (!error) this.deadline(800, () => this.reset());
    else if (error === "declined" || error === "busy" || error === "unanswered") this.deadline(3500, () => this.reset());
  }

  private cleanup() {
    clearTimeout(this.timer);
    this.session?.controller.abort();
    this.session = null;
    const pc = this.pc;
    this.pc = null;
    pc?.close();
    this.pendingIce = [];
    this.screen?.stop();
    this.screen = null;
    this.store.get().local?.getTracks().forEach((track) => track.stop());
  }

  private reset() {
    this.cleanup();
    this.store.set({ ...IDLE });
  }
}
