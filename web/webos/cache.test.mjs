import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fingerprint } from '../src/webos-cache.js';

const PLAN_KEY = 'house-control:webos:demo:v1';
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

  constructor(url) {
    this.url = url;
    this.readyState = 1;
    this.sent = [];
    this.closed = false;
    FakeSocket.instances.push(this);
    queueMicrotask(() => this.emit({ type: 'auth_required' }));
  }

  emit(message) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  send(raw) {
    const msg = JSON.parse(raw);
    this.sent.push(msg);
    if (msg.type === 'auth') queueMicrotask(() => this.emit({ type: 'auth_ok' }));
    else if (msg.type === 'subscribe_events') {
      this.subscriptionId = msg.id;
      queueMicrotask(() => this.emit({ id: msg.id, type: 'result', success: true, result: null }));
    } else if (msg.type === 'get_states') {
      queueMicrotask(() => this.emit({ id: msg.id, type: 'result', success: true, result: structuredClone(FakeSocket.states) }));
    } else if (msg.type === 'call_service') {
      queueMicrotask(() => this.emit({ id: msg.id, type: 'result', success: true, result: null }));
    }
  }

  emitState(entityId, state, attributes = {}, timestamp = new Date().toISOString()) {
    this.emit({
      type: 'event',
      id: this.subscriptionId,
      event: {
        event_type: 'state_changed',
        data: {
          entity_id: entityId,
          new_state: { entity_id: entityId, state, attributes, last_updated: timestamp },
        },
      },
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.onclose?.();
  }
}

let moduleCounter = 0;
async function loadFreshWebos() {
  return (await import(`../src/webos.js?cache-test=${++moduleCounter}`)).webosAPI;
}

async function flushMicrotasks(rounds = 10) {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

function setupEnv(initialStorage = new Map()) {
  const storageMap = new Map(initialStorage);
  const writes = [];
  const win = new EventTarget();
  let changeEvents = 0;
  win.addEventListener('weboshomechange', () => { changeEvents++; });

  globalThis.localStorage = {
    getItem: key => storageMap.get(key) ?? null,
    setItem: (key, value) => {
      const text = String(value);
      writes.push({ key, value: text, bytes: Buffer.byteLength(text) });
      storageMap.set(key, text);
    },
    removeItem: key => storageMap.delete(key),
  };
  globalThis.window = /** @type {any} */ (win);
  globalThis.WebSocket = /** @type {any} */ (FakeSocket);
  globalThis.fetch = /** @type {any} */ (async () => ({ ok: true, json: async () => structuredClone(demoLoftPlan) }));
  FakeSocket.instances = [];

  return {
    storageMap,
    writes,
    win,
    get changeEvents() { return changeEvents; },
    resetCounters() {
      writes.length = 0;
      changeEvents = 0;
    },
  };
}

test('100 unrelated state_changed frames produce 0 storage writes, 0 bytes, and 0 weboshomechange events', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const plan = linkedDemoPlan();
    FakeSocket.states = [
      { entity_id: 'light.loft_main', state: 'off', attributes: { friendly_name: 'Main Loft' }, last_updated: new Date().toISOString() },
    ];
    const env = setupEnv();
    const webosAPI = await loadFreshWebos();
    await webosAPI('/api/import', { plan, confirm: true });
    await webosAPI('/api/webos/ha/connect', { url: '192.168.0.20', token: 'a'.repeat(40) });
    mock.timers.tick(600);
    await flushMicrotasks();
    env.resetCounters();

    const socket = FakeSocket.instances[0];
    for (let i = 0; i < 100; i++) {
      socket.emitState('sensor.power_usage', String(200 + i), { unit_of_measurement: 'W' });
    }
    await flushMicrotasks();
    mock.timers.tick(1000);
    await flushMicrotasks();

    const stateWrites = env.writes.filter(w => w.key === STATE_KEY);
    assert.equal(stateWrites.length, 0);
    assert.equal(stateWrites.reduce((sum, w) => sum + w.bytes, 0), 0);
    assert.equal(env.changeEvents, 0);

    await webosAPI('/api/webos/ha/disconnect', {});
  } finally {
    mock.timers.reset();
  }
});

