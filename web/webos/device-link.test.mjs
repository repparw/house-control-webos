import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateDeviceLink,
  makeHome,
  setHome,
  refreshDeviceState,
} from '../src/webos-state.js';
import { liveAction } from '../src/webos-commands.js';

class TestWebOSError extends Error {
  constructor(message, code = 'WEBOS_ERROR') {
    super(message);
    this.code = code;
  }
}

function makeRuntime(overrides = {}) {
  return {
    home: null,
    config: null,
    entityLinks: new Map(),
    foreground: true,
    ha: { connected: false, call: async () => {}, snapshot: async () => {} },
    haStates: new Map(),
    pendingCommands: new Map(),
    supersededCommands: new Map(),
    operations: new Map(),
    operationCounter: 0,
    stateCache: { schedule() {} },
    WebOSError: TestWebOSError,
    ...overrides,
  };
}

function samplePlan() {
  return {
    version: 1,
    name: 'Validation test home',
    rooms: [{ id: 'room', name: 'Room', rect: [0, 0, 5, 5], floor: 'oak' }],
    lights: [
      { id: 'sim', name: 'Simulated lamp', room: 'room', type: 'ceiling', pos: [1, 1] },
      { id: 'unsupported', name: 'Hue lamp', room: 'room', type: 'pendant', pos: [2, 1], link: { service: 'hue', id: 'hue-1' } },
      { id: 'invalid', name: 'Broken light', room: 'room', type: 'table', pos: [3, 1], link: { service: 'homeassistant', id: 'climate.not_a_light' } },
      { id: 'valid', name: 'Kitchen light', room: 'room', type: 'ceiling', pos: [4, 1], link: { service: 'homeassistant', id: 'light.kitchen' } },
      { id: 'switchLight', name: 'Porch switch', room: 'room', type: 'bulkhead', pos: [1, 2], link: { service: 'homeassistant', id: 'switch.porch' } },
    ],
    acs: [
      { id: 'simAc', name: 'Simulated AC', room: 'room', wall: 'north', pos: [1, 0] },
      { id: 'unsupportedAc', name: 'IR AC', room: 'room', wall: 'north', pos: [2, 0], link: { service: 'sensibo', id: 'pod-1' } },
      { id: 'invalidAc', name: 'Broken AC', room: 'room', wall: 'north', pos: [3, 0], link: { service: 'homeassistant', id: 'light.not_an_ac' } },
      { id: 'validAc', name: 'Living AC', room: 'room', wall: 'north', pos: [4, 0], link: { service: 'homeassistant', id: 'climate.living' } },
    ],
    scenes: [],
  };
}

test('validateDeviceLink returns null for unlinked and valid Home Assistant links', () => {
  const runtime = makeRuntime();
  const plan = samplePlan();

  assert.equal(validateDeviceLink(runtime, 'lights', plan.lights[0]), null);
  assert.equal(validateDeviceLink(runtime, 'lights', plan.lights[3]), null);
  assert.equal(validateDeviceLink(runtime, 'lights', plan.lights[4]), null);
  assert.equal(validateDeviceLink(runtime, 'acs', plan.acs[0]), null);
  assert.equal(validateDeviceLink(runtime, 'acs', plan.acs[3]), null);
});

test('validateDeviceLink returns structured descriptors for unsupported providers and invalid entities', () => {
  const runtime = makeRuntime();
  const plan = samplePlan();

  assert.deepEqual(validateDeviceLink(runtime, 'lights', plan.lights[1]), {
    status: 'unsupported',
    error: 'Hue lamp uses an unsupported provider: hue.',
    errorCode: 'UNSUPPORTED_PROVIDER',
  });
  assert.deepEqual(validateDeviceLink(runtime, 'lights', plan.lights[2]), {
    status: 'invalid',
    error: 'Broken light has an invalid Home Assistant entity: climate.not_a_light.',
    errorCode: 'INVALID_ENTITY',
  });
  assert.deepEqual(validateDeviceLink(runtime, 'acs', plan.acs[1]), {
    status: 'unsupported',
    error: 'IR AC uses an unsupported provider: sensibo.',
    errorCode: 'UNSUPPORTED_PROVIDER',
  });
  assert.deepEqual(validateDeviceLink(runtime, 'acs', plan.acs[2]), {
    status: 'invalid',
    error: 'Broken AC has an invalid Home Assistant entity: light.not_an_ac.',
    errorCode: 'INVALID_ENTITY',
  });

  // Uses displayName from runtime state when available.
  runtime.home = { state: { lights: { invalid: { displayName: 'Ceiling Lamp' } } } };
  assert.deepEqual(validateDeviceLink(runtime, 'lights', plan.lights[2]), {
    status: 'invalid',
    error: 'Ceiling Lamp has an invalid Home Assistant entity: climate.not_a_light.',
    errorCode: 'INVALID_ENTITY',
  });
});

