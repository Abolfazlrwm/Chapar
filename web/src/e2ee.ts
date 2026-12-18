// Copyright (c) 2026 Abolfazlrwm
// End-to-end encryption for secret chats (Web Crypto only, no dependencies).
//
// Every device owns a P-256 key pair; the private key is non-extractable and never
// leaves IndexedDB. A message is encrypted once with a random AES-256-GCM content
// key, and that key is wrapped for every active device of both participants with a
// key derived by ECDH + HKDF-SHA-256. The server stores only the envelope.
//
// Envelope (JSON, base64url fields):
//   { v: 1, f: sender key fingerprint, s: salt, i: iv, c: ciphertext,
//     k: { recipient fingerprint: iv ‖ wrapped content key } }
// The ciphertext is bound to the conversation, the sender and the message's
// client id (associated data), so the server cannot move or replay it.
import type { Api } from "./api";
import type { Attachment, DeviceKey, MediaKind } from "./types";

const VERSION = 1;
const LABEL = "chapar-e2ee-v1";
/** Server chunk size; each encrypted chunk carries a 16-byte GCM tag. */
export const CHUNK_BYTES = 512 * 1024;
const PLAIN_CHUNK = CHUNK_BYTES - 16;
const DIRECTORY_TTL_MS = 60_000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class E2eeError extends Error {
  constructor(public reason: "no-peer-device" | "not-for-device" | "unknown-sender" | "invalid", message: string) {
    super(message);
  }
}

/** Decryption keys of an attachment, carried inside the encrypted message. */
export interface SecretFile {
  key: string;
  iv: string;
}

/** An attachment of a secret message (real metadata lives only in the envelope). */
export type SecretAttachment = Attachment & { secret: SecretFile };

export interface SecretPayload {
  t?: string | null;
  a?: SecretAttachment[];
}

interface Envelope {
  v: number;
  f: string;
  s: string;
  i: string;
  c: string;
  k: Record<string, string>;
}

interface Identity {
  privateKey: CryptoKey;
  publicKey: string;
  fingerprint: string;
}

// ---------- encoding ----------

export function toBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i += 0x8000) binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function random(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Short stable id of a public key: base64url of the first 16 bytes of its SHA-256. */
export async function fingerprint(publicKey: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", fromBase64Url(publicKey));
  return toBase64Url(new Uint8Array(digest).subarray(0, 16));
}

// ---------- key storage (IndexedDB; CryptoKey objects are stored as-is) ----------

const DB_NAME = "chapar-e2ee";
const STORE = "keys";

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idb<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result as T);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

/** Forgets this device's key for an account (on logout). Secret history becomes unreadable here. */
export async function forgetDeviceKey(accountId: string): Promise<void> {
  localStorage.removeItem(registrationKey(accountId));
  await idb("readwrite", (store) => store.delete(accountId)).catch(() => undefined);
}

function registrationKey(accountId: string) {
  return `chapar2:e2ee-registered:${accountId}`;
}

// ---------- primitives ----------

async function importPublic(publicKey: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", fromBase64Url(publicKey), { name: "ECDH", namedCurve: "P-256" }, false, []);
}

async function wrappingKey(
  privateKey: CryptoKey,
  publicKey: string,
  salt: Uint8Array<ArrayBuffer>,
  info: string,
): Promise<CryptoKey> {
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: await importPublic(publicKey) }, privateKey, 256);
  const material = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: encoder.encode(info) },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function aesKey(raw: Uint8Array<ArrayBuffer>, usage: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, usage);
}

function messageData(conversationId: string, senderId: string, clientId: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`${LABEL}|${conversationId}|${senderId}|${clientId}`);
}

function wrapInfo(conversationId: string, senderFp: string, recipientFp: string): string {
  return `${LABEL}|wrap|${conversationId}|${senderFp}|${recipientFp}`;
}

// ---------- files ----------

/** Size of a file after per-chunk encryption. */
export function encryptedSize(plainSize: number): number {
  return plainSize + 16 * Math.max(1, Math.ceil(plainSize / PLAIN_CHUNK));
}

function chunkIv(base: Uint8Array, index: number): Uint8Array<ArrayBuffer> {
  const iv = new Uint8Array(12);
  iv.set(base.subarray(0, 8));
  new DataView(iv.buffer).setUint32(8, index);
  return iv;
}

export interface FileCipher {
  secret: SecretFile;
  /** Encrypted bytes of server chunk `index` (deterministic, so uploads can resume). */
  chunk(index: number): Promise<Blob>;
}

