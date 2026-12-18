// Copyright (c) 2026 Abolfazlrwm
// Stories: strip of contacts, full-screen viewer and posting.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Client } from "../client";
import { describe } from "../client";
import { formatListTime } from "../format";
import { mediaUrl } from "../links";
import { uploadFile } from "../upload";
import type { StoryGroup } from "../types";
import { Avatar } from "./common";

const STORY_MS = 6000;

export function StoryStrip({ client }: { client: Client }) {
  const [groups, setGroups] = useState<StoryGroup[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const me = client.store.get().me;

  const load = () => client.api.stories().then(setGroups).catch(() => undefined);
  useEffect(() => {
    void load();
    const timer = setInterval(load, 120_000);
    return () => clearInterval(timer);
  }, []);

  async function post(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const media = await uploadFile(client.api, file);
      await client.api.createStory(media.id, null);
      await load();
    } catch (error) {
      alert(describe(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="stories" data-testid="stories">
      <button class="story-avatar add" onClick={() => picker.current?.click()} disabled={busy} aria-label="افزودن استوری" data-testid="story-add">
        <Avatar id={me.id} name={me.display_name} size={48} />
        <span class="plus">{busy ? "…" : "+"}</span>
        <span class="label">استوری</span>
      </button>
      <input ref={picker} type="file" accept="image/*,video/*" hidden data-testid="story-input"
        onChange={(e) => { void post(e.currentTarget.files?.[0]); e.currentTarget.value = ""; }} />
      {groups.map((group, index) => (
        <button key={group.account.id} class={`story-avatar ${group.stories.every((s) => s.viewed) ? "seen" : ""}`}
          onClick={() => setOpen(index)} data-testid={`story-${group.account.username}`}>
          <Avatar id={group.account.id} name={group.account.display_name} size={48} />
          <span class="label">{group.account.id === me.id ? "شما" : group.account.display_name}</span>
        </button>
      ))}
      {open !== null && groups[open] && (
        <StoryViewer client={client} groups={groups} start={open}
          onClose={() => { setOpen(null); void load(); }} />
      )}
    </div>
  );
}

function StoryViewer({ client, groups, start, onClose }: { client: Client; groups: StoryGroup[]; start: number; onClose(): void }) {
  const [groupIndex, setGroupIndex] = useState(start);
  const [storyIndex, setStoryIndex] = useState(() => Math.max(0, groups[start].stories.findIndex((s) => !s.viewed)));
  const [url, setUrl] = useState<string | null>(null);
  const [viewers, setViewers] = useState<number | null>(null);
  const group = groups[groupIndex];
  const story = group.stories[storyIndex];
  const own = group.account.id === client.store.get().me.id;

  function advance(step: number) {
    const nextStory = storyIndex + step;
    if (nextStory >= 0 && nextStory < group.stories.length) return setStoryIndex(nextStory);
    const nextGroup = groupIndex + step;
    if (nextGroup < 0 || nextGroup >= groups.length) return onClose();
    setGroupIndex(nextGroup);
    setStoryIndex(step > 0 ? 0 : groups[nextGroup].stories.length - 1);
  }

  useEffect(() => {
    setUrl(null);
    mediaUrl(client.api, story.media.id).then(setUrl).catch(() => undefined);
    if (own) client.api.storyViews(story.id).then((list) => setViewers(list.length)).catch(() => undefined);
    else void client.api.viewStory(story.id).catch(() => undefined);
    if (story.media.kind === "video") return;
    const timer = setTimeout(() => advance(1), STORY_MS);
    return () => clearTimeout(timer);
  }, [story.id]);

  return (
    <div class="story-viewer" role="dialog" aria-label="استوری" data-testid="story-viewer">
      <div class="story-progress">
        {group.stories.map((item, index) => (
          <span key={item.id} class={index < storyIndex ? "done" : index === storyIndex ? "active" : ""} />
        ))}
      </div>
      <header>
        <Avatar id={group.account.id} name={group.account.display_name} size={36} />
        <span>{group.account.display_name} · {formatListTime(story.created_at)}</span>
        {own && viewers !== null && <span class="hint">👁 {viewers}</span>}
        {own && (
          <button class="icon" aria-label="حذف استوری" onClick={async () => { await client.api.deleteStory(story.id); onClose(); }}>🗑</button>
        )}
        <button class="icon" onClick={onClose} aria-label="بستن">✕</button>
      </header>
      <div class="story-media">
        {story.media.kind === "video" ? (
          url && <video src={url} autoPlay playsInline onEnded={() => advance(1)} />
        ) : (
          <img src={url ?? story.media.thumbnail ?? ""} alt={story.caption ?? ""} />
        )}
        <button class="story-nav prev" aria-label="قبلی" onClick={() => advance(-1)} />
        <button class="story-nav next" aria-label="بعدی" onClick={() => advance(1)} />
      </div>
      {story.caption && <p class="story-caption">{story.caption}</p>}
    </div>
  );
}
