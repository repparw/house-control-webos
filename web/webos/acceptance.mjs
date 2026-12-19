// From web/ with Node 24 and an installed recent Chromium or Chrome:
//   pnpm install --frozen-lockfile
//   pnpm run build:webos
//   pnpm run test:acceptance
// The browser is, in order: $CHROMIUM, the newest $HOME/.t3/tools/chrome-headless-shell
// (with $HOME/.t3/chrome-libs on LD_LIBRARY_PATH when present), then google-chrome,
// google-chrome-stable, chromium or chromium-browser on PATH. Chrome is preferred on
// PATH because GitHub's ubuntu-24.04 runners ship a snapshot Chromium that cannot
// start under their AppArmor user-namespace policy (actions/runner-images#12096).
// The test serves the packaged dist/
// (the input to ares-package) on loopback and uses a disposable browser profile.
// It imports an unlinked plan in the UI and requires no TV or Home Assistant.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants, existsSync, readdirSync } from 'node:fs';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { delimiter, extname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const dist = new URL('../dist/', import.meta.url);
const html = await readFile(new URL('index.html', dist), 'utf8');
assert.match(html, /src="\.\/webostv\/webOSTV.js"/, 'Run pnpm run build:webos first');
for (const file of ['LICENSE', 'UPSTREAM-LICENSE', 'webostv/webOSTV.js', 'webostv/LICENSE-2.0.txt']) await readFile(new URL(file, dist));
const { version } = JSON.parse(await readFile(new URL('appinfo.json', dist), 'utf8'));

async function executable(path) {
  return access(path, constants.X_OK).then(() => true, () => false);
}

function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

export async function findChromium(env = process.env) {
  if (env.CHROMIUM) return { command: env.CHROMIUM, env };
  const home = env.HOME || homedir();
  const shells = join(home, '.t3', 'tools', 'chrome-headless-shell');
  if (existsSync(shells)) {
    const candidates = [];
    for (const entry of readdirSync(shells, { recursive: true, withFileTypes: true })) {
      const path = join(entry.parentPath, entry.name);
      const version = /(?:^|[\\/])(\d+(?:\.\d+){1,3})(?:[\\/]|$)/.exec(path.slice(shells.length))?.[1];
      if (entry.name === 'chrome-headless-shell' && !entry.isDirectory() && version && await executable(path)) {
        candidates.push({ path, version });
      }
    }
    candidates.sort((a, b) => compareVersions(b.version, a.version));
    if (candidates.length) {
      const libs = join(home, '.t3', 'chrome-libs');
      const libraryPath = existsSync(libs) ? [libs, env.LD_LIBRARY_PATH].filter(Boolean).join(delimiter) : env.LD_LIBRARY_PATH;
      return { command: candidates[0].path, env: { ...env, ...(libraryPath ? { LD_LIBRARY_PATH: libraryPath } : {}) } };
    }
  }
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    for (const dir of (env.PATH || '').split(delimiter).filter(Boolean)) {
      if (await executable(join(dir, name))) return { command: join(dir, name), env };
    }
  }
  throw new Error('No Chromium found. Fix: set CHROMIUM=/path/to/chromium, or install chromium or google-chrome on PATH.');
}

const plan = {
  version: 1,
  name: 'Two-floor acceptance home',
  levels: [{ id: 'ground', name: 'Ground' }, { id: 'upper', name: 'Upper' }],
  rooms: [
    { id: 'ground-room', name: 'Ground room', level: 'ground', rect: [0, 0, 5, 5], floor: 'walnut' },
    { id: 'upper-room', name: 'Upper room', level: 'upper', rect: [0, 0, 5, 5], floor: 'tile' },
  ],
  lights: [
    { id: 'ground-light', name: 'Ground lamp', room: 'ground-room', type: 'ceiling', pos: [2.5, 2.5] },
    { id: 'upper-light', name: 'Upper lamp', room: 'upper-room', type: 'ceiling', pos: [2.5, 2.5] },
  ],
};

const contentTypes = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png',
};
const requestedJs = new Set();
const server = createServer(async (request, response) => {
  const path = request.url === '/' ? 'index.html' : request.url.slice(1);
  if (!/^[\w-]+(?:\/[\w-]+)*\.[\w]+$/.test(path)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(new URL(path, dist));
    if (path.endsWith('.js')) requestedJs.add(path);
    response.writeHead(200, {
      'Content-Type': contentTypes[extname(path)] ?? 'application/octet-stream',
      'Content-Security-Policy': "connect-src 'self'; default-src 'self' 'unsafe-inline' data:",
    }).end(body);
  } catch {
    response.writeHead(404).end();
  }
});