export async function fileCipher(file: Blob): Promise<FileCipher> {
  const rawKey = random(32);
  const base = random(8);
  const key = await aesKey(rawKey, ["encrypt"]);
  return {
    secret: { key: toBase64Url(rawKey), iv: toBase64Url(base) },
    async chunk(index) {
      const plain = await file.slice(index * PLAIN_CHUNK, (index + 1) * PLAIN_CHUNK).arrayBuffer();
      const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv: chunkIv(base, index) }, key, plain);
      return new Blob([sealed]);
    },
  };
}

export async function decryptFile(data: ArrayBuffer, secret: SecretFile, mime: string): Promise<Blob> {
  const key = await aesKey(fromBase64Url(secret.key), ["decrypt"]);
  const base = fromBase64Url(secret.iv);
  const parts: ArrayBuffer[] = [];
  for (let index = 0, offset = 0; offset < data.byteLength; index += 1, offset += CHUNK_BYTES) {
    const sealed = data.slice(offset, offset + CHUNK_BYTES);
    parts.push(await crypto.subtle.decrypt({ name: "AES-GCM", iv: chunkIv(base, index) }, key, sealed));
  }
  return new Blob(parts, { type: mime });
}

const fileUrls = new Map<string, Promise<string>>();

/** Downloads, decrypts and caches a secret attachment as an object URL. */
export function secretMediaUrl(api: Api, item: SecretAttachment): Promise<string> {
  const cached = fileUrls.get(item.id);
  if (cached) return cached;
  const promise = (async () => {
    const response = await fetch(api.url(`/v2/media/${item.id}/content`), {
      headers: api.token ? { authorization: `Bearer ${api.token}` } : {},
    });
    if (!response.ok) throw new Error(`download failed (${response.status})`);
    const blob = await decryptFile(await response.arrayBuffer(), item.secret, item.mime);
    return URL.createObjectURL(blob);
  })();
  fileUrls.set(item.id, promise);
  promise.catch(() => fileUrls.delete(item.id));
  return promise;
}

export function isSecret(item: Attachment): item is SecretAttachment {
  return Boolean((item as Partial<SecretAttachment>).secret);
}

/** Same classification the server applies to plain uploads. */
export function kindOf(file: Blob, voice: boolean): MediaKind {
  if (voice) return "voice";
  if (file.type.startsWith("image/")) return "photo";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  return "file";
}

// ---------- per-account engine ----------

export class E2ee {
  private identityPromise: Promise<Identity> | null = null;
  private directory = new Map<string, { at: number; keys: Promise<Array<DeviceKey & { fp: string }>> }>();

  constructor(private api: Api, private accountId: string) {}

  /** This device's key pair, created on first use. */
  identity(): Promise<Identity> {
    this.identityPromise ??= (async () => {
      let stored = await idb<{ privateKey: CryptoKey; publicKey: string } | undefined>("readonly", (store) =>
        store.get(this.accountId),
      );
      if (!stored) {
        const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
        const publicKey = toBase64Url(await crypto.subtle.exportKey("raw", pair.publicKey));
        stored = { privateKey: pair.privateKey, publicKey };
        await idb("readwrite", (store) => store.put(stored, this.accountId));
      }
      return { ...stored, fingerprint: await fingerprint(stored.publicKey) };
    })();
    this.identityPromise.catch(() => {
      this.identityPromise = null;
    });
    return this.identityPromise;
  }

  /** Publishes this device's public key for the current session (once per session). */
  async register(): Promise<void> {
    const me = await this.identity();
    const tag = `${me.fingerprint}:${(this.api.token ?? "").slice(-12)}`;
    if (localStorage.getItem(registrationKey(this.accountId)) === tag) return;
    await this.api.registerKey(me.publicKey);
    localStorage.setItem(registrationKey(this.accountId), tag);
    this.directory.delete(this.accountId);
  }

  /** Device keys of an account with their fingerprints (cached briefly). */
  keysOf(accountId: string, fresh = false): Promise<Array<DeviceKey & { fp: string }>> {
    const hit = this.directory.get(accountId);
    if (hit && !fresh && Date.now() - hit.at < DIRECTORY_TTL_MS) return hit.keys;
    const keys = this.api
      .deviceKeys(accountId)
      .then((list) => Promise.all(list.map(async (key) => ({ ...key, fp: await fingerprint(key.public_key) }))));
    this.directory.set(accountId, { at: Date.now(), keys });
    keys.catch(() => this.directory.delete(accountId));
    return keys;
  }

  /** True when `accountId` has at least one device that can receive secret messages. */
  async canReceive(accountId: string): Promise<boolean> {
    return (await this.keysOf(accountId, true)).some((key) => key.active);
  }

