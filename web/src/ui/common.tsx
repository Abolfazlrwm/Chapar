// Copyright (c) 2026 Abolfazlrwm
// Small shared components.
import type { ComponentChildren } from "preact";
import { avatarHue, initials } from "../format";

export function Avatar({ id, name, size = 44 }: { id: string; name: string; size?: number }) {
  return (
    <span
      class="avatar"
      style={{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.38)}px`, "--hue": avatarHue(id) }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose(): void; children: ComponentChildren }) {
  return (
    <div class="modal-backdrop" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div class="modal" role="dialog" aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button class="icon" onClick={onClose} aria-label="بستن">✕</button>
        </header>
        <div class="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Spinner() {
  return <span class="spinner" role="progressbar" aria-label="در حال بارگذاری" />;
}
