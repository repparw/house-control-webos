import assert from 'node:assert/strict';
import { copyFile, cp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
await copyFile(new URL('./appinfo.json', import.meta.url), new URL('../dist/appinfo.json', import.meta.url));
await copyFile(new URL('./icon.png', import.meta.url), new URL('../dist/icon.png', import.meta.url));
await copyFile(new URL('../../LICENSE', import.meta.url), new URL('../dist/LICENSE', import.meta.url));
await copyFile(new URL('../../UPSTREAM-LICENSE', import.meta.url), new URL('../dist/UPSTREAM-LICENSE', import.meta.url));

await cp(new URL('./vendor/', import.meta.url), new URL('../dist/webostv/', import.meta.url), { recursive: true });
const index = new URL('../dist/index.html', import.meta.url);
const html = await readFile(index, 'utf8');
if (!html.includes('./webostv/webOSTV.js')) await writeFile(index, html.replace('</head>', '<script src="./webostv/webOSTV.js"></script></head>'));

// Verify initial bundle budget and lazy chunk split.
const assetsDir = new URL('../dist/assets/', import.meta.url);
const jsAssets = (await readdir(assetsDir)).filter(name => name.endsWith('.js'));
const mainName = jsAssets.find(name => /^main-[\w-]+\.js$/.test(name));
assert.ok(mainName, 'Expected main-*.js entry bundle in dist/assets/');
assert.ok((await stat(new URL(mainName, assetsDir))).size <= 150 * 1024, `${mainName} exceeds 150 kB initial bundle budget`);
assert.ok(jsAssets.some(name => /^world-[\w-]+\.js$/.test(name)), 'Expected separate lazy world-*.js chunk');
assert.ok(jsAssets.length >= 3, 'Expected separate lazy chunks for 3D world and qrcode');
