// Copyright (c) 2026 Abolfazlrwm
// Formatting helpers (Persian locale).

const time = new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("fa-IR", { month: "short", day: "numeric" });
const full = new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeStyle: "short" });
const digits = new Intl.NumberFormat("fa-IR");

export const formatTime = (ms: number) => time.format(ms);
export const formatFull = (ms: number) => full.format(ms);
export const formatNumber = (value: number) => digits.format(value);

export function formatListTime(ms: number): string {
  const date = new Date(ms);
  const now = new Date();
  return date.toDateString() === now.toDateString() ? time.format(ms) : day.format(ms);
}

export function formatSize(bytes: number): string {
  const units = ["بایت", "کیلوبایت", "مگابایت", "گیگابایت"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${digits.format(Math.round(value * 10) / 10)} ${units[unit]}`;
}

export function formatDuration(ms: number | null): string {
  if (!ms) return "";
  const total = Math.round(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

export function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? "").join("").toUpperCase() || "?";
}

const AVATAR_HUES = [12, 32, 145, 190, 210, 260, 290, 330];

export function avatarHue(id: string): number {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_HUES[hash % AVATAR_HUES.length];
}

export const KIND_LABEL: Record<string, string> = {
  photo: "📷 عکس",
  video: "🎬 ویدئو",
  audio: "🎵 موسیقی",
  voice: "🎤 پیام صوتی",
  file: "📄 فایل",
};

/** Splits text into plain parts and http(s) links. */
export function linkify(text: string): Array<{ text: string; href?: string }> {
  const parts: Array<{ text: string; href?: string }> = [];
  const pattern = /https?:\/\/[^\s<>"]+/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    let url = match[0];
    const trailing = /[.,;:!?)\]}'،؛؟»]+$/.exec(url)?.[0] ?? "";
    url = url.slice(0, url.length - trailing.length);
    const start = match.index ?? 0;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ text: url, href: url });
    last = start + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
