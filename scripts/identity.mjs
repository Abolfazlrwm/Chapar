// Configure only PUBLIC metadata on a fresh fork. Never accept a private key.
import { createPublicKey } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const android = 'android/app/src/main/java/io/github/abolfazlrwm/chapar/UpdateHelper.java';
const files = ['src/update-bundle.ts', 'src/update-key.ts', android, 'windows/updates.js',
  'windows/rules.js', 'installer/install.ps1', 'installer/install.sh',
  'installer/ui/index.html', 'public/index.html', 'installer/server.mjs', 'tests/apps.test.cjs'];
const contents = new Map(await Promise.all(files.map(async file => [file, await readFile(file, 'utf8')])));
const [repositoryId, publicKey] = process.argv.slice(2);
const configuredId = contents.get('src/update-bundle.ts').match(/REPOSITORY_ID = (\d+);/)[1];
const checking = repositoryId === '--check';
const id = checking ? configuredId : repositoryId;
const pin = checking ? contents.get('src/update-key.ts').match(/UPDATE_PUBLIC_KEY = '([^']+)'/)[1] : publicKey;
assert(/^[1-9]\d{0,14}$/.test(id), 'Provide the public GitHub repository number for Abolfazlrwm/Chapar.');
assert(/^[A-Za-z0-9+/]{59}=$/.test(pin), 'Provide an Ed25519 PUBLIC key as base64 DER SPKI.');
const key = createPublicKey({ key: Buffer.from(pin, 'base64'), type: 'spki', format: 'der' });
assert.equal(key.asymmetricKeyType, 'ed25519');
assert.equal(key.export({type: 'spki', format: 'der'}).toString('base64'), pin);
if (checking) {
  if (process.env.GITHUB_REPOSITORY) {
    assert.equal(process.env.GITHUB_REPOSITORY.toLowerCase(), 'abolfazlrwm/chapar');
    assert.equal(process.env.GITHUB_REPOSITORY_ID, id);
  }
  for (const file of [android, 'windows/updates.js']) {
    assert(contents.get(file).includes(`/repositories/${id}/releases/latest`));
  }
  assert(contents.get('windows/rules.js').includes(`UPDATE_PUBLIC_KEY = '${pin}'`));
  assert(contents.get('installer/server.mjs').includes('releaseChannel = true;'));
  console.log('Independent Chapar release identity verified.');
} else {
  assert.equal(configuredId, '0', 'Already configured. Rotate signing keys via an explicit migration.');
  for (const [file, source] of contents) {
    const updated = source.replace('REPOSITORY_ID = 0;', `REPOSITORY_ID = ${id};`)
      .replace('/repositories/0/releases/latest', `/repositories/${id}/releases/latest`)
      .replace("UPDATE_PUBLIC_KEY = 'CHAPAR_NOT_CONFIGURED'", `UPDATE_PUBLIC_KEY = '${pin}'`)
      .replace("'local' -eq 'local'", "'published' -eq 'local'")
      .replace("'local' == 'local'", "'published' == 'local'")
      .replace('data-channel="local"', 'data-channel="published"')
      .replace('const releaseChannel = false;', 'const releaseChannel = true;');
    await writeFile(file, file === 'tests/apps.test.cjs'
      ? updated.replace('/repositories/0/', `/repositories/${id}/`) : updated);
  }
  console.log('Public metadata saved. Review the diff and run node scripts/identity.mjs --check.');
}
