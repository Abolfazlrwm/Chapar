// Copyright (c) 2026 Abolfazlrwm
// Browser push subscription management.
import type { Api } from "./api";

function key(accountId: string) {
  return `chapar2:push:${accountId}`;
}

export function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function pushEnabled(accountId: string): boolean {
  return Boolean(localStorage.getItem(key(accountId)));
}

export async function enablePush(api: Api, accountId: string): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("اجازهٔ نمایش اعلان داده نشد");
  const { public_key } = await api.pushKey();
  const registration = await navigator.serviceWorker.ready;
  const applicationServerKey = Uint8Array.from(atob(public_key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  }
  const saved = await api.subscribePush(subscription.toJSON());
  localStorage.setItem(key(accountId), saved.id);
}

export async function disablePush(api: Api, accountId: string): Promise<void> {
  const id = localStorage.getItem(key(accountId));
  localStorage.removeItem(key(accountId));
  if (id) await api.unsubscribePush(id).catch(() => undefined);
}
