// Disposable local-only sandbox with fictional contacts, no Cloudflare account needed.
import { createNavigationFixture } from '../tests/browser/fixture.mjs';
const demo = await createNavigationFixture({
  outboundService: async () => new Response('Local sandbox', { status: 503 }),
});
const url = new URL(demo.origin);
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
  await demo.close();
  throw new Error('Demo must stay on loopback.');
}
console.log(`
    CHAPAR / LOCAL PREVIEW
    Open:     ${demo.origin}
    Users:    nila, sara
    Password: fixture-only-pass123
    Fictional data only. Press Ctrl+C to stop.
`);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await demo.close();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
