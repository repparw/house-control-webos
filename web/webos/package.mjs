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

// Verify initial bundle budget, lazy chunks, stripped postprocessing, and safe filenames.
const MAIN_BUNDLE_BUDGET_BYTES = 150 * 1024;
const QRCODE_SIGNATURE = 'The amount of data is too big to be stored in a QR Code';
const assetsDir = new URL('../dist/assets/', import.meta.url);
const assetNames = (await readdir(assetsDir)).sort();
for (const name of assetNames) {
  assert.match(name, /^[\w-]+\.[\w]+$/, `Asset filename "${name}" must match ^[\\w-]+\\.[\\w]+$ for the packaged static server`);
}

const jsAssets = assetNames.filter(name => name.endsWith('.js'));
const mainName = jsAssets.find(name => /^main-[\w-]+\.js$/.test(name));
assert.ok(mainName, 'Expected a main-*.js entry bundle in dist/assets/');

const mainUrl = new URL(mainName, assetsDir);
const { size: mainSize } = await stat(mainUrl);
assert.ok(
  mainSize <= MAIN_BUNDLE_BUDGET_BYTES,
  `Initial bundle ${mainName} (${(mainSize / 1024).toFixed(2)} kB) exceeds ${(MAIN_BUNDLE_BUDGET_BYTES / 1024).toFixed(0)} kB budget`,
);

let hasQRCodeChunk = false;
let hasWorldChunk = false;
for (const name of jsAssets) {
  const text = await readFile(new URL(name, assetsDir), 'utf8');
  assert.ok(!text.includes('EffectComposer'), `Unexpected EffectComposer in dist/assets/${name}`);
  assert.ok(!text.includes('UnrealBloomPass'), `Unexpected UnrealBloomPass in dist/assets/${name}`);
  if (name === mainName) {
    assert.ok(!text.includes(QRCODE_SIGNATURE), `Initial bundle ${mainName} must not statically bundle qrcode`);
    assert.ok(!text.includes('WebGLRenderer'), `Initial bundle ${mainName} must not statically bundle Three.js`);
  } else {
    if (text.includes(QRCODE_SIGNATURE)) hasQRCodeChunk = true;
    if (/^world-[\w-]+\.js$/.test(name) && text.includes('WebGLRenderer')) hasWorldChunk = true;
  }
}
assert.ok(hasQRCodeChunk, 'Expected a separate lazy-loaded qrcode chunk in dist/assets/');
assert.ok(hasWorldChunk, 'Expected a separate lazy-loaded world-*.js chunk in dist/assets/');
