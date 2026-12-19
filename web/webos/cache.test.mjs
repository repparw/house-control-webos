import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fingerprint, restoreCachedState, serializeStateCache, snapshotDeviceState, deviceStateChanged, createStateCache } from '../src/webos-cache.js';

const STATE_KEY = 'house-control:webos:state:v1';
const demoLoftPlan = JSON.parse(await readFile(new URL('../public/plans/demo-loft.json', import.meta.url), 'utf8'));

function linkedDemoPlan() {
  const plan = structuredClone(demoLoftPlan);
  plan.lights[0].link = { service: 'homeassistant', id: 'light.loft_main' };
  return plan;
}

class FakeSocket {
  static instances = [];
  static states = [];
  constructor() {
    this.readyState = 1;
    FakeSocket.instances.push(this);
    queueMicrotask(() => this.emit({ type: 'auth_required' }));
  }
  emit(msg) { this.onmessage?.({ data: JSON.stringify(msg) }); }
  send(raw) {
    const msg = JSON.parse(raw);
    if (msg.type === 'auth') queueMicrotask(() => this.emit({ type: 'auth_ok' }));
    else if (msg.type === 'subscribe_events') {
      this.subId = msg.id;
      queueMicrotask(() => this.emit({ id: msg.id, type: 'result', success: true, result: null }));
    } else if (msg.type === 'get_states') {
      queueMicrotask(() => this.emit({ id: msg.id, type: 'result', success: true, result: structuredClone(FakeSocket.states) }));
    } else if (msg.type === 'call_service') {
      queueMicrotask(() => this.emit({ id: msg.id, type: 'result', success: true, result: null }));
    }
  }
  emitState(entityId, state, attributes = {}) {
    this.emit({
      type: 'event', id: this.subId,
      event: { event_type: 'state_changed', data: { entity_id: entityId, new_state: { entity_id: entityId, state, attributes, last_updated: new Date().toISOString() } } },
    });
  }
  close() { this.readyState = 3; this.onclose?.(); }
}

let seq = 0;
const loadWebos = async () => (await import(`../src/webos.js?cache=${++seq}`)).webosAPI;
const flushMicrotasks = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

async function withAdapter(fn) {
  mock.timers.enable({ apis: ['setTimeout'] });
  const store = new Map();
  const writes = [];
  const win = new EventTarget();
  let changeEvents = 0;
  win.addEventListener('weboshomechange', () => { changeEvents++; });
  globalThis.localStorage = {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => { const text = String(v); writes.push({ key: k, value: text, bytes: Buffer.byteLength(text) }); store.set(k, text); },
    removeItem: k => store.delete(k),
  };
  globalThis.window = /** @type {any} */ (win);
  globalThis.WebSocket = /** @type {any} */ (FakeSocket);
  globalThis.fetch = /** @type {any} */ (async () => ({ ok: true, json: async () => structuredClone(demoLoftPlan) }));
  FakeSocket.instances = [];
  FakeSocket.states = [{ entity_id: 'light.loft_main', state: 'off', attributes: { friendly_name: 'Main Loft', supported_color_modes: ['brightness'], brightness: 100 }, last_updated: new Date().toISOString() }];

  const plan = linkedDemoPlan();
  const webosAPI = await loadWebos();
  try {
    await webosAPI('/api/import', { plan, confirm: true });
    await webosAPI('/api/webos/ha/connect', { url: '192.168.0.20', token: 'a'.repeat(40) });
    mock.timers.tick(600);
    await flushMicrotasks();
    writes.length = 0;
    changeEvents = 0;
    await fn({ webosAPI, plan, store, writes, win, socket: FakeSocket.instances[0], get changeEvents() { return changeEvents; } });
  } finally {
    await webosAPI('/api/webos/ha/disconnect', {}).catch(() => {});
    mock.timers.reset();
  }
}

test('serializeStateCache and restoreCachedState support compact v2, pending authority, and legacy v1', () => {
  const plan = linkedDemoPlan();
  const linkedId = plan.lights[0].id;
  const simId = plan.lights[1].id;
  const home = {
    plan,
    state: {
      lights: {
        [linkedId]: { on: true, brightness: 0.9, temp: 3000, color: null, displayName: 'Loft', known: true, pending: true },
        [simId]: { on: false, brightness: 0.3, temp: 3500, color: '#ffaa00' },
      },
      acs: {},
    },
  };
  const pending = new Map([[`lights:${linkedId}`, { authority: { on: false, brightness: 0.4 } }]]);
  const serialized = serializeStateCache(home, pending);
  const raw = JSON.stringify(serialized);
  assert.equal(serialized.version, 2);
  assert.equal(serialized.planFingerprint, fingerprint(plan));
  assert.equal(/** @type {any} */ (serialized).plan, undefined);
  assert.ok(Buffer.byteLength(raw) < 2048);
  assert.equal(serialized.state.lights[linkedId].on, false);

  const storage = new Map([[STATE_KEY, raw]]);
  const makeTarget = () => ({ plan, state: { lights: { [linkedId]: { on: false, known: false, stale: false }, [simId]: { on: true } }, acs: {} } });
  const targetV2 = makeTarget();
  assert.equal(restoreCachedState(targetV2, { getItem: k => storage.get(k) }, STATE_KEY), true);
  assert.equal(targetV2.state.lights[simId].on, false);
  assert.equal(targetV2.state.lights[linkedId].displayName, 'Loft');
  assert.equal(targetV2.state.lights[linkedId].stale, true);

  // Legacy v1 cache restores on matching plan and ignores mismatched plan.
  const targetV1 = makeTarget();
  const legacy = JSON.stringify({ version: 1, plan, state: { lights: { [simId]: { on: false }, [linkedId]: { on: true, displayName: 'Legacy', known: true } }, acs: {} } });
  assert.equal(restoreCachedState(targetV1, { getItem: () => legacy }, STATE_KEY), true);
  assert.equal(targetV1.state.lights[linkedId].displayName, 'Legacy');
  assert.equal(restoreCachedState(makeTarget(), { getItem: () => JSON.stringify({ version: 1, plan: { ...plan, name: 'Other' }, state: { lights: {}, acs: {} } }) }, STATE_KEY), false);

  // Lightweight field check detects primitive and nested capability changes without JSON.stringify.
  const lightState = { on: true, brightness: 0.5, capabilities: { brightness: true, temp: false, color: false, minTemp: 2200, maxTemp: 6500 } };
  const snap = snapshotDeviceState(lightState);
  assert.equal(deviceStateChanged(snap, { ...lightState, capabilities: { ...lightState.capabilities } }), false);
  assert.equal(deviceStateChanged(snap, { ...lightState, brightness: 0.6 }), true);
  assert.equal(deviceStateChanged(snap, { ...lightState, capabilities: { ...lightState.capabilities, color: true } }), true);
});

