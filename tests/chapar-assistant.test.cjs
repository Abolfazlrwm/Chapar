const { test } = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('esbuild');

test('Chapar Assistant handles translation, summary and audio via a local fake AI binding', async () => {
  const bundle = await build({
    entryPoints: ['src/chapar-assistant.ts'],
    write: false,
    bundle: true,
    platform: 'node',
    format: 'esm',
  });
  const url =
    'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64');
  const { assistant } = await import(url);
  const calls = [];
  let voice = false;
  const env = {
    CHAPAR_AI: {
      async run(model, data) {
        calls.push(model);
        if (model.includes('whisper')) {
          assert.equal(data.audio, 'AQID');
          return { text: 'whisper-local' };
        }
        if (model.includes('m2m100')) {
          assert.equal(data.text, 'hello');
          assert.equal(data.target_lang, 'fa');
          return { translated_text: 'translation-local' };
        }
        assert.equal(data.messages.at(-1).content, '"hello"');
        return { choices: [{ message: { content: 'summary-local' } }] };
      },
    },
    DB: {
      prepare() {
        return {
          bind() {
            return this;
          },
          async first() {
            return { type: 'group', count: 1 };
          },
          async all() {
            return { results: [{ id: 'm', text: 'hello' }] };
          },
        };
      },
    },
    CHAT_ROOM: {
      idFromName(name) {
        return name;
      },
      get() {
        return {
          async fetch(url) {
            if (url.includes('media?id')) return new Response(new Uint8Array([1, 2, 3]));
            return Response.json([
              { id: 'm', text: 'hello', media: voice ? { kind: 'voice', size: 3 } : null },
            ]);
          },
        };
      },
    },
  };
  const call = (task, consent = true) =>
    assistant(
      new Request('https://example.test/api/chapar/assistant', {
        method: 'POST',
        body: JSON.stringify({ consent, language: 'fa', ids: ['m'], chatId: 'team', task }),
      }),
      env,
      'local',
    ).then((response) => response.json());
  await assert.rejects(call('translate', false));
  assert.equal(calls.length, 0);
  assert.equal((await call('translate')).text, 'translation-local');
  assert.equal((await call('brief')).text, 'summary-local');
  voice = true;
  assert.equal((await call('transcribe')).text, 'whisper-local');
  assert.equal(calls.length, 3);
});
