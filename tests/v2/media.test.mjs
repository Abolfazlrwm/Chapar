// Copyright (c) 2026 Abolfazlrwm
// End-to-end tests for chunked uploads, streaming downloads, albums and the
// shared-media gallery.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { BASE, api, clientId, connect, isEvent, mf, register, startServer, stopServer } from "./harness.mjs";

before(startServer);
after(stopServer);

const CHUNK = 512 * 1024;
const THUMB = "data:image/webp;base64,UklGRhIAAABXRUJQVlA4TAYAAAAvAAAAAAfQ//73v/+BiOh/AAA=";

async function putChunk(token, id, index, bytes, checksum = true) {
  const headers = { authorization: `Bearer ${token}` };
  if (checksum) headers["x-chunk-sha256"] = createHash("sha256").update(bytes).digest("hex");
  const response = await mf.dispatchFetch(`${BASE}/v2/media/${id}/chunks/${index}`, {
    method: "PUT",
    headers,
    body: bytes,
  });
  return { status: response.status, body: await response.json() };
}

/** Creates, uploads and completes a file; returns the media view. */
async function upload(token, { name, mime, bytes, ...extra }) {
  const created = await api("POST", "/v2/media", { token, body: { name, mime, size: bytes.length, ...extra } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  for (let index = 0; index * CHUNK < bytes.length; index += 1) {
    const put = await putChunk(token, created.body.id, index, bytes.subarray(index * CHUNK, (index + 1) * CHUNK));
    assert.equal(put.status, 200, JSON.stringify(put.body));
  }
  const done = await api("POST", `/v2/media/${created.body.id}/complete`, { token });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  return done.body;
}

async function download(path, headers = {}) {
  const response = await mf.dispatchFetch(`${BASE}${path}`, { headers });
  const body = Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, body };
}

async function directChat(a, b) {
  const res = await api("POST", "/v2/conversations", { token: a.token, body: { kind: "direct", peer_id: b.account.id } });
  return res.body.id;
}

describe("Chapar 2 media", () => {
  test("resumable chunked upload with validation and integrity checks", async () => {
    const user = await register("upl");
    const bytes = randomBytes(CHUNK * 2 + 176_123);
    const created = await api("POST", "/v2/media", {
      token: user.token,
      body: { name: "C:\\fakepath\\گزارش.bin", mime: "application/x-custom", size: bytes.length },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.name, "گزارش.bin");
    assert.equal(created.body.kind, "file");
    assert.equal(created.body.status, "uploading");
    assert.equal(created.body.chunk_count, 3);
    assert.deepEqual(created.body.received_chunks, []);
    const id = created.body.id;
    const chunk = (i) => bytes.subarray(i * CHUNK, (i + 1) * CHUNK);

    // Out of order, as a resumed upload would do.
    assert.equal((await putChunk(user.token, id, 2, chunk(2))).status, 200);
    const first = await putChunk(user.token, id, 0, chunk(0));
    assert.deepEqual(first.body, { index: 0, received: 2 });
    const status = await api("GET", `/v2/media/${id}`, { token: user.token });
    assert.deepEqual(status.body.received_chunks, [0, 2]);

    const wrongSize = await putChunk(user.token, id, 1, chunk(1).subarray(10));
    assert.equal(wrongSize.status, 400);
    const badSum = await mf.dispatchFetch(`${BASE}/v2/media/${id}/chunks/1`, {
      method: "PUT",
      headers: { authorization: `Bearer ${user.token}`, "x-chunk-sha256": "00".repeat(32) },
      body: chunk(1),
    });
    assert.equal(badSum.status, 400);
    assert.equal((await putChunk(user.token, id, 9, chunk(1))).status, 400, "index out of range");

    const early = await api("POST", `/v2/media/${id}/complete`, { token: user.token });
    assert.equal(early.status, 409);
    assert.match(early.body.error.message, /1 chunk/);

    const stranger = await register("strg");
    assert.equal((await putChunk(stranger.token, id, 1, chunk(1))).status, 404, "only the owner uploads");

    assert.equal((await putChunk(user.token, id, 1, chunk(1), false)).status, 200);
    const done = await api("POST", `/v2/media/${id}/complete`, { token: user.token });
    assert.equal(done.body.status, "ready");
    assert.equal(done.body.received_chunks, undefined);
    const again = await api("POST", `/v2/media/${id}/complete`, { token: user.token });
    assert.equal(again.status, 200, "complete is idempotent");
    assert.equal((await putChunk(user.token, id, 0, chunk(0))).status, 409, "no writes after completion");

    // Full download is byte-identical and served as a download (not inline).
    const full = await download(`/v2/media/${id}/content`, { authorization: `Bearer ${user.token}` });
    assert.equal(full.status, 200);
    assert.ok(full.body.equals(bytes));
    assert.equal(full.headers.get("content-type"), "application/octet-stream");
    assert.match(full.headers.get("content-disposition"), /^attachment; .*filename\*=UTF-8''/);
    assert.equal(full.headers.get("content-security-policy"), "default-src 'none'; sandbox");
    assert.equal(full.headers.get("accept-ranges"), "bytes");

    // Ranges across a chunk boundary, suffix ranges and unsatisfiable ranges.
    const auth = { authorization: `Bearer ${user.token}` };
    const span = await download(`/v2/media/${id}/content`, { ...auth, range: `bytes=${CHUNK - 50}-${CHUNK + 49}` });
    assert.equal(span.status, 206);
    assert.equal(span.headers.get("content-range"), `bytes ${CHUNK - 50}-${CHUNK + 49}/${bytes.length}`);
    assert.ok(span.body.equals(bytes.subarray(CHUNK - 50, CHUNK + 50)));
    const tail = await download(`/v2/media/${id}/content`, { ...auth, range: "bytes=-1000" });
    assert.ok(tail.body.equals(bytes.subarray(bytes.length - 1000)));
    const beyond = await download(`/v2/media/${id}/content`, { ...auth, range: `bytes=${bytes.length}-` });
    assert.equal(beyond.status, 416);
    assert.equal(beyond.headers.get("content-range"), `bytes */${bytes.length}`);

    const etag = full.headers.get("etag");
    const cached = await download(`/v2/media/${id}/content`, { ...auth, "if-none-match": etag });
    assert.equal(cached.status, 304, "unchanged files are not re-sent");

    // Unsent uploads can be deleted.
    assert.equal((await api("DELETE", `/v2/media/${id}`, { token: user.token })).status, 204);
    assert.equal((await api("GET", `/v2/media/${id}`, { token: user.token })).status, 404);
  });

  test("rejects invalid uploads", async () => {
    const user = await register("bad");
    const empty = await api("POST", "/v2/media", { token: user.token, body: { name: "x", size: 0 } });
    assert.equal(empty.status, 400);
    const huge = await api("POST", "/v2/media", { token: user.token, body: { name: "x", size: 200 * 1024 * 1024 } });
    assert.equal(huge.status, 413);
    const thumb = await api("POST", "/v2/media", {
      token: user.token,
      body: { name: "x.png", mime: "image/png", size: 10, thumbnail: "javascript:alert(1)" },
    });
    assert.equal(thumb.status, 400);
  });

  test("signed links stream media to tags without auth headers", async () => {
    const owner = await register("lnk");
    const outsider = await register("lno");
    const bytes = randomBytes(40_000);
    const media = await upload(owner.token, { name: "clip.mp4", mime: "video/mp4", bytes, duration_ms: 1200, thumbnail: THUMB });
    assert.equal(media.kind, "video");

    const link = await api("GET", `/v2/media/${media.id}/link`, { token: owner.token });
    assert.equal(link.status, 200);
    assert.match(link.body.url, new RegExp(`^/v2/media/${media.id}/content\\?exp=\\d+&sig=`));
    const again = await api("GET", `/v2/media/${media.id}/link`, { token: owner.token });
    assert.equal(again.body.url, link.body.url, "links are stable within the hour, so caches hit");

    const viaLink = await download(link.body.url, { range: "bytes=0-99" });
    assert.equal(viaLink.status, 206);
    assert.equal(viaLink.headers.get("content-type"), "video/mp4");
    assert.match(viaLink.headers.get("content-disposition"), /^inline/);
    assert.match(viaLink.headers.get("cache-control"), /immutable/);
    assert.ok(viaLink.body.equals(bytes.subarray(0, 100)));

    const tampered = await download(link.body.url.replace(/sig=./, "sig=A"));
    assert.equal(tampered.status, 403);
    const forced = await download(`${link.body.url}&download=1`);
    assert.match(forced.headers.get("content-disposition"), /^attachment/);

    assert.equal((await download(`/v2/media/${media.id}/content`)).status, 401);
    assert.equal((await api("GET", `/v2/media/${media.id}`, { token: outsider.token })).status, 404);
    assert.equal((await api("GET", `/v2/media/${media.id}/link`, { token: outsider.token })).status, 404);
    const outsiderDownload = await download(`/v2/media/${media.id}/content`, { authorization: `Bearer ${outsider.token}` });
    assert.equal(outsiderDownload.status, 404);
  });

  test("albums, captions, access for members and the shared-media gallery", async () => {
    const alice = await register("alb");
    const bob = await register("bbb");
    const eve = await register("eve");
    const id = await directChat(alice, bob);
    const bobLive = await connect(bob.token);

    const single = await upload(alice.token, { name: "first.jpg", mime: "image/jpeg", bytes: randomBytes(5000), width: 800, height: 600 });
    const firstMessage = await api("POST", `/v2/conversations/${id}/messages`, {
      token: alice.token,
      body: { client_id: clientId(), attachments: [single.id] },
    });
    assert.equal(firstMessage.status, 201, JSON.stringify(firstMessage.body));
    assert.equal(firstMessage.body.text, null);

    const photos = [];
    for (let i = 0; i < 3; i += 1) {
      photos.push(
        await upload(alice.token, { name: `p${i}.png`, mime: "image/png", bytes: randomBytes(3000 + i), width: 100, height: 100, thumbnail: THUMB }),
      );
    }
    const order = [photos[2].id, photos[0].id, photos[1].id];
    const album = await api("POST", `/v2/conversations/${id}/messages`, {
      token: alice.token,
      body: { client_id: clientId(), text: "سفر ما https://example.com/trip", attachments: order },
    });
    assert.equal(album.status, 201, JSON.stringify(album.body));
    assert.deepEqual(album.body.attachments.map((a) => a.id), order, "album keeps the chosen order");
    assert.equal(album.body.attachments[0].thumbnail, THUMB);
    assert.equal(album.body.text, "سفر ما https://example.com/trip");

    const delivered = await bobLive.waitFor(isEvent("message.new", (e) => e.message.id === album.body.id), "album event");
    assert.equal(delivered.event.message.attachments.length, 3);

    const list = (await api("GET", "/v2/conversations", { token: bob.token })).body.find((c) => c.id === id);
    assert.equal(list.last_message.attachment_kind, "photo");
    assert.equal(list.last_message.attachment_count, 3);
    assert.equal(list.last_message.preview, "سفر ما https://example.com/trip");

    // Members can read shared media; others cannot.
    const bobRead = await download(`/v2/media/${photos[0].id}/content`, { authorization: `Bearer ${bob.token}` });
    assert.equal(bobRead.status, 200);
    assert.equal(bobRead.headers.get("content-type"), "image/png");
    assert.equal((await api("GET", `/v2/media/${photos[0].id}/link`, { token: bob.token })).status, 200);
    assert.equal(
      (await download(`/v2/media/${photos[0].id}/content`, { authorization: `Bearer ${eve.token}` })).status,
      404,
    );
    assert.equal((await api("DELETE", `/v2/media/${photos[0].id}`, { token: alice.token })).status, 409, "sent media stays");

    // Attachment validation.
    const pending = await api("POST", "/v2/media", { token: alice.token, body: { name: "p.png", mime: "image/png", size: 10 } });
    const unfinished = await api("POST", `/v2/conversations/${id}/messages`, {
      token: alice.token,
      body: { client_id: clientId(), attachments: [pending.body.id] },
    });
    assert.equal(unfinished.status, 400);
    const foreign = await api("POST", `/v2/conversations/${id}/messages`, {
      token: bob.token,
      body: { client_id: clientId(), attachments: [single.id] },
    });
    assert.equal(foreign.status, 400, "cannot attach someone else's upload");
    const duplicate = await api("POST", `/v2/conversations/${id}/messages`, {
      token: alice.token,
      body: { client_id: clientId(), attachments: [single.id, single.id] },
    });
    assert.equal(duplicate.status, 400);
    const nothing = await api("POST", `/v2/conversations/${id}/messages`, {
      token: alice.token,
      body: { client_id: clientId(), text: "  " },
    });
    assert.equal(nothing.status, 400);
    const eveSend = await api("POST", `/v2/conversations/${id}/messages`, {
      token: eve.token,
      body: { client_id: clientId(), attachments: [] , text: "hi" },
    });
    assert.equal(eveSend.status, 404);

    // A document and a voice note.
    const pdf = await upload(alice.token, { name: "doc.pdf", mime: "application/pdf", bytes: randomBytes(2000) });
    await api("POST", `/v2/conversations/${id}/messages`, {
      token: alice.token,
      body: { client_id: clientId(), attachments: [pdf.id], text: "سند در http://docs.example.org/x." },
    });
    const voice = await upload(bob.token, { name: "v.ogg", mime: "audio/ogg", voice: true, duration_ms: 3000, bytes: randomBytes(900) });
    assert.equal(voice.kind, "voice");
    await api("POST", `/v2/conversations/${id}/messages`, { token: bob.token, body: { client_id: clientId(), attachments: [voice.id] } });

    // Gallery pages never split an album.
    const page1 = await api("GET", `/v2/conversations/${id}/media?kind=media&limit=2`, { token: bob.token });
    assert.equal(page1.status, 200);
    assert.deepEqual(page1.body.items.map((item) => item.attachment.id), order);
    assert.equal(page1.body.has_more, true);
    const page2 = await api("GET", `/v2/conversations/${id}/media?kind=media&limit=2&before=${album.body.seq}`, { token: bob.token });
    assert.deepEqual(page2.body.items.map((item) => item.attachment.id), [single.id]);
    assert.equal(page2.body.has_more, false);
    const files = await api("GET", `/v2/conversations/${id}/media?kind=files`, { token: alice.token });
    assert.deepEqual(files.body.items.map((item) => item.attachment.name), ["doc.pdf"]);
    const voices = await api("GET", `/v2/conversations/${id}/media?kind=voice`, { token: alice.token });
    assert.equal(voices.body.items.length, 1);
    const links = await api("GET", `/v2/conversations/${id}/media?kind=links`, { token: alice.token });
    assert.deepEqual(links.body.items.map((item) => item.url), ["http://docs.example.org/x", "https://example.com/trip"]);
    assert.equal((await api("GET", `/v2/conversations/${id}/media?kind=nope`, { token: alice.token })).status, 400);
    assert.equal((await api("GET", `/v2/conversations/${id}/media`, { token: eve.token })).status, 404);

    // Editing a caption re-indexes links; deleting removes the album from the gallery.
    await api("PATCH", `/v2/conversations/${id}/messages/${album.body.seq}`, {
      token: alice.token,
      body: { text: "عکس‌ها https://chapar.example/new" },
    });
    const relinked = await api("GET", `/v2/conversations/${id}/media?kind=links`, { token: alice.token });
    assert.ok(relinked.body.items.some((item) => item.url === "https://chapar.example/new"));
    assert.ok(!relinked.body.items.some((item) => item.url === "https://example.com/trip"));
    const removed = await api("DELETE", `/v2/conversations/${id}/messages/${album.body.seq}`, { token: alice.token });
    assert.deepEqual(removed.body.attachments, []);
    const afterDelete = await api("GET", `/v2/conversations/${id}/media?kind=media`, { token: bob.token });
    assert.deepEqual(afterDelete.body.items.map((item) => item.attachment.id), [single.id]);
    bobLive.close();
  });
});
