# Chapar / user guide

### 1.17 · Background transfers on Android

1. **Transfers continue with the app closed.** In the Android app, the first time you send or receive a file larger than 1 MB, Chapar asks whether Android may keep the file temporarily and continue the transfer. With Continue in background, sending and receiving go on even after you close the app from recents, with progress in a notification. A lost connection pauses the transfer, which resumes where it stopped. Save also puts files in Downloads in the background. Change this under Main menu → Data and storage → Transfers.
2. **Good to know.** Force-stopping the app in Android settings stops transfers until you open it again, and battery saving may slow them. An album is committed when you reopen the app. Signing out cancels that account's native transfers and deletes their temporary files. This needs an HTTPS server.

### 1.16 · Screen sharing, album browsing and camera recovery

1. **Share your screen in a video call.** On the web or in the Windows app, tap Share screen and pick a screen or window. It replaces your camera without dropping the call; the other person sees it whole, labelled as your screen. Stop sharing, or the browser's own Stop sharing bar, brings the camera back. Close private messages and notifications first: everything on the screen is visible. The Windows app asks before every share and, with several monitors, which one. The Android app and voice calls do not offer it.
2. **Browse an album.** Tap a photo in an album, then step with the side buttons, the arrow keys or a swipe; the counter shows where you are, like "2 of 5". Tap to zoom; while zoomed, a drag does not change the photo.
3. **Camera recovery (1.16.1).** If your camera stops during a call, for example a USB camera is unplugged or another app takes it, Chapar opens it again without dropping the call. If it can't, you see "The camera stopped"; fix the cause (plug the camera in or close the other app) and tap Turn camera on. A camera you turned off yourself stays off until you turn it on.

### 1.15 · Durable transfers, streaming, albums, photo editing and accounts

1. **Transfers that survive closing the app.** The first time you send or receive a file over 1 MiB, Chapar asks whether it should continue after the app closes. If you agree, the file stays only on this device and resumes from the remaining part when you reopen Chapar with the same account. A file being sent appears in the chat with a progress ring: tap it to pause or resume; Cancel discards it; Retry appears after repeated failures. Change the answer, see kept storage or delete it in Data and storage → Transfers. Browsers stop when the page closes; the Android app keeps going while it is alive in the background (with a progress notification); on Windows, closing the window keeps Chapar in the tray.
2. **Streaming.** Audio and video files have a play button. Music opens in the queue player and video in a viewer within seconds; the grey bar shows what is buffered and seeking downloads only that part. Data and storage → Data → Play while downloading: Always, Wi-Fi only or Off. Files already on the device play offline.
3. **Albums.** Pick, drop or paste several photos and videos. Reorder by dragging or with the arrows, remove with ×, edit with ✎ and add one caption. Other files are sent separately; every ten items make one album. If an item fails, use ↻ or × on its tile; nothing else is sent twice. Delete, reply and forward apply to the whole album.
4. **Photo editor.** Tap Edit in the photo preview, or ✎ on an album card: crop with a ratio, rotate, flip, draw with colours and sizes, erase, add Persian or English text (plain, box or outline; drag to move), undo and redo, and hold Original to compare. Choose the sending quality at the bottom; Small suits slow links and the final size is shown. Done replaces the photo; the original is never changed and editing again starts from it with your previous edits.
5. **Accounts.** Main menu → Add account keeps the current account signed in and shows the sign-in screen with a Back button. Accounts are listed at the top of the menu: tap one to switch; a number shows its unread messages and a dot on the menu button means another account has some. × signs an account that is not open out of this device. Drafts, theme, outbox, albums and kept transfers are separate per account. Native Android and Windows notifications follow the open account; browser notifications name their account and open it.

### 1.14 · Data and storage, search and calls

1. **File transfers.** In an ordinary chat, attach and confirm a file, or tap a received file to download it. Open Data and storage → Transfers for pause, resume and cancel across chats. A download can continue at the last received byte. Uploads larger than 1 MiB retry from an acknowledged part. Smaller uploads retry as one request. Keep the tab open; a reload, logout, discarded tab or browser restart loses transfer state. Inactive server staging expires after an hour. Native Android saving is separate from the browser queue.
2. **Storage.** Settings → Data and storage → Storage. Set a budget and idle lifetime. Expand a chat to clear one type, an entire chat or all reusable in-memory copies. This is not total RAM or server storage. Active players and open previews have their own lifetime. Clearing does not delete messages, server media or saved downloads. The cache resets on logout or close; only device preferences persist.
3. **Data.** Set types and a size limit for Wi-Fi, Cellular and Unknown. If a browser cannot identify the network, Unknown applies. Normal prefetches eligible visible attachments without autoplay. Saver permits enabled still photos up to 128 KiB. Manual, OS data saver and 2G stop automatic attachment downloads, not all app traffic. A disabled cache permits only automatic in-view images and GIFs, subject to these rules.
4. **Performance.** At the bottom of Storage try Lite for less motion and a smaller window. Browse earlier or later pages or use the down arrow to rejoin the live tail. No history is removed from the server.
5. **Search all chats.** Filter by chat, a name fragment, exact handle such as `@sara`, Me only, type and local date range. The final day is included. Supply 2–100 characters or leave the text empty with a filter. Check older candidates if a filtered page is empty. Select a result to seek directly. Search covers ordinary messages and filenames, not attachment contents or end-to-end encrypted chats.
6. **Calls.** Set the default quality under Data. A call can override it temporarily. On compatible browsers a sustained bad link may pause outgoing video, then recover gradually. Send audio only controls transmission, not incoming video or camera capture; use the camera button to switch off your camera. Adaptation does not toggle your mute or camera selection.