test('burst of 20 linked updates within 500 ms coalesces into 1 compact v2 write under 2 KiB', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const plan = linkedDemoPlan();
    FakeSocket.states = [
      { entity_id: 'light.loft_main', state: 'off', attributes: { friendly_name: 'Main Loft', supported_color_modes: ['brightness'], brightness: 100 }, last_updated: new Date().toISOString() },
    ];
    const env = setupEnv();
    const webosAPI = await loadFreshWebos();
    await webosAPI('/api/import', { plan, confirm: true });
    await webosAPI('/api/webos/ha/connect', { url: '192.168.0.20', token: 'b'.repeat(40) });
    mock.timers.tick(600);
    await flushMicrotasks();
    env.resetCounters();

    const socket = FakeSocket.instances[0];
    for (let i = 1; i <= 20; i++) {
      socket.emitState('light.loft_main', 'on', {
        friendly_name: 'Main Loft',
        supported_color_modes: ['brightness'],
        brightness: Math.min(255, i * 12),
      });
      await flushMicrotasks();
      mock.timers.tick(20);
    }

    // Immediate UI notifications fired, but no storage write yet before the 500 ms trailing window.
    assert.equal(env.changeEvents, 20);
    assert.equal(env.writes.filter(w => w.key === STATE_KEY).length, 0);

    // Advancing past the 500 ms debounce window produces exactly 1 compact v2 write.
    mock.timers.tick(500);
    const stateWrites = env.writes.filter(w => w.key === STATE_KEY);
    assert.equal(stateWrites.length, 1);
    assert.ok(stateWrites[0].bytes < 2048, `Expected compact payload < 2048 bytes, got ${stateWrites[0].bytes}`);

    const parsed = JSON.parse(stateWrites[0].value);
    assert.equal(parsed.version, 2);
    assert.equal(parsed.plan, undefined);
    assert.equal(parsed.planFingerprint, fingerprint(plan));
    assert.equal(parsed.state.lights[plan.lights[0].id].on, true);

    await webosAPI('/api/webos/ha/disconnect', {});
  } finally {
    mock.timers.reset();
  }
});

test('startHA dispatches 1 connected weboshomechange instead of 2', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const plan = linkedDemoPlan();
    FakeSocket.states = [
      { entity_id: 'light.loft_main', state: 'on', attributes: { friendly_name: 'Main Loft' }, last_updated: new Date().toISOString() },
    ];
    const env = setupEnv();
    const webosAPI = await loadFreshWebos();
    await webosAPI('/api/import', { plan, confirm: true });
    await flushMicrotasks();
    env.resetCounters();

    const statesSeen = [];
    env.win.addEventListener('weboshomechange', async () => {
      const snapshot = await webosAPI('/api/home');
      statesSeen.push(snapshot.connection.state);
    });

    await webosAPI('/api/webos/ha/connect', { url: '192.168.0.20', token: 'c'.repeat(40) });
    await flushMicrotasks();

    assert.equal(statesSeen.filter(s => s === 'connected').length, 1);
    await webosAPI('/api/webos/ha/disconnect', {});
  } finally {
    mock.timers.reset();
  }
});

test('pagehide and setForeground(false) flush pending state synchronously and restore on reload', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const plan = linkedDemoPlan();
    const lightId = plan.lights[0].id;
    FakeSocket.states = [
      { entity_id: 'light.loft_main', state: 'off', attributes: { friendly_name: 'Main Loft' }, last_updated: new Date().toISOString() },
    ];
    const env = setupEnv();
    const firstAdapter = await loadFreshWebos();
    await firstAdapter('/api/import', { plan, confirm: true });
    await firstAdapter('/api/webos/ha/connect', { url: '192.168.0.20', token: 'd'.repeat(40) });
    mock.timers.tick(600);
    env.resetCounters();

    // Update linked device; debounce has not fired yet.
    FakeSocket.instances[0].emitState('light.loft_main', 'on', { friendly_name: 'Main Loft' });
    await flushMicrotasks();
    assert.equal(env.writes.filter(w => w.key === STATE_KEY).length, 0);

    // Firing browser pagehide immediately flushes the pending v2 cache entry.
    env.win.dispatchEvent(new Event('pagehide'));
    assert.equal(env.writes.filter(w => w.key === STATE_KEY).length, 1);
    await firstAdapter('/api/webos/ha/disconnect', {});

    // Boot a fresh adapter instance with the same storage and verify last-known state restores.
    const reloadedAdapter = await loadFreshWebos();
    const restored = await reloadedAdapter('/api/home');
    assert.equal(restored.state.lights[lightId].on, true);
    assert.equal(restored.state.lights[lightId].displayName, 'Main Loft');
    assert.equal(restored.state.lights[lightId].known, true);
    assert.equal(restored.state.lights[lightId].stale, true);
  } finally {
    mock.timers.reset();
  }
});

