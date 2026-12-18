// Copyright (c) 2026 Abolfazlrwm
// Mini music player with queue controls.
import { useState } from "preact/hooks";
import { formatDuration, formatNumber } from "../format";
import type { Player } from "../player";
import { useStore } from "../store";

const RATES = [1, 1.25, 1.5, 2];

export function PlayerBar({ player }: { player: Player }) {
  const state = useStore(player.store, (s) => s);
  const [showQueue, setShowQueue] = useState(false);
  const current = state.queue[state.index];
  if (!current) return null;
  return (
    <div class="player" role="region" aria-label="پخش‌کننده" data-testid="player">
      <button class="icon" onClick={() => player.previous()} aria-label="قبلی">⏮</button>
      <button class="icon play" onClick={() => player.toggle()} aria-label={state.playing ? "توقف" : "پخش"} data-testid="player-toggle">
        {state.playing ? "⏸" : "▶"}
      </button>
      <button class="icon" onClick={() => player.next()} aria-label="بعدی">⏭</button>
      <div class="player-body">
        <span class="name" data-testid="player-title">{current.name}</span>
        <input type="range" min={0} max={state.duration || 0} step={0.1} value={state.position}
          onInput={(e) => player.seek(Number(e.currentTarget.value))} aria-label="موقعیت" />
        <span class="hint">
          {formatDuration(state.position * 1000)} / {formatDuration(state.duration * 1000)} · {formatNumber(state.index + 1)}/{formatNumber(state.queue.length)}
        </span>
      </div>
      <button class="icon" onClick={() => player.toggleShuffle()} aria-pressed={state.shuffle} title="ترتیب تصادفی">{state.shuffle ? "🔀" : "➡"}</button>
      <button class="icon" onClick={() => player.cycleRepeat()} title="تکرار">{state.repeat === "one" ? "🔂" : state.repeat === "all" ? "🔁" : "↪"}</button>
      <button class="icon rate" onClick={() => player.setRate(RATES[(RATES.indexOf(state.rate) + 1) % RATES.length])} title="سرعت">
        {state.rate}×
      </button>
      <button class="icon" onClick={() => setShowQueue(!showQueue)} aria-label="صف پخش" data-testid="player-queue">☰</button>
      <button class="icon" onClick={() => player.stop()} aria-label="بستن">✕</button>
      {showQueue && (
        <ol class="queue">
          {state.queue.map((item, index) => (
            <li key={`${item.id}-${index}`} class={index === state.index ? "current" : ""}>
              <button class="link" onClick={() => void player.playQueue(state.queue, index)}>{item.name}</button>
              <button class="icon" onClick={() => player.remove(index)} aria-label="حذف از صف">✕</button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