### Other features

- A live browser connection signals updates and incoming calls. If it drops, the foreground tab returns to periodic checks. A hidden tab suspends routine checks; enable notifications for background calls. A 99+ badge means at least 100 unread messages and does not limit chat history.

- Open ordinary Chat tools or the chat menu for shared media. Photos, videos, audio, files and links use loaded history first. Check earlier pages on demand. Local search never sends a query to a search engine.
- Select Audio for Play all or add a track to the in-memory queue. Use Music player from the main menu to add local audio without uploading it. The queue supports repeat, shuffle, speed, volume, reordering and a mini player. Playback support varies by codec and device.
- Chat tools also opens stickers, emoji and original GIFs. Send a sticker alone. Personal packs stay on the device; sending a personal item shares an image after confirmation.
- Stories & profile: share a status, link and a 24-hour text/photo story with selected direct correspondents only. A story view is counted when opened. Stories and profile cards are server content, not end-to-end encrypted.
- Open Chapar bots from the menu, create a private command, then try it. Opening from a chat enables Insert draft. No bot can send automatically. Only explicit input goes to a bound service after consent.
- A disconnected open chat queues text locally, not uploads. Clearing browser data can lose the queue. Check for a manual retry prompt after repeated failures.


Open a trusted server in a browser. Use its invitation link when required. Switch languages on the login screen. Install the PWA using the browser menu. Use the sliders icon for Chapar Studio, color previews, local rule-based folders and keyboard shortcuts. Ctrl+Shift+F searches ordinary messages. In a conversation open the grid beside the composer to schedule, set a deletion timer, create a poll, view links or review highlights. The menu of a text message exports a local PNG with the name omitted by default. Local highlights use loaded messages only. When enabled by the operator, Cloudflare AI requests are individually confirmed. Poll identity is visible to the server. Deletion timers run from send time; copies, notifications and backups may survive.

Ordinary conversations are not end-to-end encrypted. Experimental text-only MLS chats have separate controls. The UI is served by your operator. Based on [Abraneh by DarkPoesidon](https://github.com/DarkPoesidon/Abraneh); modified by Abolfazlrwm.


### New in 1.9 · Chapar Desk

The Desk replaces the empty desktop view. Use the tiles icon above the list or Alt+J to see unread conversations, drafts and follow-ups. The filter button shows all filters and folders, including ones that do not fit on a narrow screen. On desktop drag the separator or focus it and press an arrow key. Enter or double-click restores the default width.

Use Follow up on an ordinary message to add one of up to 100 local references. Select a deadline or keep it untimed. Click the title to jump to the message or the check mark to complete a task; Undo is briefly available. Due badges update in the open app, not via background notifications. The original must still be accessible. Secure, temporary, pending and deleted messages are excluded. Only chat ID, message ID and dates are retained for each follow-up.

Start a line with `/` to find canned replies, or type `@` in a group to find members by display name or username. Select with arrows and insert with Enter, Tab or a tap. Escape dismisses the list. Insertion does not send a message. Create up to 24 personal replies on the Desk. Their text is stored locally; do not put sensitive information there. Explicit sign-out or clearing site data removes local follow-ups and replies. Neither list is synced or part of the server backup. The pending draft is restored after canceling or completing an edit in the same conversation.


### Appearance in 1.10

In the main menu open **Theme and background** (Ctrl+/). Switch day/night with Alt+N. Use System to go back to device appearance. White or Black sets a neutral look. Amber, Blue, Jade, Violet, Rose and Coral work with either brightness. Plain, Sketch, Dots and Grid wallpapers are independent of color. In a regular chat select **Chat theme** from the tools grid beside the message field, or switch to **This chat** in the picker. The override follows app brightness. Use **Use app theme** to clear it. Up to 200 overrides are kept locally by chat ID. Neither messages nor overrides are sent to the other participant or included in exported styles. Old styles can be imported; Lagoon maps to Plain, Dusk to Sketch.


### 1.11 — Plain black and Chapar Amber

Fresh profiles default to Plain black, with no pattern and translucency off. Existing choices remain available. Use the two shortcuts above the app-wide color selector to apply Plain black or Chapar Amber. They change brightness, color, wallpaper and translucency, not your spacing, preview text, folders, bubble shape or per-chat overrides. Select System for automatic brightness, or Use app theme inside a conversation to remove its override.