test('initialDeviceState and refreshDeviceState produce matching status, error, and errorCode', () => {
  const runtime = makeRuntime();
  const { home, config } = makeHome(runtime, samplePlan(), { mode: 'standalone' });
  setHome(runtime, home, config);

  const initialLights = structuredClone(home.state.lights);
  const initialAcs = structuredClone(home.state.acs);

  // Initialization checks
  assert.equal(initialLights.sim.status, 'simulated');
  assert.equal(initialLights.sim.error, null);
  assert.equal(initialLights.sim.errorCode, null);

  assert.equal(initialLights.unsupported.status, 'unsupported');
  assert.equal(initialLights.unsupported.errorCode, 'UNSUPPORTED_PROVIDER');
  assert.equal(initialLights.unsupported.error, 'Hue lamp uses an unsupported provider: hue.');

  assert.equal(initialLights.invalid.status, 'invalid');
  assert.equal(initialLights.invalid.errorCode, 'INVALID_ENTITY');
  assert.equal(initialLights.invalid.error, 'Broken light has an invalid Home Assistant entity: climate.not_a_light.');

  assert.equal(initialLights.valid.status, 'disconnected');
  assert.equal(initialLights.valid.error, null);
  assert.equal(initialLights.valid.errorCode, null);

  assert.equal(initialAcs.simAc.status, 'simulated');
  assert.equal(initialAcs.unsupportedAc.status, 'unsupported');
  assert.equal(initialAcs.unsupportedAc.errorCode, 'UNSUPPORTED_PROVIDER');
  assert.equal(initialAcs.invalidAc.status, 'invalid');
  assert.equal(initialAcs.invalidAc.errorCode, 'INVALID_ENTITY');
  assert.equal(initialAcs.invalidAc.error, 'Broken AC has an invalid Home Assistant entity: light.not_an_ac.');
  assert.equal(initialAcs.validAc.status, 'disconnected');

  // Refreshing every device preserves exact parity for unlinked, unsupported, invalid, and disconnected valid devices
  for (const device of config.lights) refreshDeviceState(runtime, 'lights', device, false);
  for (const device of config.acs) refreshDeviceState(runtime, 'acs', device, false);

  for (const id of ['sim', 'unsupported', 'invalid', 'valid']) {
    assert.equal(home.state.lights[id].status, initialLights[id].status);
    assert.equal(home.state.lights[id].error, initialLights[id].error);
    assert.equal(home.state.lights[id].errorCode, initialLights[id].errorCode);
  }
  for (const id of ['simAc', 'unsupportedAc', 'invalidAc', 'validAc']) {
    assert.equal(home.state.acs[id].status, initialAcs[id].status);
    assert.equal(home.state.acs[id].error, initialAcs[id].error);
    assert.equal(home.state.acs[id].errorCode, initialAcs[id].errorCode);
  }

  // When HA is connected and valid entities are online, valid devices transition to live while invalid/unsupported stay consistent
  runtime.ha.connected = true;
  runtime.haStates.set('light.kitchen', { entity_id: 'light.kitchen', state: 'on', attributes: {}, last_updated: new Date().toISOString() });
  runtime.haStates.set('climate.living', { entity_id: 'climate.living', state: 'cool', attributes: { temperature: 22 }, last_updated: new Date().toISOString() });
  for (const device of config.lights) refreshDeviceState(runtime, 'lights', device, true);
  for (const device of config.acs) refreshDeviceState(runtime, 'acs', device, true);

  assert.equal(home.state.lights.valid.status, 'live');
  assert.equal(home.state.acs.validAc.status, 'live');
  assert.equal(home.state.lights.unsupported.status, 'unsupported');
  assert.equal(home.state.lights.invalid.status, 'invalid');
  assert.equal(home.state.acs.unsupportedAc.status, 'unsupported');
  assert.equal(home.state.acs.invalidAc.status, 'invalid');
});

test('command preflight enforces link validation before offline and unavailable checks', () => {
  const runtime = makeRuntime();
  const { home, config } = makeHome(runtime, samplePlan(), { mode: 'standalone' });
  setHome(runtime, home, config);

  // Unlinked device succeeds even when offline
  const simulated = liveAction(runtime, { kind: 'light', id: 'sim', on: false });
  assert.equal(simulated.ok, true);
  assert.equal(simulated.home.state.lights.sim.on, false);

  // Unsupported and invalid links fail with validator error codes/messages even while HA is offline
  assert.throws(
    () => liveAction(runtime, { kind: 'light', id: 'unsupported', on: true }),
    error => error.code === 'UNSUPPORTED_PROVIDER' && error.message === 'Hue lamp uses an unsupported provider: hue.',
  );
  assert.throws(
    () => liveAction(runtime, { kind: 'light', id: 'invalid', on: true }),
    error => error.code === 'INVALID_ENTITY' && error.message === 'Broken light has an invalid Home Assistant entity: climate.not_a_light.',
  );
  assert.throws(
    () => liveAction(runtime, { kind: 'acPower', id: 'unsupportedAc', on: true }),
    error => error.code === 'UNSUPPORTED_PROVIDER' && error.message === 'IR AC uses an unsupported provider: sensibo.',
  );
  assert.throws(
    () => liveAction(runtime, { kind: 'acPower', id: 'invalidAc', on: true }),
    error => error.code === 'INVALID_ENTITY' && error.message === 'Broken AC has an invalid Home Assistant entity: light.not_an_ac.',
  );

  // Valid link fails with OFFLINE when disconnected
  assert.throws(
    () => liveAction(runtime, { kind: 'light', id: 'valid', on: true }),
    error => error.code === 'OFFLINE' && error.message === 'Connect Home Assistant before controlling real devices.',
  );

  // Valid link fails with ENTITY_UNAVAILABLE when connected but entity is missing/unavailable
  runtime.ha.connected = true;
  assert.throws(
    () => liveAction(runtime, { kind: 'light', id: 'valid', on: true }),
    error => error.code === 'ENTITY_UNAVAILABLE' && error.message === 'Kitchen light is unavailable in Home Assistant.',
  );

  // Valid link passes preflight when connected and online
  runtime.haStates.set('light.kitchen', { entity_id: 'light.kitchen', state: 'on', attributes: {}, last_updated: new Date().toISOString() });
  const accepted = liveAction(runtime, { kind: 'light', id: 'valid', on: true });
  assert.equal(accepted.ok, true);
});
