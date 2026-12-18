// Copyright (c) 2026 Abolfazlrwm
// Attachment rendering: albums, players, files and a full-screen viewer.
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import type { Api } from "../api";
import { formatDuration, formatSize } from "../format";
import { mediaUrl } from "../links";
import { playTrack } from "../player";
import type { Attachment } from "../types";

function useMediaUrl(api: Api, id: string, enabled = true): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    mediaUrl(api, id).then((value) => alive && setUrl(value)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id, enabled]);
  return url;
}

function Photo({ api, item, onOpen }: { api: Api; item: Attachment; onOpen(): void }) {
  const url = useMediaUrl(api, item.id);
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
      <PreloadHint api={api} id={item.id} />
    </button>
  );
}

/** Warms the signed-link cache so playback starts instantly. */
function PreloadHint({ api, id }: { api: Api; id: string }) {
  useMediaUrl(api, id);
  return null;
}

export function AudioItem({ api, item, queue }: { api: Api; item: Attachment; queue?: Attachment[] }) {
  const isVoice = item.kind === "voice";
  const url = useMediaUrl(api, item.id, isVoice);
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
  const url = useMediaUrl(api, item.id);
  const download = url ? `${url}${url.includes("?") ? "&" : "?"}download=1` : undefined;
  return (
    <a class="file" href={download} download={item.name} data-testid="file">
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
  const url = useMediaUrl(api, item.id);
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
        {url && <a href={`${url}&download=1`} download={item.name}>دانلود</a>}
      </div>
    </div>
  );
}
