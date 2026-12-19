// Copyright (c) 2026 Abolfazlrwm
// Call overlay: incoming, outgoing and active calls.
import { useEffect, useRef, useState } from "preact/hooks";
import type { CallError, CallManager, CallState } from "../call";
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

function failureText(error: CallError, video: boolean): [string, string?] {
  const networkHint = "اتصال اینترنت را بررسی کنید. اگر مشکل ادامه داشت، شبکهٔ دیگری را امتحان کنید.";
  switch (error) {
    case "network": return ["تماس روی این شبکه برقرار نشد.", networkHint];
    case "interrupted": return ["ارتباط در حین تماس قطع شد.", networkHint];
    case "signalling": return ["برقراری تماس ممکن نشد.", "اتصال اینترنت را بررسی کنید و کمی بعد دوباره تماس بگیرید."];
    case "media": return [
      video ? "دسترسی به دوربین یا میکروفون ممکن نشد." : "دسترسی به میکروفون ممکن نشد.",
      "مجوزهای برنامه یا مرورگر را در تنظیمات دستگاه بررسی کنید.",
    ];
    case "unsupported": return ["این دستگاه از تماس پشتیبانی نمی‌کند.", "نسخهٔ به‌روز مرورگر را امتحان کنید."];
    case "unanswered": return ["پاسخی دریافت نشد."];
    case "busy": return ["مخاطب مشغول است."];
    case "declined": return ["تماس رد شد."];
  }
}

function CallNotice({ call, calls, name }: { call: CallState; calls: CallManager; name: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const [message, hint] = failureText(call.error!, call.video);
  return (
    <dialog ref={dialog} class="call-notice" role="alertdialog" aria-labelledby="call-message"
      aria-describedby={hint ? "call-hint" : undefined} onCancel={() => calls.dismiss()} data-testid="call">
      <header>
        <Avatar id={call.peerId!} name={name} size={42} />
        <span>{call.video ? "تماس تصویری با" : "تماس صوتی با"} <bdi>{name}</bdi></span>
      </header>
      <h2 id="call-message" data-testid="call-status">{message}</h2>
      {hint && <p id="call-hint">{hint}</p>}
      <footer>
        <button class="dismiss" onClick={() => calls.dismiss()} data-testid="call-dismiss">بستن</button>
        {call.canRetry && <button class="retry" onClick={() => void calls.retry()} data-testid="call-retry">تماس دوباره</button>}
      </footer>
    </dialog>
  );
}

export function CallView({ client, calls }: { client: Client; calls: CallManager }) {
  const call = useStore(calls.store, (s) => s);
  const peer = useStore(client.store, (s) => call.peerId ? s.people[call.peerId] : undefined);
  const [, tick] = useState(0);
  useEffect(() => {
    if (call.phase !== "active") return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [call.phase]);
  if (call.phase === "idle") return null;
  const name = peer?.display_name ?? (call.peerId ? client.person(call.peerId)?.display_name : null) ?? "مخاطب";
  if (call.error) return <CallNotice call={call} calls={calls} name={name} />;
  const status = {
    preparing: call.video ? "در حال آماده‌سازی دوربین و میکروفون…" : "در حال آماده‌سازی میکروفون…",
    outgoing: "در حال زنگ زدن…",
    incoming: call.video ? "تماس تصویری ورودی" : "تماس صوتی ورودی",
    connecting: "در حال اتصال…",
    reconnecting: "در حال اتصال دوباره…",
    active: call.startedAt ? formatDuration(Date.now() - call.startedAt) : "",
    ended: "تماس پایان یافت",
  }[call.phase];
  return (
    <div class={`call ${call.video ? "video" : ""}`} role="dialog" aria-label={`تماس با ${name}`} data-testid="call">
      {call.video && call.remote && <Video stream={call.remote} className="remote" />}
      {!call.video && <RemoteAudio stream={call.remote} />}
      {call.video && call.local && <Video stream={call.local} muted className="local" />}
      <div class="call-info">
        {(!call.video || call.phase !== "active") && <Avatar id={call.peerId ?? "x"} name={name} size={96} />}
        <h2>{name}</h2>
        <span aria-live={call.phase === "active" ? "off" : "polite"} data-testid="call-status">{status}</span>
      </div>
      <div class="call-actions">
        {call.phase === "incoming" ? (
          <>
            <button class="round accept" onClick={() => void calls.accept()} aria-label="پاسخ" data-testid="call-accept">📞</button>
            <button class="round hang" onClick={() => calls.decline()} aria-label="رد" data-testid="call-decline">✕</button>
          </>
        ) : call.phase !== "ended" ? (
          <>
            {call.local && <button class="round" onClick={() => calls.toggleMute()} aria-pressed={call.muted} aria-label="بی‌صدا">{call.muted ? "🔇" : "🎙"}</button>}
            {call.local && call.video && (
              <>
                <button class="round" onClick={() => calls.toggleCamera()} aria-pressed={call.cameraOff} aria-label="دوربین">{call.cameraOff ? "🚫" : "📷"}</button>
                {(call.phase === "active" || call.sharing) && <button class="round" onClick={() => void calls.toggleScreen()} aria-pressed={call.sharing} aria-label="اشتراک صفحه" data-testid="call-screen">🖥</button>}
              </>
            )}
            <button class="round hang" onClick={() => calls.hangup()} aria-label="پایان تماس" data-testid="call-hangup">✕</button>
          </>
        ) : null}
      </div>
    </div>
  );
}
