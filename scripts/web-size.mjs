import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';

const folder = process.argv[2] || 'dist/CHAPAR-Installer/payload/public';
const html = await readFile(join(folder, 'index.html'), 'utf8');
const includes = [...html.matchAll(/(?:src|href)="\/([\w.-]+\.(?:css|js))"/g)].map((match) => match[1]);
const files = ['index.html', ...new Set(includes)];
let bytes = 0;
let compressed = 0;
for (const file of files) {
  const data = await readFile(join(folder, file));
  bytes += data.byteLength;
  compressed += brotliCompressSync(data, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
  }).byteLength;
}
console.log(JSON.stringify({ files, bytes, compressed }));
