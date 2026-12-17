import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
// Functional checks using only a local throwaway workspace with synthetic data.
import assert from 'node:assert/strict';
import { createNavigationFixture } from './fixture.mjs';
const { chromium } = await import(process.env.CHAPAR_PLAYWRIGHT_MODULE || 'playwright-core');
const demo = await createNavigationFixture({
  outboundService: async () => new Response('Local sandbox', { status: 503 }),
});
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHAPAR_CHROME_PATH ? { executablePath: process.env.CHAPAR_CHROME_PATH } : {}),
});

const output = process.env.CHAPAR_QA || '.wrangler/chapar-qa';
await mkdir(output, { recursive: true });
const width = Number(process.env.CHAPAR_QA_WIDTH || 390);
const lang = process.env.CHAPAR_QA_LANG === 'en' ? 'en' : 'fa';
const page = await browser.newPage({
  locale: lang === 'en' ? 'en-GB' : 'fa-IR',
  viewport: { width, height: width === 320 ? 680 : 815 },
});
await page.addInitScript(
  ({ lang, id, accent }) => {
    localStorage.setItem('chapar_language', lang);
    const prefs = { mode: lang === 'en' ? 'light' : 'dark', accent };
    localStorage.setItem('chapar-studio-v1:' + id, JSON.stringify({ prefs, localMode: true }));
  },
  { lang, id: demo.owner.user.id, accent: process.env.CHAPAR_QA_ACCENT || 'mono' },
);
page.setDefaultTimeout(8000);
const failures = [];
page.on('pageerror', (e) => {
  failures.push(e.message);
  console.log(e.message);
});
const click = (selector) => page.locator(selector).first().click();
const close = () => click('#btn-close-feature');
const snap = async (name) => {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(220);
  assert(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth + 1 &&
        [...document.querySelectorAll('#cp-panel.cc')].every(
          (panel) => panel.scrollWidth <= panel.clientWidth + 2,
        ),
    ),
    name + ' overflows',
  );
  await page.screenshot({ path: join(output, name + '.png') });
};
const db = await demo.mf.getD1Database('DB');
const openChat = async () => {
  await click('#chats-list [data-chat-id="design-team"]');
  await page.locator('#message-design-message-0').waitFor();
};
const menu = async (id) => {
  await click('#btn-main-menu');
  await click('#' + id);
};
function audioTrack(pitch) {
  const frames = 8000 * 22;
  const data = Buffer.alloc(44 + frames * 2);
  data.write('RIFF');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(16000, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++)
    data.writeInt16LE(Math.floor(450 * Math.sin((i * Math.PI * 2 * pitch) / 8000)), 44 + i * 2);
  return data;
}
async function upload(name, mime, data, kind = 'file') {
  const params = new URLSearchParams({
    name,
    kind,
    mime,
    durationMs: '0',
    clientMsgId: 'cli_' + crypto.randomUUID(),
  });
  const response = await demo.mf.dispatchFetch(demo.origin + '/api/chats/design-team/media?' + params, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + demo.owner.token, 'Content-Type': mime },
    body: data,
  });
  const result = await response.json();
  assert(response.ok, result.error);
  return result.message;
}
const start = async () => {
  await db.prepare('INSERT INTO service_admins VALUES (1,?)').bind(demo.owner.user.id).run();
  await db
    .prepare('INSERT INTO messages VALUES (?,?,?,?,?)')
    .bind(
      'sample-link',
      'design-team',
      demo.peer.user.id,
      'راهنمای کار https://example.org/help',
      Date.now() - 3000,
    )
    .run();
  await page.goto(demo.origin);
  for (let i = 0; i < 6; i++) {
    const img = await page.evaluate((i) => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 320;
      const p = canvas.getContext('2d');
      const colors = [
        ['#fdcf92', '#b85745', '#832c39'],
        ['#bccbd3', '#608c9d', '#17444c'],
        ['#f6dfc7', '#c79567', '#604e4c'],
        ['#f5b59d', '#92405c', '#411739'],
        ['#ccd5c1', '#528679', '#163d3b'],
        ['#7589bd', '#344172', '#12203c'],
      ][i];
      p.fillStyle = colors[0];
      p.fillRect(0, 0, 320, 320);
      p.fillStyle = '#fff4c8';
      p.beginPath();
      p.arc(67 + i * 37, 92 + i * 7, 39, 0, 7);
      p.fill();
      for (const level of [1, 2]) {
        p.fillStyle = colors[level];
        p.beginPath();
        p.moveTo(0, 320);
        for (let x = 0; x < 325; x += 4)
          p.lineTo(
            x,
            75 +
              71 * level +
              36 * Math.cos(((i + level) * x) / 144 + i * 5) +
              12 * Math.cos(x / 19 + level),
          );
        p.lineTo(325, 325);
        p.fill();
      }
      return canvas.toDataURL('image/png').split(',')[1];
    }, i);
    await upload(`دشت ${i + 1}.png`, 'image/png', Buffer.from(img, 'base64'), 'image');
  }
  await upload('notes.txt', 'text/plain', Buffer.from('Chapar QA'));
  // Original 1.5-second VP8 test clip (moving square on blue), no network or camera required.
  const recording = Buffer.from(
    [
      'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAABHhEU2bdLlNu4tTq4QVSalmU6yBbk27i1OrhB',
      'ZUrmtTrIGTTbuLU6uEH0O2dVOsgdRNu4xTq4QcU7trU6yCEc/srgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
      'AAAAAAAAAAAAAAAVSalmoCrXsYMPQkBEiYREvGmaTYCGQ2hyb21lV0GGQ2hyb21lFlSua7yuuteBAXPFh7jYiEO1bTaDgQFV7o',
      'EBhoVWX1ZQOOCdsIHAuoHAU8CBAVWwkFWxgQFVuYECVbqBDVW7gQEfQ7Z1AQAAAAAAEO/ngQCgQRyhQLKBAAAAkA0AnQEqwADA',
      'AABHCIWFiJmEiAGiEBmouB/AfwB5SrAvAfwB/YD+AgbycwZ06dOnTp06dOjoQiIwwCWI3yDXRsrU1FW8tKNM8IqItTUVb0+ocO',
      'HDhw4cOHDhw4cOHDhw4cOHDhw4cOHDhw4cOHDhw4cOHDfgAP7/TRAbnwfx/68quwwCr/YC///tTWLjhbzzYSvX8VRR//QvjH//',
      '7o1xZK2o/9eP32j/kC/+CDAAdaHkpuLugQGl3dAJAJ0BKsAAwAABxwiFhYiZhIgJggAGFgT3BoFkn2vbmyc4eyc4eyc4eyc4ey',
      'c4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4eyc4ZAD+/c+AAKBC/KFC1oEAagAREQABEBAAHu8SC/pP4zTQ',
      'H/AfwH+A94H+A3AD5Av8B/AeT/lShwPGPoO5ithNhPAfr/+A4hmgB/AHmAfwBgc7N/2CeA/IboL5////bZwD7eHANQA/rNlgIr',
      'EaF0QCi13b2BCiSBM6iVMXMCRXy9gQokeutRn59CKDO5GuUfEW1Aw2B+bG5KbhOhCA/v86fvEZDXl/oZsNCi4/lr/RF///87D/',
      '/8qp/+nPSGf/gZ//wM3om9XdwFtMdavU+4U0HfTbhxII0pAhcv/+HR/8t/xKdIDFTVJttT/a7Buf//DTs6yewRtkn9T//PbGDZ',
      '8cqGrHoBFf/2bQqRNcH+AvcB2gBu4PaIg/A4Gt66YUv6X9jafeF4Cht8bqyBmQuegawwGLvfvlR8e1YJjXOOndMxvnQXZuRolr',
      'T1b1zVKfQL+l/P1/S/oG384Ap8Na25wxjU3A6zxjI6uLKbgdZ4xm1x5X//+ehf/+V7//TnpKv/wM//4Gb2Qg7PBPF//+GnZ1lA',
      'G1mS8cR//h0f/MU8SnSAzt7UFIaHaVad094ByeOSgq3M7CU//PUCDZ+/MfOAN1Px5P7/9psKlCWeJ/nMmcFM6qnfQS5b1xwl/S',
      '/tazYyOriym4HWeMZHVxZTcDrPGMjq4spuB2YJQ5OIC4WDYYSK2RUGbLRvlNwOs8YyOriym4HWeMZHVxZx/yZdQm4RjPZNxAlU',
      'UPM9JRNDM7u06KxTxusSt3adFYp5Ib4MwkVsioM2WjfKbgdZ4xkdXFlNwOs8YyOriym4HWeMZQnwfabiBKooeZ6SiaGZ3dp0Vi',
      'njdYlbu06KxTxusSt3adKoKhCGx+bsXSvBQATY/N2LpXgoAJsfm7F0rwUAE2Pzdi6Y+k7OkLaQCN8puB1njGR1cWU3A6zxjI6u',
      'LKbgdZ4xkdXFnH/Jl1CbhGM9k3ECVRQ8z0lE0Mzu7TorFPG6xK3dp0VingYHWhnaab7oEBpZZRAgAHEFQAGAAYWC/0AAiAJWMa',
      'kCAA+4EAoEJsoUJGgQDPADEKAAEQCSAAwJz/gGD8mpBv3f+mD0A4M1jgIrh2N0IC1RJ9zX/JqpG4k+5r/k1UjcSfc1pJJkfWAG',
      'YE5OpSQGCQSucxHePtErvVsJXerYSu9WwOAP7/I3Te6uvQP/2/3+Wo4s+jHd2IUHAoqSCxrhk0La5dmjD8Sd4nq2G0g2VwIO4D',
      'qNOhywNaqgTvdm8Fh4Yt/H52gRQ0+3fof4H4ga8YQcNKGhw0oaHDShocNKGhw0oaHDShocNKGhw0jGIgC49So6ACZeR6U+Vg62',
      '6TFecu9ijcQg5kH6LVfIDBaENiT+4RKrdxldGxc9uJTz2uIG4CSdT0BGfC1HOkAAABIFhgdQCdilsW/e7N4NCJYR6XxCgVgdTt',
      '/BqKtukxXnLvYo3EIOZB+i1XyAwWhDYk/0WRmjfHJhYvzE4QcNJooYx0Wq+QGC0IbEn+iyM0b45L6kTO/AtEahqMrB60PUJtxA',
      'p53XrxyX1Imd+BaI1DUZWD1odbdJivOXexRuIQcyD9FqvlljbbwGC0IbEn+iyM0b45L6kTO/AtEahqMrB60OtukxXnLvYo3EMI',
      'p8t0UMY6LVfIDBaENiT/RZGaN8cl9SJnfgWiNQ1GVg9aHW3SY0wVJ1CjcQg5kH6LVfIDBaENiT/RZGaN8cl9SJnfgWiNQ1GVg9',
      'aHqE24gU87r145L6kTO/AtEahqMrB60OtukxXnLvYo3EIOZB+i1Xyyxtt4DBaENiT/RZGaN8cl9SJnfgWiNQ1GVg9aHW3SYrzl',
      '3sUbh+gAdaGdppvugQGlllECAAcQOAAYABhYL/QACIAlYxqQIAD7gWqgQg6hQeiBAUIAEQsAARAJIADfHEf8C0/zAD/Af7vq/4',
      'trPByIE7CiPMloXMloXMloXMljkAOCCoof2jVP2IyrhdRhxHlzvNAXUYcR5dLQHPvm/WOTsscnZY5Oyxydljk7LHJTAP7/B34P',
      'f++19/trseWHeIO/OzG9UFdP+S8NSBxIkvBI+FuNwBvF+WT8cUJ1PWe8U5qoDMJ0ygZBGYjWENcpPRFz09EgXIRxcDqCinK/dV',
      'C3xhyFeZMfiBGQE7p8AapAiUC4NflfwAACGNRq4KYBCU8Lt82vWIeY3hc63t5KgdqEHxTPfr6IZZV+LVlX4tWVfi1ZV+LVlX4t',
      'WVfi1ZV+LVlX4tWWNtvAYLQhsSf6LIzRvjkvqRM78C0RqGoysHrQ626TFecu9ijcQwiny3RQxjotV8gMFoQ2JP9FkZo3xyX1Im',
      'd+BaI1DUZWD1odbdJjTBUnUKNxCDmQfotV8gMFoQ2JP9FkZo3xyX1Imd+BaI1DUZWD1oeoTbiBTzuvXjkvqRM78C0RqGoysHrQ',
      '626TFecu9ijcQg5kH6LVfLLG23gMFoQ2JP9FkZo3xyX1Imd+BaI1DUZWD1odbdJivOXexRuIYRT5booYx0Wq+QGC0IbEn+iyM0',
      'b45L6kTO/AtEahqMrB60OtukwkAHWhnaab7oEBpZZRAgAHECgAGAAYWC/0AAiAJWMakCAA+4HPoEDXoUCwgQGoADEKAAEQCSAA',
      'w8bSZzILJ/wes3dWCaP/dAf8AFZed9eANCRVVREqqqpY7EQnVzXqqo+QaNVVSx2IhOrmvVVZ2/////////////////////////',
      '/6AP7++YbZnAraBr/tWmM+r27Fx6Ex0bnbZjO6XxKDpowJYtbuRH9QSqwJbrVypul78tbavV3DmgAenjnU5m5fJmI/yakQXKED',
      '8h77iRhieXY9TcEnNbaEPoB1oZ2mm+6BAaWWUQIABxAYABgAGFgv9AAIgCVjGpAgAPuCAUKgQN6hQLeBAhsA8QgAARAJIADAOy',
      '3hP4bgpuEMuyOCAInVVVVVVVSwK0EKrmuqqnvMAZDqqpp1UlZ2FBIqqxRVVVVVVVVVVVVVVVVVVVVVVVVVVOD+/vNQTRvwNj+f',
      '9k1KJhe9+TmCRCDMdMo1yqa5B8ewxcfVCnnIrs71L4aor6e+EBX1dJlDiN8eCWQbnOxrcwZ7ICcaLgd2yC6hngwxclS+FwSoSW',
      'FRjUEunNFfT3dIgi7DbzVgbsb9GAB1oZ2mm+6BAaWWUQIABxAQABgAGFgv9AAIgCVjGpAgAPuCAaigQOKhQLqBAoAAsQgAARAJ',
      'IADcAcnv5qf8wiBkOTnRADm1P+qVP/px1UmYkdgyVP8oOC63Sp+QlceMZU/6pU/+p/Up/1Sp/9T+pT/qlT/6n9SI/v7rssDxm9',
      'BD//YbsDtj1uHlonMbkt+HfRbtmYqeiJt/IV/eKcTQ52tuhkl409TMoc9JZkgYSWZISyuRQtwJGhH1urImGSIpVzmh/bWoiNbV',
      '+B31c4QyEwIKBDZMzSG44cKfyPSk6prKXXY3GwB1oZ6mnO6BAaWXcQIABxAJIADAAMLBf6AARAErGNSBAAD7ggIboEDboUC0gQ',
      'L0AJEIAAEQCSAA3GBE6wQFj//l/hjzurQgC9qqqqqqqqernPFoFW///5KlhX//3Edd2VVVVVVVVVVVVVVVVVVVVVVVVVVVVVUw',
      '/v7iXVGW3CsK/684uPkFW/tqd2pHaHHCx84PbDOBJfcszsmpQfkrEgqQl30Q9gr6nt/7hRig5N9x6nFiTgpL8TGDcAbhe6oh2D',
      'X++MftM1ZpB3Bf9NKRDRJNNaTd5jKvtT9XqbTpG3IAdaGdppvugQGlllECAAcQQBRgAGFgv9AAIgCVjGpAgAD7ggKAoEDeoUC2',
      'gQNpAJEJAAEQCSAAwJ0DMCFy+gH3t2VWJAQyRwPoQBqFVVVVVVVNOq5SMdhWv/+FU+RVVSx2Ck+7nNv///////////////////',
      '//////////8AD+/tbfrRbughX/1PWFoGdQGd3vE1c7ysWfQssBrb8Kwv2A/PBIBoa0Lp7NL3tVhlvnDc/YL4vyjIIgoglsd2an',
      'cFqWofy0i0D17WovkpWJVXs4bvojNMww/cKusTF8MV2FFAB1oZ6mnO6BAaWXcQIABxAJIADAAMLBf6AARAErGNSBAAD7ggL0oE',
      'DfoUC3gQPdAPEIAAEQCSAA04HvWByEu/4ZmkH0IBF0/+qVT/qgjsFc+QKuZVPXSCKdb9VLVzWY2nVTlKpP/qlU/6pVP/qqVSf/',
      'VKp/1Sqf/VOA/v7I4yjtzrP//9P8ftexSn392MD0Twlo8L2JYycTwHUgFnENyA2x3KBnavnvJnr45ALM+eCIjlgNXRQXHAENbs',
      'zrxTYAjwW3la1nhmyuUiwORW4AVP5YAlO2/zor3DCM9aQrySUHDRigdaGeppzugQGll3ECAAcQCSAAwADCwX+gAEQBKxjUgQAA',
      '+4IDaaBA4qFAuoEEQgAxCAABEAkgAMAxv9ZAIY8+o0IAva////////Kuc9WnVS6qp7UYlVVVNOq5B8LAKqqqqqqqqqqqqqqqqq',
      'qqqqqqqqqqmP7+t+rrj1x65f+jt3wWLAo/zkqRHq1mUMMaBnQPqPfT/I6EpQMzL9cMFnQBhjfxlRoHJYknbSGUto3GYt8Faq9S',
      'OvRRbc82XI0lxrvXAcG30En3ssaBm8nZ2+0Bs8rZAzxgBgbPeQCI8Xj77nWcc9q4wHWhnqac7oEBpZdxAgAHEAkgAMAAwsF/oA',
      'BEASsY1IEAAPuCA92gQUGhQRmBBX4AMQ0AARAJIAD2rSA/1XvvYD/VfwBcVW4AmwB/AH9AdQB/AH9AbEB/AHdAfwB9AHjAW7Bo',
      'AfsBrQEIh9/8AAUaqrVVVVVVNiXvRXtVULOLPVVTYl70nOqrVVVVVVVVVVVVVVVVVVVVVVVVVVU4/v5zoIzYz7Z1/8zYb2crTx',
      'H/1P1tMTP/oh7VHbuTmy3hCxY3fE3GTNBCoTgQfVasb/6Zn1APjIe5tv2CJBOe79W4yGeTaqY9lgmt3hyAmXG1E7AcsXanBuYV',
      '5T1JPQtyBGc9OGV3l2W2cnqYU08k9aFTV3dOPRJhCxY3YmtZXjEkrJyai32FXtinFzr5ZBYf8EfuUDfZ2FyrN7FS/wg2knNHPU',
      'L6LhD2gHWhnqac7oEBpZdxAgAHEAkgAMAAwsF/oABEASsY1IEAAPuCBEKgQOGhQLmBBeMAEQoAARAJIADkf/J/yfHwBYX/PwH3',
      '/n3/qYAId7/8AASxVVVVVVVVPc5s4T1c11VU9tyqqqjVzWByzqpiqqqqqqqqqqqqqqqqqqqqqqqqqqqqoAD+6E1Ie0mnEf/8tf',
      's5TqakT/7VG40e5NRjoqTVbqo/xAJNjCyQiWY4T8TUJc9NOGOv1rjaKbWmTwc5nA9eiqkGP25vWEQvAhICYIvTVY/wPWNmOPbj',
      'aPaFlNo0pxMT8v/IAHWhnqac7oEBpZdxAgAHEAkgAMAAwsF/oABEASsY1IEAAPuCBX4cU7trjbuLs4EAt4b3gQHxgdQ=',
    ].join(''),
    'base64',
  );
  const vid = await upload('ساحل.webm', 'video/webm', Buffer.from(recording));
  const copy = await demo.mf.dispatchFetch(demo.origin + '/api/chats/design-team/media/' + vid.id, {
    headers: { Authorization: 'Bearer ' + demo.owner.token },
  });
  const loaded = Buffer.from(await copy.arrayBuffer());
  assert(
    loaded.equals(Buffer.from(recording)),
    `video transfer ${loaded.length} of ${recording.length}`,
  );
  for (const [i, name] of ['هنگام غروب', 'باران بهاری', 'سفر شمال'].entries())
    await upload(name + '.wav', 'audio/wav', audioTrack(128 + i * 32));
  await page.fill('#input-username', 'nila');
  await page.fill('#input-password', 'fixture-only-pass123');
  await click('#auth-submit-btn');
  await openChat();
};
async function library() {
  await click('#cp-tools');
  await click('#cp-library');
  await page.locator('.cc-tile img').first().waitFor();
  assert.equal(await page.locator('.cc-tile').count(), 6);
  await snap('shared-photos');
  await click('.cc-tile');
  await page.waitForFunction(() => document.querySelector('img.cc-stage')?.naturalWidth === 320);
  await click('.cc-back');
  await click('#cc-cat-file');
  await page.getByText('notes.txt', { exact: true }).first().waitFor();
  await click('#cc-cat-link');
  assert.equal(await page.locator('.cc a').first().getAttribute('href'), 'https://example.org/help');
  await click('#cc-cat-video');
  await click('.cc-list .cc-btn');
  await page.waitForFunction(() => {
    const video = document.querySelector('video.cc-stage');
    if (video?.error) throw Error(video.error.message);
    return video?.readyState >= 1;
  });
  await click('.cc-back');
  await click('#cc-cat-audio');
  await click('#cc-play-all');
  await page.waitForSelector('#cc-toggle[data-playback=pause]');
  assert.equal(await page.locator('#cc-tracks .cc-line').count(), 3);
  await page.waitForTimeout(700);
  await snap('music-queue');
  const song = await page.locator('#cc-now').textContent();
  await click('#cc-next');
  await page.waitForSelector('#cc-toggle[data-playback=pause]');
  assert.notEqual(await page.locator('#cc-now').textContent(), song);
  await click('#cc-prev');
  await page.waitForSelector('#cc-toggle[data-playback=pause]');
  assert.equal(await page.locator('#cc-now').textContent(), song);
  await click('#cc-toggle');
  await click('#cc-repeat');
  await click('#cc-shuffle');
  await click('#cc-speed');
  await click('#cc-mute');
  await page.locator('#cc-seek').fill('600');
  assert.equal(await page.locator('#cc-repeat').getAttribute('aria-pressed'), 'true');
  await click('#cc-toggle');
  await close();
  await page.waitForSelector('#cc-mini-toggle[data-playback=pause]');
  await click('#cc-show-queue');
  await click('#cc-tracks .cc-line .cc-btn:last-child');
  assert.equal(await page.locator('#cc-tracks .cc-line').count(), 2);
  await click('#cc-clear');
  await close();
  assert(!(await page.locator('.cc-mini').isVisible()));
  console.log('Shared media, links, audio and mini player OK');
}

