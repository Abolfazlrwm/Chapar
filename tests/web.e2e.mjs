// Copyright (c) 2026 Abolfazlrwm
// Browser test of the Chapar 2 web client against the real Worker build.
//   npm run build:server && npm run build:web && npm run test:web
// Uses Chrome through playwright-core (CHROME_PATH overrides the location).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { chromium } from "playwright-core";
import { startServer, stopServer } from "./harness.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "web", "dist");
const shots = process.env.SCREENSHOT_DIR;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
  ];
  return candidates.find((path) => path && existsSync(path));
}

/** A solid-colour PNG, so the browser can decode it and build a thumbnail. */
function png(width, height, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buffer) => {
    let c = 0xffffffff;
    for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    rows.push(Buffer.from([0]));
    rows.push(Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat()));
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function wav(seconds = 1) {
  const rate = 8000;
  const samples = rate * seconds;
  const buffer = Buffer.alloc(44 + samples);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + samples, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate, 28);
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(8, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples, 40);
  for (let i = 0; i < samples; i += 1) buffer[44 + i] = 128 + Math.round(60 * Math.sin(i / 6));
  return buffer;
}

let api;
let web;
let webUrl;
let browser;

before(async () => {
  if (!existsSync(join(dist, "index.html"))) throw new Error("Run `npm run build:web` first");
  const executablePath = chromePath();
  if (!executablePath) throw new Error("Chrome not found; set CHROME_PATH");
  api = String(await startServer({ http: true })).replace(/\/$/, "");
  web = createServer((req, res) => {
    const path = new URL(req.url, "http://x").pathname;
    const file = join(dist, path === "/" ? "index.html" : path);
    const target = existsSync(file) && !file.endsWith(dist) ? file : join(dist, "index.html");
    res.writeHead(200, { "content-type": TYPES[extname(target)] ?? "application/octet-stream" });
    res.end(readFileSync(target));
  });
  await new Promise((resolve) => web.listen(0, "127.0.0.1", resolve));
  webUrl = `http://127.0.0.1:${web.address().port}/?api=${encodeURIComponent(api)}`;
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  if (shots) mkdirSync(shots, { recursive: true });
});

after(async () => {
  await browser?.close();
  web?.close();
  await stopServer();
});

async function user(name) {
  const context = await browser.newContext({
    locale: "fa-IR",
    viewport: { width: 1280, height: 800 },
    permissions: ["microphone", "camera"],
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => console.error(`[${name}] page error:`, error.message));
  await page.goto(webUrl);
  return { context, page, name, username: `${name}${Date.now().toString(36)}`.slice(0, 20) };
}

async function signUp(person, displayName) {
  const { page } = person;
  await page.getByRole("tab", { name: "ثبت‌نام" }).click();
  await page.locator('input[name="username"]').fill(person.username);
  await page.locator('input[name="display_name"]').fill(displayName);
  await page.locator('input[name="password"]').fill("correct horse battery");
  await page.getByTestId("auth-submit").click();
  await page.getByTestId("search").waitFor();
}

async function send(page, text) {
  await page.getByTestId("composer").fill(text);
  await page.getByTestId("send").click();
}

const snap = async (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });

// Exercise real WebRTC on this machine without talking to external STUN/TURN servers.
async function localCalls(page) {
  await page.evaluate(() => {
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config) {
        super({ ...config, iceServers: [] });
        window.currentPeer = this;
      }
    };
  });
}

async function iceState(page, value) {
  await page.evaluate((ice) => {
    const pc = window.currentPeer;
    Object.defineProperty(pc, "iceConnectionState", { configurable: true, value: ice });
    pc.dispatchEvent(new Event("iceconnectionstatechange"));
  }, value);
}

