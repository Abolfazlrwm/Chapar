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

Messages are protected in transit (TLS) and at rest by Cloudflare, but ordinary chats are **not**
end-to-end encrypted: the server operator can read them.
