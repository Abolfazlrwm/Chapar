# Security

Please report vulnerabilities privately through GitHub's
[security advisories](https://github.com/Abolfazlrwm/Chapar/security/advisories/new), not in a
public issue. Include steps to reproduce and the affected version. You will get an answer within a
week.

## Design summary

- Session tokens are 256-bit random values; only their SHA-256 hash is stored.
- Passwords are hashed with PBKDF2-HMAC-SHA256 (100,000 iterations, per-user salt).
- Login attempts are throttled per username and per IP address.
- Media is only readable by its owner, members of conversations it was sent to, or story contacts;
  links for `<img>`/`<video>` are short-lived HMAC signatures.
- Uploaded files that a browser could execute (HTML, SVG, ...) are always served as downloads with
  a sandboxing Content-Security-Policy.
- Web Push payloads are end-to-end encrypted to the browser (RFC 8291); push endpoints are
  restricted to known push services.
- Ending a session closes its live connections and removes its push subscriptions.

## Secret chats (end-to-end encryption)

- Each device has a P-256 key pair; the private key is non-extractable and stays in IndexedDB. Only
  public keys are published (`PUT /v2/keys`).
- A message is encrypted with a random AES-256-GCM key, wrapped for every active device of both
  people with ECDH + HKDF-SHA-256. The ciphertext is bound to the conversation, sender and client id.
- Files are encrypted chunk by chunk on the device; the server sees only an opaque file and its size.
- A 60-digit safety code lets both people detect key substitution by the server.
- Limitations: static device keys (no forward secrecy / ratchet yet), and metadata such as who talks
  to whom, when, and file sizes remains visible to the server.

Ordinary (non-secret) chats are protected in transit (TLS) and at rest by Cloudflare, but they are
**not** end-to-end encrypted: the server operator can read them.
