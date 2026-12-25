// Copyright (c) 2026 Abolfazlrwm
// Music player with a queue, shared across the whole app.
import type { Api } from "./api";
import { isSecret, secretMediaUrl } from "./e2ee";
import { mediaUrl } from "./links";
import { Store } from "./store";
import type { Attachment } from "./types";

export interface PlayerState {
  queue: Attachment[];
  index: number;
  playing: boolean;
  position: number;
  duration: number;
  rate: number;
  repeat: "off" | "all" | "one";
  shuffle: boolean;
}

export class Player {
  readonly store = new Store<PlayerState>({
    queue: [],
    index: -1,
    playing: false,
    position: 0,
    duration: 0,
    rate: 1,
    repeat: "off",
    shuffle: false,
  });
  private audio = new Audio();

  constructor(private api: Api) {
    this.audio.preload = "metadata";
    this.audio.ontimeupdate = () => this.store.set({ position: this.audio.currentTime });
    this.audio.ondurationchange = () => this.store.set({ duration: this.audio.duration || 0 });
    this.audio.onplay = () => this.store.set({ playing: true });
    this.audio.onpause = () => this.store.set({ playing: false });
    this.audio.onended = () => this.ended();
    if ("mediaSession" in navigator) {
      navigator.mediaSession.setActionHandler("play", () => void this.audio.play());
      navigator.mediaSession.setActionHandler("pause", () => this.audio.pause());
      navigator.mediaSession.setActionHandler("nexttrack", () => this.next());
      navigator.mediaSession.setActionHandler("previoustrack", () => this.previous());
      navigator.mediaSession.setActionHandler("seekto", (details) => details.seekTime !== undefined && this.seek(details.seekTime));
    }
  }

  get current(): Attachment | null {
    const { queue, index } = this.store.get();
    return queue[index] ?? null;
  }

  /** Plays `queue[index]`, replacing the queue. */
  async playQueue(queue: Attachment[], index: number) {
    this.store.set({ queue, index });
    await this.load();
  }

  enqueue(item: Attachment) {
    this.store.set((state) => ({ queue: [...state.queue, item], index: state.index < 0 ? 0 : state.index }));
    if (this.store.get().queue.length === 1) void this.load();
  }

  remove(index: number) {
    const { queue, index: currentIndex } = this.store.get();
    const next = queue.filter((_, i) => i !== index);
    if (index === currentIndex) {
      this.store.set({ queue: next, index: Math.min(index, next.length - 1) });
      if (next.length) void this.load();
      else this.stop();
    } else {
      this.store.set({ queue: next, index: index < currentIndex ? currentIndex - 1 : currentIndex });
    }
  }

  private async load() {
    const item = this.current;
    if (!item) return;
    this.audio.src = isSecret(item) ? await secretMediaUrl(this.api, item) : await mediaUrl(this.api, item.id);
    this.audio.playbackRate = this.store.get().rate;
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: item.name, artist: "چاپار" });
    }
    await this.audio.play().catch(() => undefined);
  }

  toggle() {
    if (this.audio.paused) void this.audio.play();
    else this.audio.pause();
  }

  seek(seconds: number) {
    this.audio.currentTime = Math.max(0, Math.min(seconds, this.audio.duration || seconds));
  }

  setRate(rate: number) {
    this.audio.playbackRate = rate;
    this.store.set({ rate });
  }

  cycleRepeat() {
    const order: PlayerState["repeat"][] = ["off", "all", "one"];
    this.store.set((state) => ({ repeat: order[(order.indexOf(state.repeat) + 1) % order.length] }));
  }

  toggleShuffle() {
    this.store.set((state) => ({ shuffle: !state.shuffle }));
  }

  next() {
    const { queue, index, shuffle, repeat } = this.store.get();
    if (!queue.length) return;
    let next = shuffle ? Math.floor(Math.random() * queue.length) : index + 1;
    if (next >= queue.length) {
      if (repeat !== "all") return this.audio.pause();
      next = 0;
    }
    this.store.set({ index: next });
    void this.load();
  }

  previous() {
    if (this.audio.currentTime > 3) return this.seek(0);
    const { index } = this.store.get();
    if (index > 0) {
      this.store.set({ index: index - 1 });
      void this.load();
    }
  }

  private ended() {
    if (this.store.get().repeat === "one") {
      this.seek(0);
      void this.audio.play();
    } else {
      this.next();
    }
  }

  stop() {
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.store.set({ queue: [], index: -1, playing: false, position: 0, duration: 0 });
  }
}

/** The active player and how to build a queue around a clicked track. */
export const playback: { player: Player | null; queueFor: ((item: Attachment) => Attachment[]) | null } = {
  player: null,
  queueFor: null,
};

export function playTrack(item: Attachment, queue?: Attachment[]) {
  const player = playback.player;
  if (!player) return;
  const list = queue ?? playback.queueFor?.(item) ?? [item];
  const index = Math.max(0, list.findIndex((entry) => entry.id === item.id));
  void player.playQueue(list.length ? list : [item], index);
}
