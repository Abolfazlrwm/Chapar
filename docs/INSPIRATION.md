# Product references

Chapar is a standalone messenger, not a Telegram client. New UI and feature code was written for this fork. No source or art was copied from these reference projects.

- [AstraGram Desktop](https://github.com/Kindness-Kismet/AstraGram-Desktop): per-device appearance controls, local folders, a mini player, a still-image message card and searchable settings. Chapar uses its own HTML/CSS/Canvas implementation, not native OS Mica or a platform screenshot blocker.
- [Element](https://element.io/blog/new-element-web-and-desktop-apps-have-distinct-element-x-vibes/): filter-oriented chat navigation.
- [Signal Desktop](https://support.signal.org/hc/en-us/articles/360036517511-Signal-Desktop-Keyboard-Shortcuts): keyboard-accessible actions. Chapar has its own shortcuts.
- [Cloudflare D1](https://developers.cloudflare.com/d1/sql-api/sql-statements/): SQLite FTS5; [Workers AI](https://developers.cloudflare.com/workers-ai/configuration/bindings/) and [R2](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) are optional service bindings. Their usage and pricing are governed by the provider, not by this fork. No model weights are redistributed.

Upstream code: [Abraneh by DarkPoesidon](https://github.com/DarkPoesidon/Abraneh), version 1.7.27, archive commit a853a89d79be4c24829a4f6280526b2182d6143b. See the root NOTICE, LICENSE, TRADEMARK.md and third-party notices.


### Theme references, 1.10

- [Telegram — Chat Themes](https://telegram.org/blog/chat-themes-interactive-emoji-read-receipts) inspired day/night variants and per-conversation choices. Chapar preserves the recipient’s own UI: a local color override is **not** sent to the other participant.
- [Telegram — Chat Backgrounds 2.0](https://telegram.org/blog/backgrounds-2-0) inspired patterned wallpaper options. The stationery drawings, icon, palettes and picker in this project are original to Chapar. No Telegram art, icons, code or branding were bundled.
- [Telegram — Custom Themes](https://telegram.org/blog/android-themes) inspired quick switching and style preview. Chapar style files carry a small set of named preferences rather than arbitrary design rules.