test('unrelated/unchanged HA frames skip work and linked bursts debounce into 1 compact v2 write', async () => {
  await withAdapter(async env => {
    for (let i = 0; i < 100; i++) env.socket.emitState('sensor.power_usage', String(200 + i));
    env.socket.emitState('light.loft_main', 'off', { friendly_name: 'Main Loft', supported_color_modes: ['brightness'], brightness: 100 });
    await flushMicrotasks();
    mock.timers.tick(1000);
    assert.equal(env.writes.filter(w => w.key === STATE_KEY).length, 0);
    assert.equal(env.changeEvents, 0);

    for (let i = 1; i <= 20; i++) {
      env.socket.emitState('light.loft_main', 'on', { friendly_name: 'Main Loft', supported_color_modes: ['brightness'], brightness: Math.min(255, i * 12) });
      await flushMicrotasks();
      mock.timers.tick(20);
    }
    assert.equal(env.changeEvents, 20);
    assert.equal(env.writes.filter(w => w.key === STATE_KEY).length, 0);

    mock.timers.tick(500);
    const stateWrites = env.writes.filter(w => w.key === STATE_KEY);
    assert.equal(stateWrites.length, 1);
    assert.ok(stateWrites[0].bytes < 2048);
    assert.equal(JSON.parse(stateWrites[0].value).state.lights[env.plan.lights[0].id].on, true);
  });
});

test('connect emits once, pagehide flushes pending state for reload, and /api/demo cancels timers', async () => {
  await withAdapter(async ({ webosAPI, plan, store, writes, win }) => {
    const lightId = plan.lights[0].id;
    // Verify single connected notification on reconnect.
    await webosAPI('/api/webos/ha/disconnect', {});
    await flushMicrotasks();
    const statesSeen = [];
    win.addEventListener('weboshomechange', async () => { statesSeen.push((await webosAPI('/api/home')).connection.state); });
    await webosAPI('/api/webos/ha/connect', { url: '192.168.0.20', token: 'b'.repeat(40) });
    await flushMicrotasks();
    assert.equal(statesSeen.filter(s => s === 'connected').length, 1);

    // Pending linked update flushes synchronously on pagehide and restores on fresh boot.
    writes.length = 0;
    FakeSocket.instances.at(-1).emitState('light.loft_main', 'on', { friendly_name: 'Main Loft' });
    await flushMicrotasks();
    assert.equal(writes.filter(w => w.key === STATE_KEY).length, 0);
    win.dispatchEvent(new Event('pagehide'));
    assert.equal(writes.filter(w => w.key === STATE_KEY).length, 1);

    const reloaded = await (await loadWebos())('/api/home');
    assert.equal(reloaded.state.lights[lightId].on, true);
    assert.equal(reloaded.state.lights[lightId].stale, true);

    // /api/demo cancels pending debounced writes so STATE_KEY stays deleted.
    await webosAPI('/api/action', { kind: 'light', id: plan.lights[1].id, on: false });
    await webosAPI('/api/demo', { enabled: true });
    mock.timers.tick(1000);
    assert.equal(store.has(STATE_KEY), false);
  });
});

test('createStateCache does not emit duplicate weboshomechange after cancel and reschedule', async () => {
  const prevWindow = globalThis.window;
  const win = new EventTarget();
  let events = 0;
  win.addEventListener('weboshomechange', () => { events++; });
  globalThis.window = /** @type {any} */ (win);
  const cache = createStateCache({
    stateKey: STATE_KEY,
    getStorage: () => null,
    getHome: () => ({ plan: demoLoftPlan, state: { lights: {}, acs: {} } }),
    getPendingCommands: () => new Map(),
    debounceMs: 500,
  });
  try {
    cache.schedule(); // queues stale microtask (gen 0)
    queueMicrotask(() => { cache.schedule(); }); // runs right after stale microtask, before gen 1 drains
    cache.cancel(); // advances to gen 1
    cache.schedule(); // queues active microtask (gen 1)
    await flushMicrotasks();
    assert.equal(events, 1);
  } finally {
    cache.cancel();
    globalThis.window = prevWindow;
  }
});
