// Copyright (c) 2026 Abolfazlrwm
// One-to-one voice/video calls with screen sharing over WebRTC.
import type { Client } from "./client";
import { Store } from "./store";
import type { LiveEvent } from "./types";

type Signal = Extract<LiveEvent, { type: "call.signal" }>;

export interface CallState {
  phase: "idle" | "outgoing" | "incoming" | "connecting" | "active" | "ended";
  conversationId: string | null;
  peerId: string | null;
  video: boolean;
  muted: boolean;
  cameraOff: boolean;
  sharing: boolean;
  local: MediaStream | null;
  remote: MediaStream | null;
  startedAt: number | null;
  error: string | null;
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
};

const RING_TIMEOUT_MS = 45_000;

export class CallManager {
  readonly store = new Store<CallState>({ ...IDLE });
  private pc: RTCPeerConnection | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private ringTimer: ReturnType<typeof setTimeout> | null = null;
  private camera: MediaStreamTrack | null = null;

  constructor(private client: Client) {
    client.onSignal = (signal) => void this.handle(signal);
  }

  private async connection(): Promise<RTCPeerConnection> {
    const { ice_servers } = await this.client.api.callConfig().catch(() => ({ ice_servers: [{ urls: "stun:stun.l.google.com:19302" }] }));
    const pc = new RTCPeerConnection({ iceServers: ice_servers });
    const { conversationId, peerId } = this.store.get();
    pc.onicecandidate = (event) => {
      if (event.candidate) void this.client.api.signal(conversationId!, "ice", event.candidate.toJSON(), peerId!);
    };
    pc.ontrack = (event) => this.store.set({ remote: event.streams[0] ?? new MediaStream([event.track]) });
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") this.store.set({ phase: "active", startedAt: Date.now() });
      if (pc.connectionState === "failed") this.end("ارتباط برقرار نشد", true);
    };
    this.pc = pc;
    return pc;
  }

  private async media(video: boolean): Promise<MediaStream> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video });
    this.camera = stream.getVideoTracks()[0] ?? null;
    this.store.set({ local: stream });
    return stream;
  }

  async start(conversationId: string, peerId: string, video: boolean) {
    if (this.store.get().phase !== "idle") return;
    this.store.set({ ...IDLE, phase: "outgoing", conversationId, peerId, video });
    try {
      await this.media(video);
      await this.client.api.signal(conversationId, "ring", { video }, peerId);
      this.ringTimer = setTimeout(() => this.end("پاسخی دریافت نشد", true), RING_TIMEOUT_MS);
    } catch (error) {
      this.end(`دسترسی به ${video ? "دوربین/" : ""}میکروفون ممکن نشد`, false);
      void error;
    }
  }

  async accept() {
    const { conversationId, peerId, video } = this.store.get();
    if (this.store.get().phase !== "incoming") return;
    this.store.set({ phase: "connecting" });
    try {
      await this.media(video);
      await this.connection();
      await this.client.api.signal(conversationId!, "accept", null, peerId!);
    } catch {
      this.end("دسترسی به میکروفون ممکن نشد", true);
    }
  }

  decline() {
    const { conversationId, peerId } = this.store.get();
    if (conversationId && peerId) void this.client.api.signal(conversationId, "decline", null, peerId);
    this.reset();
  }

  hangup() {
    this.end(null, true);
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
    const sender = this.pc?.getSenders().find((s) => s.track?.kind === "video");
    if (!sender) return;
    if (this.store.get().sharing) {
      await sender.replaceTrack(this.camera);
      this.store.set({ sharing: false });
      return;
    }
    try {
      const screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const track = screen.getVideoTracks()[0];
      track.onended = () => void (this.store.get().sharing && this.toggleScreen());
      await sender.replaceTrack(track);
      this.store.set({ sharing: true });
    } catch {
      // The user cancelled the picker.
    }
  }

  private async handle(signal: Signal) {
    const state = this.store.get();
    const data = signal.data as Record<string, unknown> | null;
    switch (signal.kind) {
      case "ring":
        if (state.phase !== "idle") {
          void this.client.api.signal(signal.conversation_id, "busy", null, signal.from);
          return;
        }
        this.store.set({
          ...IDLE,
          phase: "incoming",
          conversationId: signal.conversation_id,
          peerId: signal.from,
          video: Boolean(data?.video),
        });
        this.ringTimer = setTimeout(() => this.reset(), RING_TIMEOUT_MS);
        return;
      case "accept": {
        if (state.phase !== "outgoing" || signal.from !== state.peerId) return;
        if (this.ringTimer) clearTimeout(this.ringTimer);
        this.store.set({ phase: "connecting" });
        const pc = await this.connection();
        state.local?.getTracks().forEach((track) => pc.addTrack(track, state.local!));
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await this.client.api.signal(state.conversationId!, "offer", offer, state.peerId!);
        return;
      }
      case "offer": {
        if (signal.from !== state.peerId || !this.pc) return;
        if (this.ringTimer) clearTimeout(this.ringTimer);
        const local = this.store.get().local;
        local?.getTracks().forEach((track) => this.pc!.addTrack(track, local));
        await this.pc.setRemoteDescription(data as unknown as RTCSessionDescriptionInit);
        await this.flushIce();
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        await this.client.api.signal(state.conversationId!, "answer", answer, state.peerId!);
        return;
      }
      case "answer":
        if (signal.from !== state.peerId || !this.pc) return;
        await this.pc.setRemoteDescription(data as unknown as RTCSessionDescriptionInit);
        await this.flushIce();
        return;
      case "ice":
        if (signal.from !== state.peerId) return;
        if (this.pc?.remoteDescription) await this.pc.addIceCandidate(data as RTCIceCandidateInit).catch(() => undefined);
        else this.pendingIce.push(data as RTCIceCandidateInit);
        return;
      case "decline":
      case "busy":
        if (signal.from === state.peerId) this.end(signal.kind === "busy" ? "مخاطب مشغول است" : "تماس رد شد", false);
        return;
      case "hangup":
        if (signal.from === state.peerId) this.end(null, false);
        return;
    }
  }

  private async flushIce() {
    for (const candidate of this.pendingIce.splice(0)) await this.pc?.addIceCandidate(candidate).catch(() => undefined);
  }

  private end(error: string | null, notify: boolean) {
    const { conversationId, peerId, phase } = this.store.get();
    if (notify && conversationId && peerId && phase !== "idle") void this.client.api.signal(conversationId, "hangup", null, peerId);
    this.cleanup();
    this.store.set({ ...IDLE, phase: "ended", error });
    setTimeout(() => this.store.get().phase === "ended" && this.reset(), error ? 2500 : 800);
  }

  private cleanup() {
    if (this.ringTimer) clearTimeout(this.ringTimer);
    this.pc?.close();
    this.pc = null;
    this.pendingIce = [];
    this.store.get().local?.getTracks().forEach((track) => track.stop());
    this.camera = null;
  }

  private reset() {
    this.cleanup();
    this.store.set({ ...IDLE });
  }
}