async function until(label, condition) {
  const deadline = Date.now() + 15_000;
  do {
    const value = await condition();
    if (value) return value;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${label}`);
}

async function connect(url) {
  const socket = new WebSocket(url);
  const events = new EventTarget();
  const pending = new Map();
  let id = 0;
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) {
      events.dispatchEvent(new CustomEvent(message.method, { detail: message.params }));
      return;
    }
    const reply = pending.get(message.id);
    if (!reply) return;
    pending.delete(message.id);
    reply(message);
  });
  try {
    await once(socket, 'open', { signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    socket.close();
    throw error;
  }
  return {
    socket,
    events,
    send(method, params = {}) {
      const requestId = ++id;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(requestId);
          reject(new Error(`Chromium did not answer ${method}`));
        }, 10_000);
        pending.set(requestId, ({ result, error }) => {
          clearTimeout(timer);
          if (error) reject(new Error(`${method}: ${error.message}`));
          else resolve(result);
        });
        socket.send(JSON.stringify({ id: requestId, method, params }));
      });
    },
  };
}

function pixelDifference(a, b) {
  return a.reduce((total, value, index) => total + Math.abs(value - b[index]), 0) / a.length;
}

async function exercise({ send, events }, url, fixture) {
  const errors = [];
  events.addEventListener('Runtime.exceptionThrown', ({ detail: { exceptionDetails } }) => {
    errors.push(exceptionDetails.exception?.description ?? exceptionDetails.text);
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1280, height: 720, deviceScaleFactor: 1, mobile: false,
  });
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: 'dark' }],
  });
  await send('Page.navigate', { url });

  async function evaluate(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    });
    if (exceptionDetails) throw new Error(result.description ?? exceptionDetails.text);
    return result.value;
  }

  async function press(key, code) {
    const event = { key, windowsVirtualKeyCode: code };
    await send('Input.dispatchKeyEvent', key === 'Enter'
      ? { ...event, type: 'keyDown', text: '\r' }
      : { ...event, type: 'rawKeyDown' });
    await send('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
  }

  // Held-OK sequences need explicit key down/up and repeat flags.
  async function keyDown(key, code, repeat = false) {
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown', key, windowsVirtualKeyCode: code,
      text: key === 'Enter' ? '\r' : undefined, autoRepeat: repeat,
    });
  }
  async function keyUp(key, code) {
    await send('Input.dispatchKeyEvent', {
      type: 'keyUp', key, windowsVirtualKeyCode: code,
    });
  }

  const textIs = (selector, text) => evaluate(
    `document.querySelector(${JSON.stringify(selector)})?.textContent.trim() === ${JSON.stringify(text)}`,
  );
  const focusIs = name => evaluate(
    `(document.activeElement.matches('button') &&
      (document.activeElement.getAttribute('aria-label') || document.activeElement.innerText.replace(/\\s+/g, ' ').trim())) === ${JSON.stringify(name)}`,
  );
  async function move(key, code, name) {
    await press(key, code);
    assert.ok(await focusIs(name), `Expected ${name} to have focus after ${key}`);
  }
  async function selectRoom(name) {
    await press('Enter', 13);
    await until(`${name} selected`, async () =>
      await textIs('h1', name) && await textIs('nav[aria-label="Rooms"] [aria-pressed="true"]', name));
  }
  async function backToWholeHome() {
    await press('BrowserBack', 461);
    await until('Back to select and focus Whole home', async () =>
      await focusIs('Whole home') && await textIs('h1', 'Whole home') &&
      await textIs('nav[aria-label="Rooms"] [aria-pressed="true"]', 'Whole home'));
  }

  await until('bundled demo and initial room focus', async () =>
    await textIs('#status', 'Demo · no real devices') && await focusIs('Whole home'));

  // The packaged app opens in OLED Dark: a pure black canvas, not the silk night backdrop.
  assert.equal(await evaluate('document.documentElement.dataset.theme'), 'oled', 'Expected the OLED theme by default');
  assert.equal(await evaluate('document.documentElement.dataset.appearance'), 'oled', 'Expected the OLED appearance by default');
  assert.equal(await evaluate('getComputedStyle(document.body).backgroundColor'), 'rgb(0, 0, 0)', 'Expected a black OLED body canvas');

  // webOS hides the app on Home and resumes it later. Demo must come back ready, not
  // offline (a9eeab9). Override document.hidden because headless Chromium never hides.
  const demoReady = `(() => { const s = document.querySelector('#status');
    return s.textContent.trim() === 'Demo · no real devices' && !s.classList.contains('offline'); })()`;
  assert.ok(await evaluate(demoReady), 'Expected the demo status to start ready');
  const setHidden = hidden => evaluate(`(() => {
    if (${hidden}) {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    } else {
      delete document.hidden;
      delete document.visibilityState;
    }
    document.dispatchEvent(new Event('visibilitychange'));
    return document.hidden === ${hidden};
  })()`);
  assert.ok(await setHidden(true), 'Could not emulate a hidden page');
  await until('demo paused while hidden', () => evaluate(
    `document.querySelector('#status').textContent.includes('in the background')`,
  ));
  assert.ok(await setHidden(false), 'Could not emulate a visible page');
  await until('demo status ready after resume (green, not offline)', () => evaluate(demoReady));
  await focusIs('Whole home') || await evaluate(`document.querySelector('[data-room="all"]').focus()`);
  assert.ok(await evaluate(`[...document.querySelectorAll('button')].some(button => {
    if (button.textContent.trim() !== 'Sync & connect' || !button.checkVisibility()) return false;
    button.click();
    return true;
  })`), 'Expected a visible Sync & connect button');
  const fileInput = 'input[aria-label="Import floor plan JSON"]';
  await until('visible floor-plan picker', () => evaluate(
    `document.querySelector(${JSON.stringify(fileInput)})?.checkVisibility()`,
  ));

  // The packaged appinfo.json version is visible in Settings and in About.
  const versionText = `Version ${version}`;
  await until('packaged version in Settings', () => evaluate(
    `document.querySelector('.sync-panel .app-version')?.textContent.trim() === ${JSON.stringify(versionText)}`,
  ));
  assert.equal(await evaluate('document.querySelector(\'.appearance-option[data-appearance="oled"]\').getAttribute(\'aria-pressed\')'),
    'true', 'Expected OLED Dark selected by default');

  // Appearance cycles Light -> Auto -> OLED Dark, persisting each choice.
  const appearanceState = `(() => ({
    theme: document.documentElement.dataset.theme,
    appearance: document.documentElement.dataset.appearance,
    background: getComputedStyle(document.body).backgroundColor,
    stored: localStorage.getItem('house-control:webos:theme:v1'),
  }))()`;
  await evaluate('document.querySelector(\'.appearance-option[data-appearance="light"]\').click()');
  await until('Light appearance', async () => {
    const state = await evaluate(appearanceState);
    return state.theme === 'day' && state.appearance === 'light' && state.stored === 'light';
  });
  await evaluate('document.querySelector(\'.appearance-option[data-appearance="auto"]\').click()');
  await until('Auto appearance', async () => {
    const state = await evaluate(appearanceState);
    return state.appearance === 'auto' && state.stored === 'auto';
  });
  await evaluate('document.querySelector(\'.appearance-option[data-appearance="oled"]\').click()');
  await until('OLED Dark appearance restored', async () => {
    const state = await evaluate(appearanceState);
    return state.theme === 'oled' && state.appearance === 'oled' &&
      state.background === 'rgb(0, 0, 0)' && state.stored === 'oled';
  });

  const jsBeforeAbout = requestedJs.size;
  await evaluate(`[...document.querySelectorAll('.sync-panel button')].find(button => button.textContent.trim() === 'About')?.click()`);
  await until('packaged version and lazy QR canvas in About', async () =>
    requestedJs.size > jsBeforeAbout && await evaluate(
      `document.querySelector('.info-panel .sync-description')?.textContent.includes(${JSON.stringify(`Version ${version} · `)}) &&
        (document.querySelector('.info-panel canvas.info-qr')?.width || 0) > 0`,
    ));
  await evaluate('document.querySelector(\'.info-panel .back-button\').click()');
  await until('settings reopened after About', () => evaluate(
    `document.querySelector(${JSON.stringify(fileInput)})?.checkVisibility()`,
  ));
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: fileInput });
  // Setting the file through CDP drives the normal input/change and confirmation flow.
  await send('DOM.setFileInputFiles', { nodeId, files: [fixture] });
  await until('import confirmation', () => focusIs('Cancel'));
  assert.ok(await textIs('#webos-import-description', 'Replace the current floor plan with “Two-floor acceptance home”?'));
  await move('ArrowRight', 39, 'Replace floor plan');
  await press('Enter', 13);
  await until('imported room tabs and reset focus', async () =>
    await focusIs('Whole home') && await textIs('nav button:last-child', 'Upper room'));

  const canvas = 'canvas[aria-label="Interactive 3D home model"]';
  const renderer = await evaluate(`(() => {
    const gl = document.querySelector(${JSON.stringify(canvas)}).getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
  })()`);
  assert.match(renderer ?? '', /SwiftShader/i, 'Expected software WebGL on the model canvas');

  // Sample the middle of the composited model, below the caption and clear of
  // the orbit button. Screenshots also work with a discarded WebGL draw buffer.
  const clip = await evaluate(`(() => {
    const { x, y, width, height } = document.querySelector(${JSON.stringify(canvas)}).getBoundingClientRect();
    return { x: Math.round(x + width * .2), y: Math.round(y + height * .27),
      width: Math.round(width * .6), height: Math.round(height * .62), scale: 1 };
  })()`);
  async function frame() {
    const { data } = await send('Page.captureScreenshot', { clip });
    return evaluate(`(async () => {
      const bytes = Uint8Array.fromBase64(${JSON.stringify(data)});
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const context = new OffscreenCanvas(48, 32).getContext('2d');
      context.drawImage(image, 0, 0, 48, 32);
      image.close();
      return Array.from(context.getImageData(0, 0, 48, 32).data).filter((_, i) => i % 4 !== 3);
    })()`);
  }
  async function settledFrame(label) {
    let previous = await frame();
    let stable = 0;
    return until(`${label} rendering to settle`, async () => {
      const current = await frame();
      stable = pixelDifference(previous, current) < .25 ? stable + 1 : 0;
      previous = current;
      return stable >= 3 && current;
    });
  }

  const ground = await settledFrame('ground-floor overview');
  assert.ok(Math.max(...ground) - Math.min(...ground) > 35, 'Expected visible model detail');

  await move('ArrowRight', 39, 'Ground room');
  await move('ArrowRight', 39, 'Upper room');
  await selectRoom('Upper room');
  assert.equal(await evaluate('document.querySelectorAll("#device-list .light-row").length'), 1);
  assert.equal(await evaluate('document.querySelectorAll("#device-list .light-adjust:not([hidden])").length'), 1);
  await move('ArrowDown', 40, 'Lighting');
  await move('ArrowDown', 40, 'Lights off');
  await move('ArrowDown', 40, 'Upper lamp On');
  const lit = await settledFrame('lit upper room');
  // Held OK repeats must toggle once, not once per repeat.
  await keyDown('Enter', 13);
  for (let repeat = 0; repeat < 5; repeat++) await keyDown('Enter', 13, true);
  await keyUp('Enter', 13);
  await until('upper lamp off once after held OK repeats', () => evaluate(
    `document.activeElement.matches('button.light-row:not([aria-label])[aria-pressed="false"]') &&
      document.activeElement.innerText.replace(/\\s+/g, ' ').trim() === 'Upper lamp Off' &&
      window.__houseTV.state.lights['upper-light'].on === false`,
  ));
  const unlit = await settledFrame('unlit upper room');
  assert.ok(pixelDifference(lit, unlit) > 1, 'Turning off the upper lamp should visibly change its model');
  await press('Enter', 13);
  await until('upper lamp back on', () => evaluate(
    `document.activeElement.matches('button.light-row:not([aria-label])[aria-pressed="true"]') &&
      document.activeElement.innerText.replace(/\\s+/g, ' ').trim() === 'Upper lamp On'`,
  ));

  // A longer hold opens the compact light controls without toggling the lamp.
  await keyDown('Enter', 13);
  for (let repeat = 0; repeat < 3; repeat++) {
    await delay(120);
    await keyDown('Enter', 13, true);
  }
  await delay(300);
  await keyUp('Enter', 13);
  await until('light controls modal opens on long press', () => evaluate(
    `document.querySelector('.light-modal')?.checkVisibility() === true &&
      window.__houseTV.state.lights['upper-light'].on === true`,
  ));
  assert.ok(await evaluate(`
    ['.light-power', '.light-brightness', '.light-temp', '.light-color'].every(selector =>
      document.querySelector('.light-modal ' + selector)?.checkVisibility())
  `), 'Expected power, brightness, color temperature and color controls in the light modal');

  await evaluate('document.querySelector(\'.light-modal [aria-label="Set brightness 50%"]\').click()');
  await until('brightness 50% from the light modal', () => evaluate(
    `window.__houseTV.state.lights['upper-light'].brightness === 0.5 &&
      window.__houseTV.state.lights['upper-light'].on === true`,
  ));
  await evaluate('document.querySelector(\'.light-modal .color-swatch[data-color="#a855f7"]\').click()');
  await until('color swatch from the light modal', () => evaluate(
    `window.__houseTV.state.lights['upper-light'].color === '#a855f7' &&
      document.querySelector('.light-modal .color-swatch[data-color="#a855f7"]').getAttribute('aria-pressed') === 'true'`,
  ));
  await press('BrowserBack', 461);
  await until('light modal closes and restores row focus', () => evaluate(
    `!document.querySelector('.light-modal') &&
      document.activeElement.matches('button.light-row:not([aria-label])') &&
      document.activeElement.innerText.replace(/\\s+/g, ' ').trim() === 'Upper lamp On'`,
  ));

  // ArrowRight focuses the Adjust button; single Enter opens the modal and Back returns focus there.
  await move('ArrowRight', 39, 'Adjust Upper lamp');
  await press('Enter', 13);
  await until('light modal opens on single Enter from Adjust button', () => evaluate(
    `document.querySelector('.light-modal')?.checkVisibility() === true`,
  ));
  await press('BrowserBack', 461);
  await until('light modal closes and restores Adjust button focus', () => evaluate(
    `!document.querySelector('.light-modal') &&
      document.activeElement.matches('button.light-adjust[aria-label="Adjust Upper lamp"]')`,
  ));
  await move('ArrowLeft', 37, 'Upper lamp On');

  // Back clears room focus while keeping the displayed floor. Compare identical
  // overview UI before and after changing floors to avoid mistaking a camera
  // close-up of a room for a floor transition.
  await backToWholeHome();
  const upper = await settledFrame('upper-floor overview');
  assert.ok(pixelDifference(ground, upper) > 3, 'Upper-floor overview should differ from ground');
  await move('ArrowRight', 39, 'Ground room');
  await selectRoom('Ground room');
  await until('ground lamp still on', () => evaluate(
    `[...document.querySelectorAll('button.light-row:not([aria-label])[aria-pressed="true"]')]
      .some(button => button.innerText.replace(/\\s+/g, ' ').trim() === 'Ground lamp On' && button.checkVisibility())`,
  ));
  await backToWholeHome();
  const restored = await settledFrame('restored ground-floor overview');
  assert.ok(pixelDifference(ground, restored) < 1, 'Expected the original ground-floor overview');
  assert.deepEqual(errors, [], 'Uncaught page errors');
}

const profile = await mkdtemp(join(tmpdir(), 'webos-acceptance-'));
let browser;
let exited;
let cdp;
let stderr = '';
try {
  const fixture = join(profile, 'two-floors.json');
  await writeFile(fixture, JSON.stringify(plan));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  const chromium = await findChromium();
  console.log(`Chromium: ${chromium.command}`);
  browser = spawn(chromium.command, [
    // CI runners restrict unprivileged user namespaces, which Chrome's sandbox needs.
    ...(process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
    '--headless', '--ozone-platform=headless', '--no-first-run', '--disable-background-networking', '--disable-component-update',
    '--proxy-server=http://127.0.0.1:1', '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'], env: chromium.env });
  exited = new Promise(resolve => browser.once('close', resolve));
  let launchError;
  browser.on('error', error => { launchError = error; });
  browser.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
  const port = await until('Chromium debugging port', async () => {
    if (launchError) throw launchError;
    assert.equal(browser.exitCode, null, 'Chromium exited during startup');
    const contents = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
    return /^\d+/m.exec(contents)?.[0];
  });
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(5000),
  })).json();
  const page = targets.find(target => target.type === 'page' && target.url === 'about:blank');
  assert.ok(page, 'Expected a blank tab in the disposable Chromium profile');
  cdp = await connect(page.webSocketDebuggerUrl);
  await exercise(cdp, url, fixture);
  console.log('PASS packaged webOS UI: demo ready after hide/resume, SwiftShader render, OLED/appearance, packaged version, room and floor navigation, held-OK repeat guard, light controls modal, Back, simulated light');
} catch (error) {
  if (stderr) console.error(stderr.trim());
  throw error;
} finally {
  cdp?.socket.close();
  if (browser) {
    browser.kill();
    const forceQuit = setTimeout(() => browser.kill('SIGKILL'), 3000);
    await exited;
    clearTimeout(forceQuit);
  }
  server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
