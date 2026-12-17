import { transform } from 'esbuild';
import { readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';

export async function packWeb(folder) {
  await rm(join(folder, '_headers'), { force: true }); // configuration, not an asset
  await rm(join(folder, 'secure.js'), { force: true }); // shipped as secure.bundle.js
  for (const file of await readdir(folder)) {
    const path = join(folder, file);
    if (!/\.(css|js)$/.test(file) || ['sw.js', 'secure.bundle.js'].includes(file)) continue;
    const options = {
      loader: file.endsWith('.js') ? 'js' : 'css',
      minify: true,
      legalComments: 'inline',
      target: ['chrome105', 'safari16', 'firefox105'],
      charset: 'utf8',
    };
    const result = await transform(await readFile(path, 'utf8'), options);
    if (result.warnings.length) throw new Error(`${file}: ${result.warnings[0].text}`);
    await writeFile(path, result.code);
  }
}
