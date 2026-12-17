import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
import { packWeb } from './pack-web.mjs';
import { mkdir, rm, cp, copyFile, chmod, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const output = 'dist/CHAPAR-Installer';
import { assetConfig } from '../installer/asset-config.mjs';
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
if ((await readFile('public/_headers','utf8')).replace(/\r\n/g, '\n') !== assetConfig(version)._headers) {
  throw new Error('The static asset header policy does not match the release.');
}
if (!(await readFile('src/version.ts', 'utf8')).includes(`'${version}'`)) throw new Error('Application/package versions differ');
if (!(await readFile('public/index.html', 'utf8')).includes(`Chapar ${version}`) || !(await readFile('public/sw.js', 'utf8')).includes(`chapar-messenger-${version}`)) throw new Error('Browser shell/package versions differ');
if(!(await readFile('public/index.html','utf8')).includes(`<meta name="chapar-version" content="${version}">`))throw new Error('Application update metadata/package versions differ');
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== 'installer-v' + version) throw new Error('Release tag/package versions differ');
await rm(output, {recursive: true, force: true});
await mkdir(join(output, 'payload/public'), { recursive: true });
await build({entryPoints:['public/secure.js'],outfile:'public/secure.bundle.js',bundle:true,format:'iife',platform:'browser',target:'es2022',external:['@noble/*'],charset:'utf8',minify:true});
await build({ entryPoints: ['src/index.ts'], outfile: join(output, 'payload/worker.mjs'), bundle: true, format: 'esm', platform:'neutral', mainFields:['browser','module','main'], target: 'es2022', external: ['cloudflare:workers'], minify: true });
await build({ entryPoints: ['src/updater.ts'], outfile: join(output, 'payload/updater.mjs'), bundle: true, format: 'esm', platform:'neutral', mainFields:['browser','module','main'], target: 'es2022', external: ['cloudflare:workers'], minify: true });
await cp('public', join(output, 'payload/public'), { recursive: true });
await packWeb(join(output, 'payload/public'));
await copyFile('schema.sql', join(output, 'payload/schema.sql'));
await cp('migrations', join(output, 'payload/migrations'), { recursive: true });
await writeFile(join(output, 'payload/release.json'), JSON.stringify({ appVersion: version, migrations: (await readdir('migrations')).filter(name => name.endsWith('.sql')).sort() }, null, 2) + '\n');
for (const name of ['start.mjs', 'server.mjs', 'backup.mjs', 'domains.mjs', 'cloudflare.mjs', 'asset-config.mjs', 'deploy.mjs', 'updater.mjs', 'journal.mjs', 'migrations.mjs', 'install.ps1', 'install.sh', 'Start-Windows.cmd', 'Start-Mac.command', 'Start-Linux.sh']) {
  await copyFile(join('installer', name), join(output, name));
}
await cp('installer/ui', join(output, 'ui'), { recursive: true });
await copyFile('public/backup.js',join(output,'ui/backup.js'));
await cp('public/fonts',join(output,'ui/fonts'),{recursive:true});
await copyFile('public/icon.svg', join(output, 'ui/icon.svg'));
await cp('docs', join(output, 'docs'), {recursive: true});
// The welcome copy sits one directory above the original guide in docs.
const welcomeGuide = await readFile('docs/GUIDE-ADMIN.fa.md', 'utf8');
await writeFile(join(output, 'راهنما.md'), welcomeGuide.replaceAll('](releases/', '](docs/releases/'));
for (const name of ['LICENSE', 'NOTICE', 'TRADEMARK.md', 'THIRD-PARTY-NOTICES.md']) {
  await copyFile(name, join(output, name));
}
const html = await readFile(join(output, 'ui/index.html'), 'utf8');
await writeFile(join(output, 'ui/index.html'), html.replaceAll('__INSTALLER_VERSION__', version));
for (const name of ['install.sh', 'Start-Mac.command', 'Start-Linux.sh']) await chmod(join(output, name), 0o755);
const workerHash = createHash('sha256').update(await readFile(join(output, 'payload/worker.mjs'))).digest('hex');
await writeFile(join(output, 'build.json'), JSON.stringify({ installerVersion: version, appVersion: version, workerSha256: workerHash }, null, 2) + '\n');
console.log(`Installer built: ${output} (no runtime npm dependencies)`);

const excluded=new Set(['service_control','service_operations','service_restore','user_sessions','session_security','security_challenges','rate_limits','schema_migrations','push_subscriptions','password_resets','chapar_stories','chapar_story_readers','chapar_list_revisions']);
const db=new DatabaseSync(':memory:');db.exec(await readFile('schema.sql','utf8'));
const tables=Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().filter(row=>!row.name.startsWith('chapar_fts') && !excluded.has(row.name)).map(row=>[row.name,{columns:db.prepare(`PRAGMA table_info("${row.name}")`).all().map(c=>c.name),dependencies:[...new Set(db.prepare(`PRAGMA foreign_key_list("${row.name}")`).all().map(f=>f.table))]}]));
const roomDb=new DatabaseSync(':memory:'),source=await readFile('src/chatRoom.ts','utf8');roomDb.exec(source.match(/this\.ctx\.storage\.sql\.exec\(`([\s\S]*?)`\);/)[1]);
const roomTables=Object.fromEntries(['messages','message_keys','room_meta','sync_queue','message_details','message_reactions','cp_polls','cp_votes','cp_expiry'].map(table=>[table,{columns:roomDb.prepare(`PRAGMA table_info("${table}")`).all().map(c=>c.name)}]));
await writeFile(join(output,'payload/backup-schema.json'),JSON.stringify({tables,roomTables},null,2));db.close();roomDb.close();
