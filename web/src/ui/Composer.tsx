// Copyright (c) 2026 Abolfazlrwm
// Message input: text, attachments (album), voice notes, reply and edit.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Client } from "../client";
import { describe } from "../client";
import { formatDuration } from "../format";
import type { Message } from "../types";

const MAX_FILES = 10;

interface Props {
  client: Client;
  conversationId: string;
  replyTo: Message | null;
  editing: Message | null;
  onDone(): void;
}

export function Composer({ client, conversationId, replyTo, editing, onDone }: Props) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [recording, setRecording] = useState<{ recorder: MediaRecorder; started: number } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const draftKey = `chapar2:draft:${conversationId}`;

  // Synchronous, so the field never shows stale text once editing starts.
  useLayoutEffect(() => {
    setText(editing ? editing.text ?? "" : sessionStorage.getItem(draftKey) ?? "");
    setFiles([]);
    input.current?.focus();
  }, [conversationId, editing?.seq]);

  useEffect(() => {
    if (!editing) sessionStorage.setItem(draftKey, text);
    const area = input.current;
    if (area) {
      area.style.height = "auto";
      area.style.height = `${Math.min(area.scrollHeight, 180)}px`;
    }
  }, [text]);

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setElapsed(Date.now() - recording.started), 250);
    return () => clearInterval(timer);
  }, [recording]);

  async function submit() {
    const body = text.trim();
    if (editing) {
      if (body && body !== editing.text) {
        try {
          await client.edit(conversationId, editing.seq, body);
        } catch (error) {
          alert(describe(error));
          return;
        }
      }
      setText("");
      onDone();
      return;
    }
    if (!body && !files.length) return;
    const chosen = files;
    setText("");
    setFiles([]);
    sessionStorage.removeItem(draftKey);
    onDone();
    await client.send(conversationId, body, chosen, replyTo?.seq ?? null);
  }

  function addFiles(list: FileList | File[] | null) {
    if (!list) return;
    setFiles((current) => [...current, ...Array.from(list)].slice(0, MAX_FILES));
  }

  async function toggleRecording() {
    if (recording) {
      recording.recorder.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = MediaRecorder.isTypeSupported("audio/ogg;codecs=opus") ? "audio/ogg;codecs=opus" : "audio/webm;codecs=opus";
      const recorder = new MediaRecorder(stream, { mimeType: type });
      const chunks: Blob[] = [];
      const started = Date.now();
      recorder.ondataavailable = (event) => chunks.push(event.data);
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        setRecording(null);
        const duration = Date.now() - started;
        if (duration < 700) return;
        const extension = type.startsWith("audio/ogg") ? "ogg" : "webm";
        const file = new File(chunks, `voice-${started}.${extension}`, { type: type.split(";")[0] });
        void client.send(conversationId, "", [file], replyTo?.seq ?? null, true);
        onDone();
      };
      recorder.start(1000);
      setElapsed(0);
      setRecording({ recorder, started });
    } catch (error) {
      alert(`دسترسی به میکروفون ممکن نشد: ${describe(error)}`);
    }
  }

  return (
    <div class="composer"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        addFiles(event.dataTransfer?.files ?? null);
      }}>
      {(replyTo || editing) && (
        <div class="composer-context">
          <span>{editing ? "✎ ویرایش پیام" : `↩ پاسخ به ${client.person(replyTo!.sender_id)?.display_name ?? ""}`}</span>
          <span class="quote">{(editing ?? replyTo)?.text ?? "📎 پیوست"}</span>
          <button class="icon" onClick={() => { setText(""); onDone(); }} aria-label="لغو">✕</button>
        </div>
      )}
      {files.length > 0 && (
        <div class="chosen" data-testid="chosen-files">
          {files.map((file, index) => (
            <span class="chip" key={`${file.name}-${index}`}>
              {file.type.startsWith("image/") ? "🖼" : file.type.startsWith("video/") ? "🎬" : "📄"} {file.name}
              <button class="icon" aria-label="حذف" onClick={() => setFiles(files.filter((_, i) => i !== index))}>✕</button>
            </span>
          ))}
        </div>
      )}
      <div class="composer-row">
        {!editing && (
          <>
            <button class="icon" onClick={() => picker.current?.click()} aria-label="پیوست" title="پیوست (تا ۱۰ فایل)">📎</button>
            <input ref={picker} type="file" multiple hidden data-testid="file-input"
              onChange={(e) => { addFiles(e.currentTarget.files); e.currentTarget.value = ""; }} />
          </>
        )}
        {recording ? (
          <div class="recording-status" role="status">🔴 در حال ضبط {formatDuration(elapsed)}</div>
        ) : (
          <textarea ref={input} rows={1} dir="auto" placeholder="پیام…" value={text} data-testid="composer"
            onInput={(e) => {
              setText(e.currentTarget.value);
              if (!editing) client.typing(conversationId);
            }}
            onPaste={(e) => {
              if (e.clipboardData?.files.length) {
                e.preventDefault();
                addFiles(e.clipboardData.files);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                void submit();
              }
              if (e.key === "Escape" && (editing || replyTo)) onDone();
            }} />
        )}
        {text.trim() || files.length || editing ? (
          <button class="send" onClick={() => void submit()} aria-label="ارسال" data-testid="send">➤</button>
        ) : (
          <button class={`send ${recording ? "recording" : ""}`} onClick={() => void toggleRecording()}
            aria-label={recording ? "پایان ضبط" : "ضبط پیام صوتی"}>{recording ? "■" : "🎤"}</button>
        )}
      </div>
    </div>
  );
}
