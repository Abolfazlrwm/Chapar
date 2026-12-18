// Copyright (c) 2026 Abolfazlrwm
// Attachment rendering: albums, players, files and a full-screen viewer.
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import type { Api } from "../api";
import { isSecret, secretMediaUrl } from "../e2ee";
import { formatDuration, formatSize } from "../format";
import { mediaUrl } from "../links";
import { playTrack } from "../player";
import type { Attachment } from "../types";

/** Playable/downloadable URL: a signed link, or a decrypted local copy for secret chats. */
export function attachmentUrl(api: Api, item: Attachment): Promise<string> {
  return isSecret(item) ? secretMediaUrl(api, item) : mediaUrl(api, item.id);
}

/** Appends the download flag to server links (decrypted copies are local blobs). */
function downloadHref(url: string): string {
  return url.startsWith("blob:") ? url : `${url}${url.includes("?") ? "&" : "?"}download=1`;
}

function useMediaUrl(api: Api, item: Attachment, enabled = true): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    attachmentUrl(api, item).then((value) => alive && setUrl(value)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [item.id, enabled]);
  return url;
}

function Photo({ api, item, onOpen }: { api: Api; item: Attachment; onOpen(): void }) {
  const url = useMediaUrl(api, item);
  const [loaded, setLoaded] = useState(false);
  const ratio = item.width && item.height ? `${item.width} / ${item.height}` : "4 / 3";
  return (
    <button class="photo" style={{ aspectRatio: ratio }} onClick={onOpen} aria-label={item.name} data-testid="photo">
      {item.thumbnail && !loaded && <img class="thumb" src={item.thumbnail} alt="" />}
      {url && <img class={loaded ? "full loaded" : "full"} src={url} alt={item.name} loading="lazy" onLoad={() => setLoaded(true)} />}
    </button>
  );
}

function VideoTile({ api, item, onOpen }: { api: Api; item: Attachment; onOpen(): void }) {
  const ratio = item.width && item.height ? `${item.width} / ${item.height}` : "16 / 9";
  return (
    <button class="photo video" style={{ aspectRatio: ratio }} onClick={onOpen} aria-label={item.name}>
      {item.thumbnail ? <img class="thumb" src={item.thumbnail} alt="" /> : <span class="thumb placeholder" />}
      <span class="play">▶</span>
      {item.duration_ms && <span class="duration">{formatDuration(item.duration_ms)}</span>}
      {!isSecret(item) && <PreloadHint api={api} item={item} />}
    </button>
  );
}

/** Warms the signed-link cache so playback starts instantly. */
function PreloadHint({ api, item }: { api: Api; item: Attachment }) {
  useMediaUrl(api, item);
  return null;
}

export function AudioItem({ api, item, queue }: { api: Api; item: Attachment; queue?: Attachment[] }) {
  const isVoice = item.kind === "voice";
  const url = useMediaUrl(api, item, isVoice);
  if (!isVoice) {
    return (
      <button class="audio music" onClick={() => playTrack(item, queue)} data-testid="track">
        <span class="audio-icon">▶</span>
        <span class="audio-body">
          <span class="name">{item.name}</span>
          <span class="size">{item.duration_ms ? formatDuration(item.duration_ms) : formatSize(item.size)}</span>
        </span>
      </button>
    );
  }
  return (
    <div class="audio voice">
      <span class="audio-icon">🎤</span>
      <div class="audio-body">
        {url ? <audio controls preload="none" src={url} data-testid="audio" /> : <span class="hint">…</span>}
      </div>
    </div>
  );
}

export function FileItem({ api, item }: { api: Api; item: Attachment }) {
  const secret = isSecret(item);
  // Secret files are fetched and decrypted only when the user asks for them.
  const url = useMediaUrl(api, item, !secret);
  const [busy, setBusy] = useState(false);
  async function saveSecret(event: MouseEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const link = document.createElement("a");
      link.href = await attachmentUrl(api, item);
      link.download = item.name;
      link.click();
    } finally {
      setBusy(false);
    }
  }
  if (secret) {
    return (
      <a class="file" href="#" onClick={(event) => void saveSecret(event)} data-testid="file">
        <span class="file-icon">{busy ? "⏳" : "📄"}</span>
        <span class="file-body">
          <span class="name">{item.name}</span>
          <span class="size">🔒 {formatSize(item.size)}</span>
        </span>
      </a>
    );
  }
  return (
    <a class="file" href={url ? downloadHref(url) : undefined} download={item.name} data-testid="file">
      <span class="file-icon">📄</span>
      <span class="file-body">
        <span class="name">{item.name}</span>
        <span class="size">{formatSize(item.size)}</span>
      </span>
    </a>
  );
}

export function Attachments({ api, items, onOpen }: { api: Api; items: Attachment[]; onOpen(items: Attachment[], index: number): void }) {
  const visual = items.filter((item) => item.kind === "photo" || item.kind === "video");
  const others = items.filter((item) => item.kind !== "photo" && item.kind !== "video");
  return (
    <div class="attachments">
      {visual.length > 0 && (
        <div class={`album count-${Math.min(visual.length, 4)}`} data-testid="album">
          {visual.map((item, index) =>
            item.kind === "photo" ? (
              <Photo key={item.id} api={api} item={item} onOpen={() => onOpen(visual, index)} />
            ) : (
              <VideoTile key={item.id} api={api} item={item} onOpen={() => onOpen(visual, index)} />
            ),
          )}
        </div>
      )}
      {others.map((item) =>
        item.kind === "file" ? <FileItem key={item.id} api={api} item={item} /> : <AudioItem key={item.id} api={api} item={item} />,
      )}
    </div>
  );
}

export function Lightbox({ api, items, index, onClose }: { api: Api; items: Attachment[]; index: number; onClose(): void }) {
  const [position, setPosition] = useState(index);
  const item = items[position];
  const url = useMediaUrl(api, item);
  // Layout effect: keys work as soon as the viewer is on screen.
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowLeft") setPosition((p) => Math.min(items.length - 1, p + 1));
      if (event.key === "ArrowRight") setPosition((p) => Math.max(0, p - 1));
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [items.length]);
  return (
    <div class="lightbox" role="dialog" aria-label={item.name} onClick={(e) => e.target === e.currentTarget && onClose()} data-testid="lightbox">
      <button class="icon close" onClick={onClose} aria-label="بستن">✕</button>
      {position > 0 && <button class="icon nav prev" onClick={() => setPosition(position - 1)} aria-label="قبلی">›</button>}
      {position < items.length - 1 && <button class="icon nav next" onClick={() => setPosition(position + 1)} aria-label="بعدی">‹</button>}
      {item.kind === "video" ? (
        url ? <video src={url} controls autoPlay playsInline poster={item.thumbnail ?? undefined} /> : <img src={item.thumbnail ?? ""} alt="" />
      ) : (
        <img src={url ?? item.thumbnail ?? ""} alt={item.name} />
      )}
      <div class="lightbox-bar">
        <span>{items.length > 1 ? `${position + 1} / ${items.length}` : item.name}</span>
        {url && <a href={downloadHref(url)} download={item.name}>دانلود</a>}
      </div>
    </div>
  );
}
