// Copyright (c) 2026 Abolfazlrwm
// Call overlay: incoming, outgoing and active calls.
import { useEffect, useRef, useState } from "preact/hooks";
import type { CallManager } from "../call";
import type { Client } from "../client";
import { formatDuration } from "../format";
import { useStore } from "../store";
import { Avatar } from "./common";

function Video({ stream, muted, className }: { stream: MediaStream | null; muted?: boolean; className: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} class={className} autoPlay playsInline muted={muted} />;
}

function RemoteAudio({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <audio ref={ref} autoPlay />;
}

export function CallView({ client, calls }: { client: Client; calls: CallManager }) {
  const call = useStore(calls.store, (s) => s);
  const [, tick] = useState(0);
  useEffect(() => {
    if (call.phase !== "active") return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [call.phase]);
  if (call.phase === "idle") return null;
  const peer = call.peerId ? client.person(call.peerId) : undefined;
  const name = peer?.display_name ?? "…";
  const status = {
    outgoing: "در حال زنگ زدن…",
    incoming: call.video ? "تماس تصویری ورودی" : "تماس صوتی ورودی",
    connecting: "در حال اتصال…",
    active: call.startedAt ? formatDuration(Date.now() - call.startedAt) : "",
    ended: call.error ?? "تماس پایان یافت",
    idle: "",
  }[call.phase];
  return (
    <div class={`call ${call.video ? "video" : ""}`} role="dialog" aria-label={`تماس با ${name}`} data-testid="call">
      {call.video && <Video stream={call.remote} className="remote" />}
      {!call.video && <RemoteAudio stream={call.remote} />}
      {call.video && call.local && <Video stream={call.local} muted className="local" />}
      <div class="call-info">
        {(!call.video || call.phase !== "active") && <Avatar id={call.peerId ?? "x"} name={name} size={96} />}
        <h2>{name}</h2>
        <span data-testid="call-status">{status}</span>
      </div>
      <div class="call-actions">
        {call.phase === "incoming" ? (
          <>
            <button class="round accept" onClick={() => void calls.accept()} aria-label="پاسخ" data-testid="call-accept">📞</button>
            <button class="round hang" onClick={() => calls.decline()} aria-label="رد" data-testid="call-decline">✕</button>
          </>
        ) : call.phase !== "ended" ? (
          <>
            <button class="round" onClick={() => calls.toggleMute()} aria-pressed={call.muted} aria-label="بی‌صدا">{call.muted ? "🔇" : "🎙"}</button>
            {call.video && (
              <>
                <button class="round" onClick={() => calls.toggleCamera()} aria-pressed={call.cameraOff} aria-label="دوربین">{call.cameraOff ? "🚫" : "📷"}</button>
                <button class="round" onClick={() => void calls.toggleScreen()} aria-pressed={call.sharing} aria-label="اشتراک صفحه" data-testid="call-screen">🖥</button>
              </>
            )}
            <button class="round hang" onClick={() => calls.hangup()} aria-label="پایان تماس" data-testid="call-hangup">✕</button>
          </>
        ) : null}
      </div>
    </div>
  );
}