async function expressions() {
  const pick = async () => {
    await click('#cp-tools');
    await click('#cp-express');
  };
  await pick();
  await page.locator('#cc-face-love').waitFor();
  await snap('cats');
  await click('#cc-face-love');
  await click('#btn-send-message');
  await page.locator('.message-bubble:not(.pending) .cc-sticker').last().waitFor();
  await pick();
  await click('#cc-mood-emoji');
  await click('#cc-face-magic');
  await click('#btn-send-message');
  await page.locator('.message-bubble:not(.pending) .cc-emoji').last().waitFor();
  await pick();
  await click('#cc-mood-gif');
  await click('.cc-pick img');
  await click('.media-send');
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.image-note img')].some((img) => img.alt.endsWith('.gif')),
  );
  await pick();
  await click('#cc-mood-mine');
  await page.locator('#cc-mine-file').setInputFiles('public/icon-192.png');
  await page.locator('.cc-pick img').first().waitFor();
  await close();
  console.log('Stickers, GIFs, custom emoji and local pack OK');
}

async function social() {
  await menu('hub-social');
  await click('#cc-edit-card');
  await page.fill('#cc-status', 'مشغول طراحی · تا عصر پیام‌هاتون رو می‌خونم');
  await page.fill('#cc-site', 'https://example.org/studio');
  await click('.cc-tone[data-tone=sea]');
  await click('.cc-reader input');
  await click('#cc-save-card');
  await click('#cc-new-story');
  await page.fill('#cc-caption', 'امروز بالاخره یه قدم به هدفمون نزدیک‌تر شدیم :)');
  await click('.cc-tone[data-tone=pine]');
  await page.locator('#cc-story-file').setInputFiles('public/icon-192.png');
  await page.locator('#cc-publish:enabled').waitFor();
  await click('.cc-reader input');
  await click('#cc-publish');
  await page.locator('.cc-open-story').first().waitFor();
  await snap('social-card');
  await click('.cc-open-story');
  await page.locator('.cc-story img').waitFor();
  await snap('story');
  page.once('dialog', (dialog) => dialog.accept());
  await click('#cc-delete-story');
  await page.locator('#cc-new-story').waitFor();
  assert.equal(await page.locator('.cc-open-story').count(), 0);
  await close();
  console.log('Profile and photo story create/read/delete OK');
}

