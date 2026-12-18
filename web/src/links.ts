// Copyright (c) 2026 Abolfazlrwm
// Cache of signed media links (they stay valid for hours and are stable per hour).
import type { Api } from "./api";

const cache = new Map<string, { url: string; expires: number }>();
const inflight = new Map<string, Promise<string>>();

export function mediaUrl(api: Api, id: string): Promise<string> {
  const hit = cache.get(id);
  if (hit && hit.expires - Date.now() > 60_000) return Promise.resolve(hit.url);
  const running = inflight.get(id);
  if (running) return running;
  const promise = api
    .mediaLink(id)
    .then((link) => {
      const url = api.url(link.url);
      cache.set(id, { url, expires: link.expires_at });
      return url;
    })
    .finally(() => inflight.delete(id));
  inflight.set(id, promise);
  return promise;
}
