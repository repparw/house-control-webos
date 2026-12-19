// Serves the packaged dist/ (the input to ares-package) the way a TV loads it.
// Playwright's webServer starts this; run `pnpm run build` first.
// The CSP mirrors the production intent: the packaged app may open WebSockets
// only to its Home Assistant host, so the tests prove ws://homeassistant:* is
// enough and no script/source rule is relaxed.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const E2E_CSP = "default-src 'self' 'unsafe-inline' data:; connect-src 'self' ws://homeassistant:*";
const REQUIRED_FILES = ['LICENSE', 'UPSTREAM-LICENSE', 'webostv/webOSTV.js', 'webostv/LICENSE-2.0.txt'];
const contentTypes = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png',
};

function toDirURL(distDir) {
  if (distDir instanceof URL) return distDir.href.endsWith('/') ? distDir : new URL(`${distDir.href}/`);
  return pathToFileURL(distDir.endsWith('/') ? distDir : `${distDir}/`);
}

export async function verifyDist(distDir) {
  const base = toDirURL(distDir);
  const html = await readFile(new URL('index.html', base), 'utf8').catch(() => null);
  if (!html?.includes('./webostv/webOSTV.js')) {
    throw new Error('dist/index.html does not package webOSTV.js. Fix: run pnpm run build first.');
  }
  for (const file of REQUIRED_FILES) {
    await readFile(new URL(file, base)).catch(() => {
      throw new Error(`dist/${file} is missing. Fix: run pnpm run build first.`);
    });
  }
}

export function createDistServer(distDir, { csp, onServe } = {}) {
  if (!csp) throw new Error('createDistServer requires a csp option.');
  const base = toDirURL(distDir);
  return createServer(async (request, response) => {
    const path = request.url === '/' ? 'index.html' : request.url.slice(1);
    if (!/^[\w-]+(?:\/[\w-]+)*\.[\w]+$/.test(path)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(new URL(path, base));
      onServe?.(path);
      response.writeHead(200, {
        'Content-Type': contentTypes[extname(path)] ?? 'application/octet-stream',
        'Content-Security-Policy': csp,
      }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dist = new URL('../dist/', import.meta.url);
  const port = Number(process.env.E2E_PORT || 47123);
  try {
    await verifyDist(dist);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  const server = createDistServer(dist, { csp: E2E_CSP });
  server.on('error', error => {
    console.error(`Could not serve dist/ on 127.0.0.1:${port}: ${error.message}`);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1');
}