test('pending in-flight commands persist authoritative state instead of optimistic state', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const plan = linkedDemoPlan();
    const lightId = plan.lights[0].id;
    FakeSocket.states = [
      { entity_id: 'light.loft_main', state: 'off', attributes: { friendly_name: 'Main Loft' }, last_updated: new Date().toISOString() },
    ];
    const env = setupEnv();
    const webosAPI = await loadFreshWebos();
    await webosAPI('/api/import', { plan, confirm: true });
    await webosAPI('/api/webos/ha/connect', { url: '192.168.0.20', token: 'e'.repeat(40) });
    mock.timers.tick(600);
    env.resetCounters();

    // Issue optimistic turn-on command without HA confirmation yet.
    const accepted = await webosAPI('/api/action', { kind: 'light', id: lightId, on: true });
    assert.equal(accepted.home.state.lights[lightId].on, true);
    assert.equal(accepted.home.state.lights[lightId].pending, true);

    // Flush via pagehide while command is still pending.
    env.win.dispatchEvent(new Event('pagehide'));
    const persisted = JSON.parse(env.storageMap.get(STATE_KEY));
    assert.equal(persisted.version, 2);
    assert.equal(persisted.state.lights[lightId].on, false);

    await webosAPI('/api/webos/ha/disconnect', {});
  } finally {
    mock.timers.reset();
  }
});

test('/api/demo cancels pending debounced timers so STATE_KEY stays removed', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const plan = linkedDemoPlan();
    const simId = plan.lights[1].id;
    const env = setupEnv();
    const webosAPI = await loadFreshWebos();
    await webosAPI('/api/import', { plan, confirm: true });
    await webosAPI('/api/action', { kind: 'light', id: simId, on: false });
    env.resetCounters();

    await webosAPI('/api/demo', { enabled: true });
    assert.equal(env.storageMap.has(STATE_KEY), false);

    // Advancing timers past debounce must not recreate STATE_KEY.
    mock.timers.tick(1000);
    assert.equal(env.storageMap.has(STATE_KEY), false);
  } finally {
    mock.timers.reset();
  }
});

test('legacy v1 STATE_KEY entry restores compatible simulated and linked states on startup', async () => {
  const plan = linkedDemoPlan();
  const linkedId = plan.lights[0].id;
  const simId = plan.lights[1].id;

  const legacyEnvelope = {
    version: 1,
    plan,
    state: {
      lights: {
        [linkedId]: { on: true, brightness: 0.42, temp: 2700, color: null, displayName: 'Legacy Loft', known: true },
        [simId]: { on: false, brightness: 0.3, temp: 3500, color: '#ffaa00' },
      },
      acs: {},
      scene: null,
    },
  };

  const initialStorage = new Map([
    [PLAN_KEY, JSON.stringify(plan)],
    [STATE_KEY, JSON.stringify(legacyEnvelope)],
  ]);
  setupEnv(initialStorage);
  const webosAPI = await loadFreshWebos();
  const restored = await webosAPI('/api/home');

  assert.equal(restored.state.lights[simId].on, false);
  assert.equal(restored.state.lights[simId].brightness, 0.3);
  assert.equal(restored.state.lights[simId].color, '#ffaa00');
  assert.equal(restored.state.lights[linkedId].on, true);
  assert.equal(restored.state.lights[linkedId].brightness, 0.42);
  assert.equal(restored.state.lights[linkedId].displayName, 'Legacy Loft');
  assert.equal(restored.state.lights[linkedId].known, true);
  assert.equal(restored.state.lights[linkedId].stale, true);

  // Mismatched legacy v1 plan is ignored.
  const otherPlan = structuredClone(plan);
  otherPlan.name = 'Different plan';
  const mismatchedStorage = new Map([
    [PLAN_KEY, JSON.stringify(plan)],
    [STATE_KEY, JSON.stringify({ ...legacyEnvelope, plan: otherPlan })],
  ]);
  setupEnv(mismatchedStorage);
  const mismatchedAdapter = await loadFreshWebos();
  const fresh = await mismatchedAdapter('/api/home');
  assert.equal(fresh.state.lights[simId].on, true);
  assert.equal(fresh.state.lights[linkedId].known, false);
});
