// Copyright (c) 2026 Abolfazlrwm
// Several signed-in accounts on one device, with quick switching.

export interface StoredAccount {
  id: string;
  username: string;
  display_name: string;
  token: string;
  api_base: string;
}

const LIST = "chapar2:accounts";
const ACTIVE = "chapar2:active";

export function listAccounts(): StoredAccount[] {
  try {
    return JSON.parse(localStorage.getItem(LIST) ?? "[]");
  } catch {
    return [];
  }
}

export function saveAccount(account: StoredAccount) {
  const others = listAccounts().filter((item) => item.id !== account.id);
  localStorage.setItem(LIST, JSON.stringify([...others, account]));
  localStorage.setItem(ACTIVE, account.id);
}

export function removeAccount(id: string) {
  localStorage.setItem(LIST, JSON.stringify(listAccounts().filter((item) => item.id !== id)));
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("chapar2:") && key.endsWith(`:${id}`)) localStorage.removeItem(key);
  }
  if (localStorage.getItem(ACTIVE) === id) {
    const next = listAccounts()[0];
    if (next) localStorage.setItem(ACTIVE, next.id);
    else localStorage.removeItem(ACTIVE);
  }
}

export function activeAccount(): StoredAccount | null {
  const id = localStorage.getItem(ACTIVE);
  return listAccounts().find((item) => item.id === id) ?? listAccounts()[0] ?? null;
}

export function setActive(id: string) {
  localStorage.setItem(ACTIVE, id);
}

export function deviceName(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} · ${os}` : browser;
}

/** True inside the desktop (Tauri) or Android shell, where the page origin is not the server. */
export function isEmbedded(): boolean {
  return location.protocol === "tauri:" || ["tauri.localhost", "appassets.androidplatform.net"].includes(location.hostname);
}

const LAST_SERVER = "chapar2:last-server";

export function rememberServer(base: string) {
  if (base) localStorage.setItem(LAST_SERVER, base);
}

/** API origin: `?api=` for development, the last server in the apps, otherwise the page origin. */
export function defaultApiBase(): string {
  const param = new URLSearchParams(location.search).get("api");
  if (param) return param.replace(/\/$/, "");
  return isEmbedded() ? localStorage.getItem(LAST_SERVER) ?? "" : "";
}
