# Changelog · فهرست تغییرات

Chapar is an independent, noncommercial fork of [Abraneh by DarkPoesidon](https://github.com/DarkPoesidon/Abraneh), maintained by Abolfazlrwm. Each version links to its full Persian release notes, which include upgrade steps and known limits.

## 1.17.0 · Native background transfers on Android

- With "Continue transfers after closing" on, the Android app hands approved uploads, downloads and saves to Android's WorkManager. They continue after the app is closed from recents, wait out a lost connection and resume where they stopped: uploads from the last part the server acknowledged (each part checked with SHA-256, the same message id, so no duplicate message), downloads from the last byte kept on the device. Progress shows in a notification; pause, resume and cancel still work from the app. Signing out, an ended session or a server change cancels the native jobs and deletes their private files. Browsers and the Windows app keep the earlier path. The transfer protocol is unchanged.
- GitHub Actions are pinned by commit to Node 24 releases; the Node 20 deprecation warnings are gone.
- Versions 1.8 to 1.15, built before this repository existed, are published as archived pre-releases with their own source snapshots.
- Tests: eight Android transfer engine tests against a mock server, three tests of the page-to-Android handoff across closing and reopening the page, and a stable synthetic camera for the call quality test.

[Release notes](docs/releases/1.17.0.fa.md)

## 1.16.1 · Camera recovery in video calls, photo editor fixes

- A camera that stops on its own during a video call (unplugged, taken by another app, switched off by the system, a driver error) now opens again in the same video channel, without renegotiating the call; a camera that is restarting gets a second try 2.5 seconds later. If it can't, the person is told, their frozen preview is hidden, and the camera button opens it again. A camera the person turned off stays off; a camera that stops during a screen share returns when sharing stops; a camera that keeps dropping waits for the person after three automatic tries; hanging up releases every camera opened during the call. Before, the picture stayed frozen for the rest of the call and the camera button could not bring it back.
- Photo editor: a half-second pause while typing text on a photo no longer takes the focus from the text box and loses what is typed next; one undo right after changing the text style now undoes it (a late typing timer used to add a duplicate step); the size estimate no longer keeps a stale size while measuring again.
- New browser test `camera-recovery.mjs` between two Chrome peers, and explicit typing-pause and undo checks in `editor.mjs`. Both fail on 1.16.0.
- The README no longer says distribution is unsigned: releases carry a signed `SHA256SUMS` and build provenance, and the APK is signed with the project's key.

[Release notes](docs/releases/1.16.1.fa.md)

## 1.16.0 · First public release (MVP)

- Screen sharing in video calls on the web and in the Windows app. The screen replaces the camera in the same video channel, so the call is not renegotiated; it works without a camera, returns to the camera when sharing stops, and the other side sees it whole and labelled.
- Album photos can be browsed in the viewer with previous and next buttons, arrow keys that follow the reading direction, and swipes, with a "2 of 5" counter.
- Automated builds: every change runs the server and installer tests on Linux, Windows and macOS, the interface tests in Chrome, the Windows app against a local server, and the APK on an Android emulator. An `installer-vX.Y.Z` tag publishes every package with `SHA256SUMS`, an Ed25519 signature and build provenance.
- The free local test package passes progressive playback through and includes a longer track to try it.
- Fixes: the jump-to-latest button rises above an open reply or edit bar instead of covering its cancel button; screen sharing in the Windows app has the permission it needs and still asks first; signing out in one tab now signs the other tabs out at once without a reload, and they follow if it opens another account; Android tests that failed by chance on Linux now behave the same on every OS.

[Release notes](docs/releases/1.16.0.fa.md)

## 1.15.0 · Media, albums and accounts

- Transfers continue after the app is closed and reopened, kept on the device only with consent and isolated per account and server.
- Progressive music and video playback through short-lived, single-file addresses.
- Telegram-style photo and video albums with ordering, captions, per-item retry and one atomic commit.
- A photo editor before sending: crop, rotate, flip, pen, eraser, Persian and English text, undo and size-aware export.
- Up to five accounts on one device with quick switching and unread counts for the others.
- Building the real apps found and fixed: the Android app no longer compiled (`UpdateHelper.java`), the new transfer notification would crash on Android 5, the Windows window grew at every start under fractional display scaling, and a file address could replace the Windows app's page.

[Release notes](docs/releases/1.15.0.fa.md)

## 1.14.0 · Weak internet and long chats

Pause and resume transfers in the same tab, a per-chat media cache, automatic download rules per connection type, a light mode with a bounded two-way reader, filtered global search, and adaptive outgoing call quality.

[Release notes](docs/releases/1.14.0.fa.md)

## 1.13.0 · Lower cost

Event-driven list and call updates in the browser with a polling fallback, conditional list snapshots that read no messages when nothing changed, unread counts capped at "99+", and direct delivery of static files.

[Release notes](docs/releases/1.13.0.fa.md)

## 1.12.0

A media gallery inside each chat, a queued music player, Chapar stickers, emoji and GIFs, management reports with CSV export, profile cards, 24-hour stories for chosen contacts, and command bots with a versioned API.

[Release notes](docs/releases/1.12.0.fa.md)

## 1.11.0

The black and amber Chapar look.

[Release notes](docs/releases/1.11.0.fa.md)

## 1.10.0

Themes: black and white plus amber, blue, jade, violet, rose and coral, each in day and night.

[Release notes](docs/releases/1.10.0.fa.md)

## 1.9.0

The Chapar desk (follow-ups, due items, unread and continuing chats), drafts kept while replying and editing, saved replies, and denser navigation.

[Release notes](docs/releases/1.9.0.fa.md)

## 1.8.0

The first Chapar preview: new name and identity, independent package and data identifiers, and the noncommercial license with credit to the original project.

[Release notes](docs/releases/1.8.0.fa.md)