  async encrypt(conversationId: string, peerId: string, clientId: string, payload: SecretPayload): Promise<string> {
    await this.register();
    const me = await this.identity();
    const [mine, theirs] = await Promise.all([this.keysOf(this.accountId), this.keysOf(peerId, true)]);
    const peerKeys = theirs.filter((key) => key.active);
    if (!peerKeys.length) {
      throw new E2eeError("no-peer-device", "The other person has no device that supports secret chats yet");
    }
    const recipients = new Map<string, string>([[me.fingerprint, me.publicKey]]);
    for (const key of [...mine.filter((k) => k.active), ...peerKeys]) recipients.set(key.fp, key.public_key);

    const contentKey = random(32);
    const iv = random(12);
    const salt = random(16);
    const sealed = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: messageData(conversationId, this.accountId, clientId) },
      await aesKey(contentKey, ["encrypt"]),
      encoder.encode(JSON.stringify(payload)),
    );
    const wrapped: Record<string, string> = {};
    for (const [fp, publicKey] of recipients) {
      const wrapIv = random(12);
      const key = await wrappingKey(me.privateKey, publicKey, salt, wrapInfo(conversationId, me.fingerprint, fp));
      const sealedKey = await crypto.subtle.encrypt({ name: "AES-GCM", iv: wrapIv }, key, contentKey);
      wrapped[fp] = toBase64Url(concat(wrapIv, new Uint8Array(sealedKey)));
    }
    const envelope: Envelope = {
      v: VERSION,
      f: me.fingerprint,
      s: toBase64Url(salt),
      i: toBase64Url(iv),
      c: toBase64Url(sealed),
      k: wrapped,
    };
    return JSON.stringify(envelope);
  }

  async decrypt(conversationId: string, senderId: string, clientId: string, raw: string): Promise<SecretPayload> {
    let envelope: Envelope;
    try {
      envelope = JSON.parse(raw) as Envelope;
    } catch {
      throw new E2eeError("invalid", "Malformed envelope");
    }
    if (envelope.v !== VERSION) throw new E2eeError("invalid", "Unsupported envelope version");
    const me = await this.identity();
    const mine = envelope.k?.[me.fingerprint];
    if (!mine) throw new E2eeError("not-for-device", "Not encrypted for this device");

    let sender = (await this.keysOf(senderId)).find((key) => key.fp === envelope.f);
    sender ??= (await this.keysOf(senderId, true)).find((key) => key.fp === envelope.f);
    if (!sender) throw new E2eeError("unknown-sender", "Unknown sender device");

    try {
      const wrapped = fromBase64Url(mine);
      const key = await wrappingKey(
        me.privateKey,
        sender.public_key,
        fromBase64Url(envelope.s),
        wrapInfo(conversationId, envelope.f, me.fingerprint),
      );
      const contentKey = new Uint8Array(
        await crypto.subtle.decrypt({ name: "AES-GCM", iv: wrapped.subarray(0, 12) }, key, wrapped.subarray(12)),
      );
      const plain = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: fromBase64Url(envelope.i),
          additionalData: messageData(conversationId, senderId, clientId),
        },
        await aesKey(contentKey, ["decrypt"]),
        fromBase64Url(envelope.c),
      );
      return JSON.parse(decoder.decode(plain)) as SecretPayload;
    } catch {
      throw new E2eeError("invalid", "The message could not be decrypted");
    }
  }

  /**
   * Safety code for a secret chat: both people see the same 60 digits when no
   * one has tampered with the keys. Covers every device key of both accounts.
   */
  async safetyCode(peerId: string): Promise<string> {
    const [mine, theirs] = await Promise.all([this.keysOf(this.accountId, true), this.keysOf(peerId, true)]);
    const side = (id: string, keys: DeviceKey[]) =>
      `${id}:${keys.filter((key) => key.active).map((key) => key.public_key).sort().join(",")}`;
    const parts = [side(this.accountId, mine), side(peerId, theirs)].sort();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-512", encoder.encode(`${LABEL}|safety|${parts.join("|")}`)));
    let code = "";
    for (let i = 0; i < 12; i += 1) {
      const value = ((digest[i * 3] << 16) | (digest[i * 3 + 1] << 8) | digest[i * 3 + 2]) % 100000;
      code += value.toString().padStart(5, "0");
    }
    return code;
  }
}

/** Encrypted upload: the server sees only an opaque file of the encrypted size. */
export const SECRET_UPLOAD = { name: "encrypted.bin", mime: "application/octet-stream" } as const;
export { PLAIN_CHUNK };
