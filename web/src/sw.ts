// Copyright (c) 2026 Abolfazlrwm
// Service worker: offline app shell and push notifications.
/// <reference lib="webworker" />
declare const self: ServiceWorkerGlobalScope;
export {};

const SHELL = "chapar2-shell-v2";
const ASSETS = ["/", "/index.html", "/app.js", "/styles.css", "/manifest.webmanifest", "/icon.svg", "/icon-192.png"];

const LABELS: Record<string, string> = {
  photo: "📷 عکس",
  video: "🎬 ویدئو",
  audio: "🎵 موسیقی",
  voice: "🎤 پیام صوتی",
  file: "📄 فایل",
};

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== SHELL).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

// App shell: network first (fresh code), cache as fallback when offline.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/v2/")) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok && ASSETS.includes(url.pathname)) {
          const copy = response.clone();
          void caches.open(SHELL).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(async () => (await caches.match(event.request)) ?? (await caches.match("/index.html")) ?? Response.error()),
  );
});

self.addEventListener("push", (event) => {
  let data: { conversation_id?: string; preview?: string | null; attachment_kind?: string | null; secret?: boolean } = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    // Ignore malformed payloads.
  }
  const body = data.secret
    ? "🔒 پیام محرمانهٔ جدید"
    : data.preview || (data.attachment_kind ? LABELS[data.attachment_kind] : "") || "پیام جدید";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      if (clients.some((client) => client.visibilityState === "visible" && client.focused)) return;
      return self.registration.showNotification("چاپار", {
        body,
        tag: data.conversation_id ?? "chapar",
        icon: "/icon.svg",
        badge: "/icon.svg",
        data: { conversation_id: data.conversation_id },
      });
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const id = (event.notification.data as { conversation_id?: string } | null)?.conversation_id;
  const target = id ? `/#/c/${id}` : "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clients) => {
      const existing = clients[0] as WindowClient | undefined;
      if (existing) {
        await existing.focus();
        return existing.navigate(target);
      }
      return self.clients.openWindow(target);
    }),
  );
});
