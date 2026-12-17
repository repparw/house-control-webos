import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { restoreSavedConnection } from '../src/webos-startup.js';
import { createHACredentialStore } from '../src/webos-credentials.js';
import { HAConnection } from '../src/webos-ha.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('restoreSavedConnection starts credentials.load() before boot() resolves', async () => {
  const order = [];
  let finishBoot;
  const bootPromise = new Promise(resolve => { finishBoot = resolve; });

  const run = restoreSavedConnection({
    boot: () => {
      order.push('boot:start');
      return bootPromise.then(() => { order.push('boot:end'); });
    },
    loadCredentials: async () => {
      order.push('load:start');
      return { url: 'http://homeassistant.local:8123', token: 'a'.repeat(40) };
    },
    hasConfig: () => true,
    connect: async saved => {
      order.push('connect:' + saved.url);
    },
    onError: () => {
      order.push('error');
    },
  });

  assert.deepEqual(order, ['load:start', 'boot:start']);
  finishBoot();
  assert.equal(await run, true);
  assert.deepEqual(order, ['load:start', 'boot:start', 'boot:end', 'connect:http://homeassistant.local:8123']);
});

test('restoreSavedConnection captures pre-boot credential rejection and shows toast only after boot renders', async () => {
  const events = [];
  const unhandled = [];
  const onUnhandled = reason => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    let finishBoot;
    let rendered = false;
    const bootPromise = new Promise(resolve => { finishBoot = resolve; });

    const run = restoreSavedConnection({
      boot: async () => {
        await bootPromise;
        rendered = true;
        events.push('boot:rendered');
      },
      loadCredentials: () => Promise.reject(new Error('Keymanager3 unavailable')),
      hasConfig: () => rendered,
      connect: async () => { events.push('connect'); },
      onError: () => { events.push(rendered ? 'toast:after-render' : 'toast:before-render'); },
    });

    await delay(10);
    assert.deepEqual(unhandled, [], 'pre-boot credential failure must not trigger unhandledRejection');
    assert.deepEqual(events, [], 'toast must not fire before boot renders');

    finishBoot();
    assert.equal(await run, false);
    assert.deepEqual(events, ['boot:rendered', 'toast:after-render']);
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('restoreSavedConnection skips connect and toast when boot fails and leaves config unset', async () => {
  const events = [];
  const unhandled = [];
  const onUnhandled = reason => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    const failedLoad = await restoreSavedConnection({
      boot: async () => { events.push('boot:failed'); },
      loadCredentials: () => Promise.reject(new Error('Keymanager3 unavailable')),
      hasConfig: () => false,
      connect: async () => { events.push('connect'); },
      onError: () => { events.push('toast'); },
    });
    const succeededLoad = await restoreSavedConnection({
      boot: async () => { events.push('boot:failed-2'); },
      loadCredentials: async () => ({ url: 'http://homeassistant.local:8123', token: 'a'.repeat(40) }),
      hasConfig: () => false,
      connect: async () => { events.push('connect'); },
      onError: () => { events.push('toast'); },
    });
    await delay(5);
    assert.equal(failedLoad, false);
    assert.equal(succeededLoad, false);
    assert.deepEqual(events, ['boot:failed', 'boot:failed-2']);
    assert.deepEqual(unhandled, []);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('main.js overlaps credentials.load() with boot() and does not duplicate /api/home after connect', () => {
  const mainSource = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(mainSource, /restoreSavedConnection\s*\(/, 'main.js should use restoreSavedConnection');
  assert.doesNotMatch(
    mainSource,
    /\/api\/webos\/ha\/connect[\s\S]{0,120}apply\s*\(\s*await\s+api\s*\(\s*['"]\/api\/home['"]\s*\)\s*\)/,
    'main.js must not call apply(await api("/api/home")) after /api/webos/ha/connect',
  );
  // Only two /api/home fetches should exist in main.js: initial boot() and weboshomechange listener.
  const homeFetches = mainSource.match(/api\(['"]\/api\/home['"]\)/g) ?? [];
  assert.equal(homeFetches.length, 2, 'main.js should only fetch /api/home in boot() and weboshomechange');
});

test('pipelined startup reduces elapsed time to live state and sequential round-trips', async () => {
  const STEP_MS = 25;
  const creds = { url: 'http://192.168.0.20:8123', token: 'example-long-lived-token-0123456789' };

  function makeDelayedKeymanager() {
    const records = new Map();
    let key;
    const ops = new Map();
    let nextHandle = 0;
    const storage = {
      getItem: id => records.get(id) ?? null,
      setItem: (id, value) => { records.set(id, value); },
      removeItem: id => records.delete(id),
    };
    const request = async (method, parameters) => {
      await delay(STEP_MS);
      if (method === 'generateKey') {
        key = randomBytes(32);
        return { returnValue: true };
      }
      if (method === 'begin') {
        const iv = parameters.params.iv ? Buffer.from(parameters.params.iv, 'base64') : randomBytes(12);
        const handle = String(++nextHandle);
        ops.set(handle, { iv, purpose: parameters.params.purpose[0] });
        return { returnValue: true, handle, iv: iv.toString('base64') };
      }
      if (method === 'finish') {
        const { iv, purpose } = ops.get(parameters.handle);
        const input = Buffer.from(parameters.data, 'base64');
        if (purpose === 'encrypt') {
          const cipher = createCipheriv('aes-256-gcm', key, iv);
          return { returnValue: true, output: Buffer.concat([cipher.update(input), cipher.final(), cipher.getAuthTag()]).toString('base64') };
        }
        const decipher = createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(input.subarray(-16));
        return { returnValue: true, output: Buffer.concat([decipher.update(input.subarray(0, -16)), decipher.final()]).toString('base64') };
      }
      if (method === 'abort') {
        ops.delete(parameters.handle);
        return { returnValue: true };
      }
      return { returnValue: true };
    };
    return { request, storage };
  }

  class DelayedSocket {
    constructor() {
      this.readyState = 1;
      this.inFlight = 0;
      this.maxConcurrent = 0;
      setTimeout(() => this.emit({ type: 'auth_required' }), STEP_MS);
    }
    emit(msg) { this.onmessage?.({ data: JSON.stringify(msg) }); }
    send(text) {
      const msg = JSON.parse(text);
      if (msg.type === 'auth') {
        setTimeout(() => this.emit({ type: 'auth_ok' }), STEP_MS);
        return;
      }
      this.inFlight += 1;
      this.maxConcurrent = Math.max(this.maxConcurrent, this.inFlight);
      setTimeout(() => {
        this.inFlight -= 1;
        if (msg.type === 'subscribe_events') {
          this.emit({ id: msg.id, type: 'result', success: true, result: null });
        } else if (msg.type === 'get_states') {
          this.emit({
            id: msg.id,
            type: 'result',
            success: true,
            result: [{ entity_id: 'light.kitchen', state: 'on', last_updated: '2026-11-22T18:00:00Z' }],
          });
        }
      }, STEP_MS);
    }
    close() { this.readyState = 3; }
  }

  const platform = makeDelayedKeymanager();
  await createHACredentialStore(platform).save(creds);

  // Simulated legacy sequential baseline:
  // boot (2*STEP) -> begin (STEP) -> finish (STEP) -> abort (STEP) -> auth_req (STEP) -> auth (STEP) -> subscribe (STEP) -> get_states (STEP) = 9 steps
  const baselineStart = performance.now();
  await delay(STEP_MS * 2); // boot + 3D render
  const seqRecord = JSON.parse(platform.storage.getItem('house-control-ha-encrypted-v1'));
  const seqBegin = await platform.request('begin', {
    name: 'house-control-ha-aes-gcm-v1',
    params: { type: 'AES', mode: ['GCM'], padding: ['None'], purpose: ['decrypt'], mac_length: '128', iv: seqRecord.iv },
  });
  await platform.request('finish', { handle: seqBegin.handle, data: seqRecord.ciphertext });
  await platform.request('abort', { handle: seqBegin.handle });
  await delay(STEP_MS * 4); // auth_required + auth + subscribe_events + get_states sequentially
  const baselineElapsed = performance.now() - baselineStart;

  // Optimized path:
  // max(boot 2*STEP, begin+finish 2*STEP) + auth_req (STEP) + auth (STEP) + pipelined(subscribe+get_states 1*STEP) = 5 steps
  let lastSocket;
  class TrackedSocket extends DelayedSocket {
    constructor(url) {
      super(url);
      lastSocket = this;
    }
  }
  const store = createHACredentialStore(platform);
  const liveStates = [];
  const optimizedStart = performance.now();
  await restoreSavedConnection({
    boot: () => delay(STEP_MS * 2),
    loadCredentials: () => store.load(),
    hasConfig: () => true,
    connect: async saved => {
      const ha = new HAConnection(TrackedSocket);
      await ha.connect(saved.url, saved.token, state => liveStates.push(state));
      ha.close();
    },
    onError: () => assert.fail('unexpected restore error'),
  });
  const optimizedElapsed = performance.now() - optimizedStart;

  assert.equal(liveStates.length, 1);
  assert.equal(liveStates[0].entity_id, 'light.kitchen');
  assert.equal(lastSocket.maxConcurrent, 2, 'subscribe_events and get_states should run concurrently in 1 round-trip');
  assert.ok(
    optimizedElapsed < baselineElapsed * 0.75,
    `expected optimized startup (${Math.round(optimizedElapsed)}ms) to be significantly faster than sequential baseline (${Math.round(baselineElapsed)}ms)`,
  );
});