async function bots() {
  await menu('hub-bots');
  await click('#cc-add-bot');
  await page.fill('#cc-bot-name', 'دستیار استودیو');
  await page.fill('#cc-bot-handle', 'studio_bot');
  await page.fill('#cc-description', 'هماهنگی جلسه و اعلام ساعت');
  await click('#cc-visibility-unlisted');
  await page.fill('.cc-command', 'meet');
  await page.fill('.cc-template', 'جلسهٔ تیم طراحی، ساعت {{input}} در استودیو.');
  await click('#cc-save-bot');
  await page.fill('#cc-bot-input', '۱۴:۳۰');
  await click('#cc-invoke');
  await page.locator('#cc-reply').waitFor();
  assert.match(await page.locator('#cc-reply').textContent(), /۱۴:۳۰/);
  await snap('bots');
  await click('#cc-edit-bot');
  await page.fill('.cc-template', 'زمان جدید: {{input}}');
  await click('#cc-save-bot');
  await page.locator('#cc-invoke').waitFor();
  await close();
  await openChat();
  await click('#cp-tools');
  await click('#cp-bots');
  await click('.cc-song');
  await page.fill('#cc-bot-input', '۱۲:۳۰');
  await click('#cc-invoke');
  await click('#cc-to-chat');
  assert.equal(await page.locator('#message-input').inputValue(), 'زمان جدید: ۱۲:۳۰');
  console.log('Bot create, update, invoke and draft OK');
}

