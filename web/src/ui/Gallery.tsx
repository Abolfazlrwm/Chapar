// Copyright (c) 2026 Abolfazlrwm
// Shared media, files, voice, music and links of a conversation.
import { useEffect, useState } from "preact/hooks";
import type { Client } from "../client";
import { formatListTime } from "../format";
import type { Attachment, GalleryItem, LinkItem } from "../types";
import { Spinner } from "./common";
import { AudioItem, FileItem, Lightbox } from "./Media";

const TABS = [
  { id: "media", label: "رسانه" },
  { id: "files", label: "فایل" },
  { id: "audio", label: "موسیقی" },
  { id: "voice", label: "صوتی" },
  { id: "links", label: "پیوند" },
];

export function Gallery({ client, id, onClose }: { client: Client; id: string; onClose(): void }) {
  const [tab, setTab] = useState("media");
  const [items, setItems] = useState<Array<GalleryItem | LinkItem>>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [viewer, setViewer] = useState<number | null>(null);

  async function load(reset: boolean) {
    setLoading(true);
    try {
      const before = reset ? undefined : items[items.length - 1]?.seq;
      const page = await client.api.gallery(id, tab, before);
      setItems(reset ? page.items : [...items, ...page.items]);
      setMore(page.has_more);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setItems([]);
    void load(true);
  }, [tab, id]);

  const media = items.filter((item): item is GalleryItem => "attachment" in item);
  const attachments: Attachment[] = media.map((item) => item.attachment);

  return (
    <aside class="panel gallery" data-testid="gallery">
      <header>
        <h2>رسانه‌های گفتگو</h2>
        <button class="icon" onClick={onClose} aria-label="بستن">✕</button>
      </header>
      <div class="tabs" role="tablist">
        {TABS.map((item) => (
          <button key={item.id} role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)} data-testid={`tab-${item.id}`}>
            {item.label}
          </button>
        ))}
      </div>
      <div class="panel-body">
        {tab === "media" && (
          <div class="grid">
            {media.map((item, index) => (
              <button key={`${item.seq}-${item.attachment.id}`} class="cell" onClick={() => setViewer(index)} data-testid="gallery-item">
                {item.attachment.thumbnail ? <img src={item.attachment.thumbnail} alt={item.attachment.name} /> : <span>{item.attachment.kind === "video" ? "🎬" : "🖼"}</span>}
                {item.attachment.kind === "video" && <span class="play">▶</span>}
              </button>
            ))}
          </div>
        )}
        {tab === "files" && media.map((item) => <FileItem key={item.attachment.id} api={client.api} item={item.attachment} />)}
        {(tab === "audio" || tab === "voice") &&
          media.map((item) => <AudioItem key={item.attachment.id} api={client.api} item={item.attachment} queue={tab === "audio" ? attachments : undefined} />)}
        {tab === "links" &&
          items.map((item) =>
            "url" in item ? (
              <a class="link-item" key={`${item.seq}-${item.url}`} href={item.url} target="_blank" rel="noopener noreferrer" data-testid="gallery-link">
                <span dir="ltr">{item.url}</span>
                <span class="time">{formatListTime(item.created_at)}</span>
              </a>
            ) : null,
          )}
        {loading && <Spinner />}
        {!loading && !items.length && <p class="empty">چیزی برای نمایش نیست.</p>}
        {more && !loading && <button class="link" onClick={() => void load(false)}>بیشتر</button>}
      </div>
      {viewer !== null && <Lightbox api={client.api} items={attachments} index={viewer} onClose={() => setViewer(null)} />}
    </aside>
  );
}