describe("Chapar 2 web client", () => {
  test("two people chat live, share an album, edit, switch themes and accounts, and send while offline", async () => {
    const alice = await user("alice");
    const bob = await user("bob");
    await signUp(alice, "آلیس");
    await signUp(bob, "باب");

    // Alice finds Bob and starts a chat.
    await alice.page.getByTestId("search").fill(bob.username);
    await alice.page.getByTestId(`result-${bob.username}`).click();
    await alice.page.getByTestId("chat").waitFor();
    await send(alice.page, "سلام باب! این اولین پیام چاپار ۲ است.");
    await alice.page.getByTestId("message").filter({ hasText: "اولین پیام" }).waitFor();

    // Bob sees the new conversation with an unread badge, opens it, Alice sees "read".
    const bobItem = bob.page.locator('[data-testid^="conversation-"]').first();
    await bobItem.getByTestId("unread").waitFor();
    await bobItem.click();
    await bob.page.getByTestId("message").filter({ hasText: "اولین پیام" }).waitFor();
    await alice.page.getByTestId("read").first().waitFor({ timeout: 10_000 });

    // Typing indicator and a live reply.
    await bob.page.getByTestId("composer").fill("دارم می‌نویسم");
    await alice.page.getByTestId("chat-status").filter({ hasText: "در حال نوشتن" }).waitFor();
    await bob.page.getByTestId("send").click();
    await alice.page.getByTestId("message").filter({ hasText: "دارم می‌نویسم" }).waitFor();

    // Album of two photos with a caption; Bob gets both and the gallery lists them.
    await alice.page.getByTestId("file-input").setInputFiles([
      { name: "red.png", mimeType: "image/png", buffer: png(64, 48, [220, 40, 60]) },
      { name: "blue.png", mimeType: "image/png", buffer: png(48, 64, [40, 90, 220]) },
    ]);
    await alice.page.getByTestId("chosen-files").waitFor();
    await send(alice.page, "عکس‌های سفر https://example.com/trip");
    const album = bob.page.getByTestId("album").last();
    await album.waitFor({ timeout: 15_000 });
    assert.equal(await album.getByTestId("photo").count(), 2);
    await bob.page.waitForFunction(() =>
      [...document.querySelectorAll('[data-testid="album"] img.full')].length >= 2 &&
      [...document.querySelectorAll('[data-testid="album"] img.full')].every((img) => img.complete && img.naturalWidth > 0),
    );
    await album.getByTestId("photo").first().click();
    const viewer = bob.page.getByTestId("lightbox");
    await viewer.waitFor();
    await bob.page.keyboard.press("Escape");
    await viewer.waitFor({ state: "detached" });
    await bob.page.getByTestId("open-gallery").click();
    await bob.page.getByTestId("gallery-item").nth(1).waitFor();
    await bob.page.getByTestId("tab-links").click();
    await bob.page.getByTestId("gallery-link").filter({ hasText: "example.com/trip" }).waitFor();
    await snap(bob.page, "chapar2-chat-light");

    // Edit propagates live.
    const first = alice.page.getByTestId("message").filter({ hasText: "اولین پیام" });
    await first.hover();
    await first.getByTestId("edit").click();
    await alice.page.getByTestId("composer").fill("سلام باب! (ویرایش شد)");
    await alice.page.getByTestId("send").click();
    const edited = bob.page.getByTestId("message").filter({ hasText: "(ویرایش شد)" });
    await edited.waitFor();
    assert.equal((await edited.locator(".text").innerText()).trim(), "سلام باب! (ویرایش شد)");

    // Themes.
    await alice.page.getByTestId("menu").click();
    await alice.page.getByTestId("theme-amber").click();
    assert.equal(await alice.page.evaluate(() => document.documentElement.dataset.theme), "amber");
    await alice.page.getByTestId("theme-dark").click();
    await snap(alice.page, "chapar2-settings-dark");

    // Weak network: a message written offline is queued and delivered on reconnect.
    await alice.page.getByTestId("menu").click();
    await alice.context.setOffline(true);
    await send(alice.page, "این را آفلاین نوشتم");
    await alice.page.getByTestId("pending").waitFor();
    await alice.context.setOffline(false);
    await bob.page.getByTestId("message").filter({ hasText: "این را آفلاین نوشتم" }).waitFor({ timeout: 40_000 });
    await alice.page.getByTestId("pending").waitFor({ state: "detached", timeout: 40_000 });

    // Multi-account: add Carol on Alice's browser, then switch back to Alice.
    await alice.page.getByTestId("menu").click();
    await alice.page.getByTestId("add-account").click();
    const carol = { page: alice.page, username: `carol${Date.now().toString(36)}`.slice(0, 20) };
    await signUp(carol, "کارول");
    await alice.page.getByTestId("menu").click();
    await alice.page.getByTestId(`account-${alice.username}`).click();
    await alice.page.locator('[data-testid^="conversation-"]').first().waitFor();
    await alice.page.getByTestId("menu").click();
    assert.equal(await alice.page.getByTestId("accounts").locator("li").count(), 2);
    await snap(alice.page, "chapar2-accounts");

    await alice.context.close();
    await bob.context.close();
  });

  test("calls, channels, music queue, stories and bots", async () => {
    const alice = await user("calla");
    const bob = await user("callb");
    await signUp(alice, "آلیس");
    await signUp(bob, "باب");
    await alice.page.getByTestId("search").fill(bob.username);
    await alice.page.getByTestId(`result-${bob.username}`).click();
    await send(alice.page, "تماس بگیریم؟");
    await bob.page.locator('[data-testid^="conversation-"]').first().click();

    // Voice call: ring, accept, both sides connected, hang up.
    await Promise.all([localCalls(alice.page), localCalls(bob.page)]);
    await alice.page.getByTestId("call-voice").click();
    await bob.page.getByTestId("call-accept").click({ timeout: 15_000 });
    await alice.page.getByTestId("call-status").filter({ hasText: /\d:\d\d/ }).waitFor({ timeout: 20_000 });
    await bob.page.getByTestId("call-status").filter({ hasText: /\d:\d\d/ }).waitFor({ timeout: 20_000 });
    await snap(bob.page, "chapar2-call");
    await alice.page.getByTestId("call-hangup").click();
    await bob.page.getByTestId("call").waitFor({ state: "detached", timeout: 15_000 });

    // Music: two tracks become a queue in the player.
    await alice.page.getByTestId("file-input").setInputFiles([
      { name: "آهنگ یک.wav", mimeType: "audio/wav", buffer: wav(2) },
      { name: "آهنگ دو.wav", mimeType: "audio/wav", buffer: wav(2) },
    ]);
    await alice.page.getByTestId("send").click();
    const tracks = bob.page.getByTestId("track");
    await tracks.nth(1).waitFor({ timeout: 15_000 });
    await tracks.first().click();
    await bob.page.getByTestId("player-title").filter({ hasText: "آهنگ یک" }).waitFor();
    await bob.page.getByTestId("player-queue").click();
    assert.equal(await bob.page.locator(".queue li").count(), 2);
    await bob.page.locator(".queue li").nth(1).locator(".link").click();
    await bob.page.getByTestId("player-title").filter({ hasText: "آهنگ دو" }).waitFor();

    // Stories: Alice posts, Bob (a contact) watches.
    await alice.page.getByTestId("story-input").setInputFiles({ name: "s.png", mimeType: "image/png", buffer: png(60, 100, [250, 180, 30]) });
    await alice.page.getByTestId(`story-${alice.username}`).waitFor({ timeout: 15_000 });
    await bob.page.reload();
    await bob.page.getByTestId(`story-${alice.username}`).click({ timeout: 15_000 });
    await bob.page.getByTestId("story-viewer").waitFor();
    await bob.page.getByTestId("story-viewer").locator("header .icon").last().click();

    // Channel: Alice creates a public one; Bob finds it with #, joins, can only read.
    const handle = `ch${Date.now().toString(36)}`;
    await alice.page.getByTestId("new-group").click();
    await alice.page.getByTestId("kind-channel").click();
    await alice.page.getByTestId("group-title").fill("کانال آزمایشی");
    await alice.page.getByTestId("channel-handle").fill(handle);
    await alice.page.getByTestId("group-create").click();
    await alice.page.getByTestId("chat-status").filter({ hasText: handle }).waitFor();
    await send(alice.page, "اولین پست کانال");
    await bob.page.getByTestId("search").fill(`#${handle.slice(0, 6)}`);
    await bob.page.getByTestId(`channel-${handle}`).click();
    await bob.page.getByTestId("message").filter({ hasText: "اولین پست کانال" }).waitFor();
    await bob.page.getByTestId("readonly").waitFor();

    // Bots: create one and see its token once.
    await alice.page.getByTestId("menu").click();
    await alice.page.getByTestId("bot-name").fill(`w${Date.now().toString(36)}_bot`);
    await alice.page.getByTestId("bot-create").click();
    const token = await alice.page.getByTestId("bot-token").locator("code").innerText();
    assert.match(token, /^chp2_/);

    await alice.context.close();
    await bob.context.close();
  });

  test("call failures: setup timeout, manual retry, transient and permanent disconnection", async (t) => {
    const caller = await user("caller");
    const callee = await user("callee");
    t.after(() => Promise.all([caller.context.close(), callee.context.close()]));
    const a = caller.page;
    const b = callee.page;
    const errors = [];
    for (const page of [a, b]) page.on("pageerror", (err) => errors.push(err.message));
    await signUp(caller, "آلیس");
    await signUp(callee, "باب");
    await a.getByTestId("search").fill(callee.username);
    await a.getByTestId(`result-${callee.username}`).click();
    await send(a, "تماس تصویری");
    await b.locator('[data-testid^="conversation-"]').first().click();
    await Promise.all([localCalls(a), localCalls(b)]);
    await a.setViewportSize({ width: 340, height: 580 });
    await a.clock.install();
    const status = (page, hasText) => page.getByTestId("call-status").filter({ hasText }).waitFor({ timeout: 10_000 });

    // Stall the first offer indefinitely. Neither endpoint receives a WebRTC failure event.
    await a.evaluate(() => {
      const proto = RTCPeerConnection.prototype;
      const original = proto.createOffer;
      proto.createOffer = function () {
        proto.createOffer = original;
        window.stalledTracks = this.getSenders().map((sender) => sender.track);
        return new Promise(() => {});
      };
    });
    await a.getByTestId("call-video").click();
    await b.getByTestId("call-accept").click();
    await a.waitForFunction(() => window.stalledTracks?.length === 2);
    await a.clock.fastForward(25_100);
    for (const page of [a, b]) {
      await status(page, "تماس روی این شبکه برقرار نشد");
      await page.getByRole("alertdialog").filter({ hasText: "شبکهٔ دیگری" }).waitFor();
    }
    assert.equal(await a.evaluate(() => window.stalledTracks.every((track) => track.readyState === "ended")), true);
    assert.equal(await b.getByTestId("call-retry").count(), 0);
    assert.equal(await a.getByRole("alertdialog").evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    await snap(a, "chapar2-call-failure");

    // A new ring supersedes the callee's open notice. Only the caller starts a new attempt.
    await a.getByTestId("call-retry").click();
    await status(b, "تماس تصویری ورودی");
    await b.getByTestId("call-accept").click();
    await Promise.all([status(a, /\d:\d\d/), status(b, /\d:\d\d/)]);
    await iceState(a, "disconnected");
    await status(a, "در حال اتصال دوباره");
    await a.clock.fastForward(4_000);
    await iceState(a, "connected");
    await a.clock.fastForward(13_000);
    await status(a, /\d:\d\d/);
    await iceState(a, "disconnected");
    await a.clock.fastForward(12_100);
    await Promise.all([status(a, "ارتباط در حین تماس قطع شد"), status(b, "ارتباط در حین تماس قطع شد")]);
    await a.getByTestId("call-dismiss").click();
    await b.keyboard.press("Escape");
    await b.getByTestId("call").waitFor({ state: "detached" });

    // Rejecting a voice call must not suggest a network error or a redial.
    await a.getByTestId("call-voice").click();
    await b.getByTestId("call-decline").click();
    await status(a, "تماس رد شد");
    assert.equal(await a.getByTestId("call-retry").count(), 0);
    await a.getByTestId("call-dismiss").click();

    // A permission refusal and a failed signalling request must not report an ICE failure.
    await a.evaluate(() => {
      const devices = navigator.mediaDevices;
      const getMedia = devices.getUserMedia.bind(devices);
      devices.getUserMedia = async () => {
        devices.getUserMedia = getMedia;
        throw new DOMException("Permission denied", "NotAllowedError");
      };
    });
    await a.getByTestId("call-voice").click();
    await status(a, "دسترسی به میکروفون ممکن نشد");
    await a.evaluate(() => {
      const original = window.fetch;
      window.fetch = (url, options) => {
        if (String(url).endsWith("/signal") && JSON.parse(options.body).kind === "ring") {
          window.fetch = original;
          return Promise.resolve(Response.json({ count: 0 }));
        }
        return original(url, options);
      };
    });
    await a.getByTestId("call-retry").click();
    await status(a, "برقراری تماس ممکن نشد");
    assert.equal(await b.getByTestId("call-accept").count(), 0);
    assert.deepEqual(errors, []);
  });

  test("secret chat: text and photos are end-to-end encrypted and safety codes match", async () => {
    const alice = await user("salice");
    const bob = await user("sbob");
    await signUp(alice, "آلیس");
    await signUp(bob, "باب");

    await alice.page.getByTestId("search").fill(bob.username);
    await alice.page.getByTestId(`result-${bob.username}`).click();
    await alice.page.getByTestId("chat").waitFor();
    // Bob's device key is published right after sign-up; retry in case it is still in flight.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await alice.page.getByTestId("start-secret").click();
      try {
        await alice.page.getByTestId("secret-intro").waitFor({ timeout: 6000 });
        break;
      } catch (error) {
        if (attempt === 4) throw error;
      }
    }
    await send(alice.page, "رمز گاوصندوق ۱۲۳۴ است");
    await alice.page.getByTestId("message").filter({ hasText: "گاوصندوق" }).waitFor();
    await alice.page.getByTestId("file-input").setInputFiles([
      { name: "secret.png", mimeType: "image/png", buffer: png(40, 30, [20, 160, 80]) },
    ]);
    await alice.page.getByTestId("chosen-files").waitFor();
    await send(alice.page, "عکس محرمانه");

    const item = bob.page.locator('[data-testid^="conversation-"]').filter({ hasText: "🔒" }).first();
    await item.waitFor({ timeout: 30_000 });
    await item.click();
    await bob.page.getByTestId("message").filter({ hasText: "گاوصندوق" }).waitFor({ timeout: 30_000 });
    await bob.page.getByTestId("message").filter({ hasText: "عکس محرمانه" }).waitFor({ timeout: 30_000 });
    await bob.page.waitForFunction(() => {
      const images = [...document.querySelectorAll('[data-testid="album"] img.full')];
      return images.length >= 1 && images.every((img) => img.complete && img.naturalWidth === 40);
    });

    // The server only ever saw ciphertext.
    const stored = await bob.page.evaluate(async (apiBase) => {
      const id = location.hash.split("/").pop();
      const account = JSON.parse(localStorage.getItem("chapar2:accounts"))[0];
      const response = await fetch(`${apiBase}/v2/conversations/${id}/messages`, {
        headers: { authorization: `Bearer ${account.token}` },
      });
      return response.json();
    }, api);
    assert.equal(stored.messages.length, 2);
    for (const message of stored.messages) {
      assert.equal(message.text, null);
      assert.ok(message.encrypted.length > 50);
    }
    const serverView = JSON.stringify(stored);
    assert.ok(!serverView.includes("گاوصندوق") && !serverView.includes("secret.png") && !serverView.includes("image/png"));

    await alice.page.getByTestId("safety-code").click();
    await bob.page.getByTestId("safety-code").click();
    const aliceCode = await alice.page.getByTestId("safety-digits").innerText();
    const bobCode = await bob.page.getByTestId("safety-digits").innerText();
    assert.match(aliceCode.replace(/\s/g, ""), /^\d{60}$/);
    assert.equal(aliceCode, bobCode);
    await snap(bob.page, "chapar2-secret-chat");
    await alice.context.close();
    await bob.context.close();
  });
});