async function analytics() {
  if (await page.locator('#btn-back-to-chats').isVisible()) await click('#btn-back-to-chats');
  // Fill the chart with historical, synthetic, local-only activity. Never inserts in the product.
  const past = [];
  for (const [j, n] of [12, 21, 7, 28, 18, 33].entries()) {
    for (let k = 0; k < n; k++)
      past.push(
        db
          .prepare('INSERT INTO messages VALUES (?,?,?,?,?)')
          .bind(
            `qa-${j}-${k}`,
            'fixture-chat-0',
            demo.owner.user.id,
            'note',
            Date.now() - (j + 1) * 86400000 - k * 1000,
          ),
      );
  }
  for (let i = 0; i < past.length; i += 40) await db.batch(past.slice(i, i + 40));
  await menu('btn-menu-admin');
  await click('#admin-metrics');
  await page.locator('#cc-csv').waitFor();
  assert.equal(await page.locator('.cc-column').count(), 7);
  await snap('service-analytics');
  await click('#cc-period-30');
  await page.locator('#cc-chart-joined').click();
  assert.equal(await page.locator('.cc-column').count(), 30);
  const download = page.waitForEvent('download');
  await click('#cc-csv');
  assert((await download).suggestedFilename().endsWith('30d.csv'));
  await close();
  console.log('Administration and CSV OK');
}

try {
  await start();
  await library();
  await expressions();
  await analytics();
  await social();
  await bots();
  assert.deepEqual(failures, []);
} catch (error) {
  await page.screenshot({ path: join(output, 'hub-error.png') });
  throw error;
} finally {
  await browser.close();
  await demo.close();
}
