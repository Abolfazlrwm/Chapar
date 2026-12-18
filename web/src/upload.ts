// Copyright (c) 2026 Abolfazlrwm
// Resumable chunked uploads with parallel chunks, retries and progress.
import type { Api } from "./api";
import { CHUNK_BYTES, SECRET_UPLOAD, encryptedSize, fileCipher, kindOf, type SecretAttachment } from "./e2ee";
import type { MediaView } from "./types";

const PARALLEL = 3;
const THUMB_SIZE = 96;

export interface UploadOptions {
  voice?: boolean;
  asFile?: boolean;
  durationMs?: number;
  onProgress?(fraction: number): void;
  signal?: AbortSignal;
  /** Produces the bytes of chunk `index` (default: a slice of the file). */
  chunk?(index: number): Promise<Blob>;
}

export async function imageInfo(file: File): Promise<{ width: number; height: number; thumbnail: string } | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, THUMB_SIZE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const thumbnail = canvas.toDataURL("image/webp", 0.6);
    return { width: bitmap.width, height: bitmap.height, thumbnail: thumbnail.length < 24_000 ? thumbnail : "" };
  } catch {
    return null;
  }
}

export async function videoInfo(file: File): Promise<{ width: number; height: number; durationMs: number; thumbnail: string } | null> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "metadata";
    video.src = url;
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = reject;
      setTimeout(reject, 5000);
    });
    const scale = Math.min(1, THUMB_SIZE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
    const thumbnail = canvas.toDataURL("image/webp", 0.6);
    return {
      width: video.videoWidth,
      height: video.videoHeight,
      durationMs: Math.round(video.duration * 1000) || 0,
      thumbnail: thumbnail.length < 24_000 ? thumbnail : "",
    };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function uploadFile(api: Api, file: File, options: UploadOptions = {}): Promise<MediaView> {
  const meta: Record<string, unknown> = {
    name: file.name || "file",
    mime: file.type || "application/octet-stream",
    size: file.size,
    voice: Boolean(options.voice),
    as_file: Boolean(options.asFile),
  };
  if (options.durationMs) meta.duration_ms = options.durationMs;
  if (!options.asFile && file.type.startsWith("image/")) {
    const info = await imageInfo(file);
    if (info) Object.assign(meta, { width: info.width, height: info.height, thumbnail: info.thumbnail || undefined });
  } else if (!options.asFile && file.type.startsWith("video/")) {
    const info = await videoInfo(file);
    if (info) {
      Object.assign(meta, {
        width: info.width,
        height: info.height,
        duration_ms: info.durationMs || undefined,
        thumbnail: info.thumbnail || undefined,
      });
    }
  }
  const media = await api.createMedia(meta);
  return resume(api, media, file, options);
}

/** Uploads every chunk the server does not have yet, then completes. */
export async function resume(api: Api, media: MediaView, file: Blob, options: UploadOptions = {}): Promise<MediaView> {
  const have = new Set(media.received_chunks ?? []);
  const pending = Array.from({ length: media.chunk_count }, (_, index) => index).filter((index) => !have.has(index));
  let done = have.size;
  options.onProgress?.(done / media.chunk_count);
  const worker = async () => {
    for (let index = pending.shift(); index !== undefined; index = pending.shift()) {
      const start = index * media.chunk_size;
      const data = options.chunk ? await options.chunk(index) : file.slice(start, start + media.chunk_size);
      await api.putChunk(media.id, index, data, options.signal);
      done += 1;
      options.onProgress?.(done / media.chunk_count);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, pending.length) }, worker));
  return api.completeMedia(media.id);
}

/**
 * Uploads a file for a secret chat. The file is encrypted chunk by chunk on this
 * device; the server only learns its encrypted size. Name, type, dimensions and the
 * thumbnail travel inside the encrypted message instead.
 */
export async function uploadSecretFile(api: Api, file: File, options: UploadOptions = {}): Promise<SecretAttachment> {
  const kind = options.asFile ? "file" : kindOf(file, Boolean(options.voice));
  const attachment: SecretAttachment = {
    id: "",
    kind,
    name: file.name || "file",
    mime: file.type || "application/octet-stream",
    size: file.size,
    width: null,
    height: null,
    duration_ms: options.durationMs ?? null,
    thumbnail: null,
    secret: { key: "", iv: "" },
  };
  if (kind === "photo") {
    const info = await imageInfo(file);
    if (info) Object.assign(attachment, { width: info.width, height: info.height, thumbnail: info.thumbnail || null });
  } else if (kind === "video") {
    const info = await videoInfo(file);
    if (info) {
      Object.assign(attachment, {
        width: info.width,
        height: info.height,
        duration_ms: info.durationMs || null,
        thumbnail: info.thumbnail || null,
      });
    }
  }
  const cipher = await fileCipher(file);
  const media = await api.createMedia({ ...SECRET_UPLOAD, size: encryptedSize(file.size), as_file: true });
  if (media.chunk_size !== CHUNK_BYTES) throw new Error("unexpected server chunk size");
  const done = await resume(api, media, file, { ...options, chunk: (index) => cipher.chunk(index) });
  return { ...attachment, id: done.id, secret: cipher.secret };
}
