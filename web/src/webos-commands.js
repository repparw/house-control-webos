import { linkOf } from '@house-control/visuals/config';
import { haReading, haCalls, haStateTime } from './webos-ha.js';
import { deviceLabel, validHAEntity, currentReading, refreshLinkedStates, saveCachedState } from './webos-state.js';

const COMMAND_TIMEOUT = 15000;

function createOperation(runtime, kind, total) {
  const operation = {
    id: `operation-${++runtime.operationCounter}`,
    kind,
    status: 'pending',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    total,
    succeeded: 0,
    failed: 0,
    failures: [],
    message: 'Applying changes…',
  };
  runtime.operations.set(operation.id, operation);
  if (runtime.operations.size > 20) runtime.operations.delete(runtime.operations.keys().next().value);
  if (runtime.home) runtime.home.operation = operation;
  return operation;
}

function finishOperation(runtime, operation, failures = []) {
  operation.failed = failures.filter(failure => failure.id).length;
  operation.succeeded = Math.max(0, operation.total - operation.failed);
  operation.failures = failures;
  operation.finishedAt = new Date().toISOString();
  if (!failures.length) {
    operation.status = 'complete';
    operation.message = 'All requested changes were confirmed.';
  } else if (operation.succeeded) {
    operation.status = 'partial';
    operation.message = `${operation.succeeded} of ${operation.total} changes succeeded.`;
  } else {
    operation.status = 'failed';
    operation.message = failures.length === 1 ? failures[0].message : 'No requested changes succeeded.';
  }
  if (runtime.home) runtime.home.operation = operation;
  saveCachedState(runtime);
}

function operationFailure(runtime, item, error) {
  return {
    id: item.device.id,
    name: deviceLabel(runtime, item.section, item.device),
    code: error?.code || 'COMMAND_FAILED',
    message: error?.message || 'The device change failed.',
  };
}

function numericEqual(a, b, tolerance = .01) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;
}

export function fieldMatches(key, actual, expected) {
  if (key === 'color') {
    return expected === null || String(actual || '').toLowerCase() === String(expected).toLowerCase();
  }
  if (key === 'brightness') return numericEqual(actual, expected, .01);
  if (key === 'temp') return numericEqual(actual, expected, 1);
  if (key === 'target') return numericEqual(actual, expected, .1);
  return actual === expected;
}

export function valuesMatch(section, reading, patch) {
  if (!reading?.online) return false;
  const actual = reading[section === 'lights' ? 'light' : 'ac'] || {};
  return Object.entries(patch).every(([key, expected]) => fieldMatches(key, actual[key], expected));
}

export function linkedDiff(runtime, section, device, patch) {
  const reading = currentReading(runtime, section, device);
  if (!reading?.online) throw new runtime.WebOSError(`${deviceLabel(runtime, section, device)} is unavailable in Home Assistant.`, 'ENTITY_UNAVAILABLE');
  /** @type {Record<string, any>} */
  const actual = reading[section === 'lights' ? 'light' : 'ac'] || {};
  /** @type {Record<string, any>} */
  const diff = {};
  if (patch.on === false) {
    if (actual.on !== false) diff.on = false;
    return diff;
  }
  for (const [key, expected] of Object.entries(patch)) {
    if (!fieldMatches(key, actual[key], expected)) diff[key] = expected;
  }
  return diff;
}

function maybeCompletePending(runtime, pending) {
  if (pending.serviceSettled && pending.confirmed) confirmPending(runtime, pending);
}

function confirmPending(runtime, pending) {
  if (runtime.pendingCommands.get(pending.key) !== pending) return;
  runtime.pendingCommands.delete(pending.key);
  runtime.supersededCommands.delete(pending.key);
  clearTimeout(pending.timer);
  refreshLinkedStates(runtime, true);
  const state = runtime.home.state[pending.section][pending.id];
  state.pending = false;
  state.error = null;
  state.errorCode = null;
  pending.resolve();
  saveCachedState(runtime);
}

function failPending(runtime, pending, message, code = 'COMMAND_FAILED') {
  if (runtime.pendingCommands.get(pending.key) !== pending) return;
  runtime.pendingCommands.delete(pending.key);
  if (code !== 'COMMAND_SUPERSEDED') runtime.supersededCommands.delete(pending.key);
  clearTimeout(pending.timer);
  refreshLinkedStates(runtime, true);
  const state = runtime.home.state[pending.section][pending.id];
  state.pending = false;
  state.error = message;
  state.errorCode = code;
  pending.reject(new runtime.WebOSError(message, code));
  saveCachedState(runtime);
}

export function reconcilePending(runtime, key, state) {
  const pending = runtime.pendingCommands.get(key);
  if (!pending) return;
  const eventTime = haStateTime(state);
  const reading = haReading(state);
  if (valuesMatch(pending.section, reading, pending.patch)) {
    pending.confirmed = true;
    maybeCompletePending(runtime, pending);
    return;
  }
  // A superseded service call can still produce an event after the newer command. If the
  // event describes that older request, keep the newer optimistic state until its own
  // authoritative event arrives.
  const oldCommands = runtime.supersededCommands.get(key) || [];
  if (oldCommands.some(old => valuesMatch(pending.section, reading, old.patch))) return;
  // Timestamp precision in Home Assistant is one second. An event from an earlier second
  // cannot be confirmation of the current command.
  if (eventTime !== null && eventTime < Math.floor(pending.startedAt / 1000) * 1000) return;
  failPending(runtime, pending, `${pending.name} was changed by Home Assistant instead of applying the requested state.`, 'STATE_CORRECTED');
}

export function failAllPending(runtime, message) {
  for (const pending of [...runtime.pendingCommands.values()]) failPending(runtime, pending, message, 'COMMAND_INTERRUPTED');
}

async function performChange(runtime, item) {
  const { section, device, patch } = item;
  const name = deviceLabel(runtime, section, device);
  const state = runtime.home.state[section][device.id];
  const link = linkOf(device);
  if (!link) {
    Object.assign(state, patch);
    state.pending = false;
    state.error = null;
    state.errorCode = null;
    state.known = true;
    runtime.home.state.scene = null;
    saveCachedState(runtime);
    return;
  }
  preflight(runtime, item);
  if (Object.hasOwn(patch, 'fan'))
    throw new runtime.WebOSError(`${name} fan speed is not supported by the Home Assistant adapter.`, 'UNSUPPORTED_CAPABILITY');
  const reading = currentReading(runtime, section, device);
  const key = `${section}:${device.id}`;
  const previous = runtime.pendingCommands.get(key);
  if (previous) {
    const old = runtime.supersededCommands.get(key) || [];
    old.push({ patch: previous.patch, startedAt: previous.startedAt });
    runtime.supersededCommands.set(key, old.slice(-5));
    failPending(runtime, previous, `${name} received a newer command.`, 'COMMAND_SUPERSEDED');
  }
  let diff = linkedDiff(runtime, section, device, patch);
  // If an older command is still in flight, issue the newer request even when the last
  // authoritative value already matches it. The older service call may otherwise land later.
  if (!Object.keys(diff).length && previous) diff = { ...patch };
  if (!Object.keys(diff).length) {
    state.pending = false;
    state.error = null;
    state.errorCode = null;
    runtime.home.state.scene = null;
    return;
  }
  const desired = { ...(reading[section === 'lights' ? 'light' : 'ac'] || {}), ...diff };
  const calls = haCalls(link.id, diff, desired, runtime.haStates.get(link.id)?.attributes);
  if (!calls.length)
    throw new runtime.WebOSError(`${name} does not support the requested change.`, 'UNSUPPORTED_CAPABILITY');

  let resolve, reject;
  const completion = new Promise((res, rej) => { resolve = res; reject = rej; });
  const pending = {
    key, section, id: device.id, entityId: link.id, name, patch: diff,
    authority: reading[section === 'lights' ? 'light' : 'ac'],
    startedAt: Date.now(), serviceSettled: false, confirmed: false,
    resolve, reject, timer: null,
  };
  const client = runtime.ha;
  pending.timer = setTimeout(() => {
    failPending(runtime, pending, `Home Assistant did not confirm the change to ${name}.`, 'COMMAND_TIMEOUT');
    if (item.refreshOnFailure !== false && !runtime.pendingCommands.has(key) && client?.connected) void client.snapshot().catch(() => {});
  }, COMMAND_TIMEOUT);
  pending.timer.unref?.();
  runtime.pendingCommands.set(key, pending);
  Object.assign(state, diff);
  state.pending = true;
  state.error = null;
  state.errorCode = null;
  state.controlEnabled = true;
  runtime.home.state.scene = null;
  saveCachedState(runtime);

  void (async () => {
    try {
      for (const [domain, service, data] of calls) await client.call(domain, service, link.id, data);
      if (runtime.pendingCommands.get(key) !== pending) return;
      pending.serviceSettled = true;
      maybeCompletePending(runtime, pending);
    } catch (error) {
      failPending(runtime, pending, `Home Assistant rejected the change to ${name}${error?.message ? `: ${error.message}` : '.'}`, 'COMMAND_FAILED');
      if (item.refreshOnFailure !== false && !runtime.pendingCommands.has(key) && client?.connected) void client.snapshot().catch(() => {});
    }
  })();
  return completion;
}

function sanitizePatch(runtime, section, device, patch, clamp = false) {
  const result = {};
  for (const [key, raw] of Object.entries(patch || {})) {
    if (section === 'lights') {
      if (key === 'on') {
        if (typeof raw !== 'boolean') throw new runtime.WebOSError('Expected an on/off value.', 'INVALID_ACTION');
        result.on = raw;
      } else if (key === 'brightness') {
        if (!Number.isFinite(raw)) throw new runtime.WebOSError('Invalid brightness.', 'INVALID_ACTION');
        result.brightness = clamp ? Math.max(.05, Math.min(1, raw)) : raw;
        if (!clamp && (raw < .05 || raw > 1)) throw new runtime.WebOSError('Invalid brightness.', 'INVALID_ACTION');
      } else if (key === 'temp') {
        if (!Number.isFinite(raw)) throw new runtime.WebOSError('Invalid colour temperature.', 'INVALID_ACTION');
        const caps = runtime.home?.state?.lights?.[device.id]?.capabilities;
        const minTemp = Number.isFinite(caps?.minTemp) ? caps.minTemp : 2200;
        const maxTemp = Number.isFinite(caps?.maxTemp) ? caps.maxTemp : 6500;
        result.temp = clamp ? Math.max(minTemp, Math.min(maxTemp, raw)) : raw;
        if (!clamp && (raw < minTemp || raw > maxTemp)) throw new runtime.WebOSError('Invalid colour temperature.', 'INVALID_ACTION');
      } else if (key === 'color') {
        if (raw !== null && (typeof raw !== 'string' || !/^#[0-9a-f]{6}$/i.test(raw)))
          throw new runtime.WebOSError('Invalid colour.', 'INVALID_ACTION');
        result.color = raw;
      } else throw new runtime.WebOSError(`Unsupported light setting: ${key}.`, 'UNSUPPORTED_CAPABILITY');
    } else if (key === 'on') {
      if (typeof raw !== 'boolean') throw new runtime.WebOSError('Expected an on/off value.', 'INVALID_ACTION');
      result.on = raw;
    } else if (key === 'target') {
      if (!Number.isFinite(raw)) throw new runtime.WebOSError('Invalid target temperature.', 'INVALID_ACTION');
      result.target = clamp ? Math.round(Math.max(device.min, Math.min(device.max, raw))) : raw;
      if (!clamp && (raw < device.min || raw > device.max)) throw new runtime.WebOSError('Invalid target temperature.', 'INVALID_ACTION');
    } else if (key === 'mode') {
      if (!['cool', 'heat', 'dry', 'fan', 'auto'].includes(raw)) throw new runtime.WebOSError('Invalid climate mode.', 'INVALID_ACTION');
      result.mode = raw;
    } else if (key === 'fan') {
      if (!['auto', 'low', 'medium', 'high', 'turbo'].includes(raw)) throw new runtime.WebOSError('Invalid fan speed.', 'INVALID_ACTION');
      result.fan = raw;
    } else throw new runtime.WebOSError(`Unsupported climate setting: ${key}.`, 'UNSUPPORTED_CAPABILITY');
  }
  return result;
}

function scenePatch(scene, section, id) {
  return { ...(scene[section]['*'] || {}), ...(scene[section][id] || {}) };
}

function displayedOn(runtime, section, device) {
  const link = linkOf(device);
  if (link?.service === 'homeassistant' && runtime.ha?.connected) {
    const reading = currentReading(runtime, section, device);
    if (reading?.online) return !!reading[section === 'lights' ? 'light' : 'ac']?.on;
  }
  return !!runtime.home.state[section][device.id]?.on;
}

function sceneItems(runtime, scene, config) {
  const items = [];
  const targets = [];
  if (scene.toggle) {
    for (const [section, devices] of [['lights', config.lights], ['acs', config.acs]]) {
      for (const device of devices) {
        const patch = scenePatch(scene, section, device.id);
        if (patch.on === true) targets.push({ section, device, patch: { on: false } });
      }
    }
    if (targets.some(item => displayedOn(runtime, item.section, item.device))) return targets;
  }
  for (const [section, devices] of [['lights', config.lights], ['acs', config.acs]]) {
    for (const device of devices) {
      const patch = scenePatch(scene, section, device.id);
      if (!Object.keys(patch).length) continue;
      items.push({ section, device, patch: sanitizePatch(runtime, section, device, patch, true) });
    }
  }
  return items;
}

function preflight(runtime, item) {
  const link = linkOf(item.device);
  if (!link) return;
  const name = deviceLabel(runtime, item.section, item.device);
  if (link.service !== 'homeassistant')
    throw new runtime.WebOSError(`${name} uses an unsupported provider: ${link.service}.`, 'UNSUPPORTED_PROVIDER');
  if (!validHAEntity(item.section, link.id))
    throw new runtime.WebOSError(`${name} has an invalid Home Assistant entity: ${link.id}.`, 'INVALID_ENTITY');
  if (!runtime.foreground || !runtime.ha?.connected)
    throw new runtime.WebOSError('Connect Home Assistant before controlling real devices.', 'OFFLINE');
  if (!currentReading(runtime, item.section, item.device)?.online)
    throw new runtime.WebOSError(`${name} is unavailable in Home Assistant.`, 'ENTITY_UNAVAILABLE');
}

function runBatch(runtime, operation, items, options = {}) {
  if (!items.length) {
    finishOperation(runtime, operation, []);
    return;
  }
  const originalHome = runtime.home;
  const attempts = items.map(item => performChange(runtime, item).then(
    () => ({ ok: true, item }),
    error => ({ ok: false, item, error }),
  ));
  void Promise.all(attempts).then(async results => {
    if (runtime.home !== originalHome) return;
    const failures = results.filter(result => !result.ok).map(result => operationFailure(runtime, result.item, result.error));
    if (options.scene && runtime.ha?.connected && items.some(item => linkOf(item.device)?.service === 'homeassistant')) {
      try { await runtime.ha.snapshot(); }
      catch (error) {
        failures.push({ id: null, name: 'Home Assistant', code: 'REFRESH_FAILED', message: error?.message || 'Could not refresh Home Assistant states.' });
      }
    }
    if (options.scene && !failures.length) {
      for (const result of results.filter(result => result.ok)) {
        const item = result.item;
        if (linkOf(item.device)?.service !== 'homeassistant') continue;
        try {
          const diff = linkedDiff(runtime, item.section, item.device, item.patch);
          if (Object.keys(diff).length) failures.push(operationFailure(runtime, item, new runtime.WebOSError(`${deviceLabel(runtime, item.section, item.device)} did not reach the requested scene state.`, 'STATE_CORRECTED')));
        } catch (error) {
          failures.push(operationFailure(runtime, item, error));
        }
      }
    }
    if (runtime.home !== originalHome) return;
    if (options.scene && !failures.length && options.sceneId) runtime.home.state.scene = options.sceneId;
    if (options.scene && failures.length) runtime.home.state.scene = null;
    finishOperation(runtime, operation, failures);
  });
}

export function demoAction(runtime, body) {
  body ||= {};
  const s = runtime.home.state, config = runtime.config;
  if (body.kind === 'scene') {
    const scene = config.scenes.find(d => d.id === body.id);
    if (!scene) throw new runtime.WebOSError('Unknown scene.', 'UNKNOWN_SCENE');
    for (const section of ['lights', 'acs'])
      for (const [id, value] of Object.entries(s[section]))
        Object.assign(value, scene[section]['*'] || {}, scene[section][id] || {});
    s.scene = scene.id;
  } else if (body.kind === 'allLights' || body.kind === 'room') {
    if (body.kind === 'room' && !config.rooms.some(r => r.id === body.id)) throw new runtime.WebOSError('Unknown room.', 'UNKNOWN_ROOM');
    for (const d of config.lights.filter(d => body.kind !== 'room' || d.room === body.id)) s.lights[d.id].on = !!body.on;
    s.scene = null;
  } else if (body.kind === 'light' && s.lights[body.id]) {
    s.lights[body.id].on = !!body.on; s.scene = null;
  } else if (body.kind === 'acPower' && s.acs[body.id]) {
    s.acs[body.id].on = !!body.on; s.scene = null;
  } else if (body.kind === 'acTarget' && s.acs[body.id]) {
    const d = config.acs.find(d => d.id === body.id);
    if (!Number.isFinite(body.target) || body.target < d.min || body.target > d.max) throw new runtime.WebOSError('Invalid target temperature.', 'INVALID_ACTION');
    s.acs[body.id].target = body.target; s.scene = null;
  } else throw new runtime.WebOSError('Unknown demo action.', 'INVALID_ACTION');
  saveCachedState(runtime);
  return { home: structuredClone(runtime.home) };
}

export function liveAction(runtime, body) {
  body ||= {};
  const config = runtime.config;
  const light = id => config.lights.find(d => d.id === id);
  const ac = id => config.acs.find(d => d.id === id);
  /** @type {{ section: 'lights' | 'acs', device: any, patch: Record<string, any>, refreshOnFailure?: boolean }[]} */
  let items = [];
  /** @type {{ scene?: boolean, sceneId?: string | null }} */
  let options = {};
  if (body.kind === 'light' && light(body.id)) {
    if (typeof body.on !== 'boolean') throw new runtime.WebOSError('Expected an on/off value.', 'INVALID_ACTION');
    items = [{ section: 'lights', device: light(body.id), patch: { on: body.on } }];
  } else if (body.kind === 'lightSet' && light(body.id)) {
    const raw = Object.fromEntries(['on', 'brightness', 'temp', 'color'].filter(k => Object.hasOwn(body, k)).map(k => [k, body[k]]));
    if (!Object.keys(raw).length) throw new runtime.WebOSError('Nothing to change.', 'INVALID_ACTION');
    items = [{ section: 'lights', device: light(body.id), patch: sanitizePatch(runtime, 'lights', light(body.id), raw) }];
  } else if (body.kind === 'acPower' && ac(body.id)) {
    if (typeof body.on !== 'boolean') throw new runtime.WebOSError('Expected an on/off value.', 'INVALID_ACTION');
    items = [{ section: 'acs', device: ac(body.id), patch: { on: body.on } }];
  } else if (body.kind === 'acTarget' && ac(body.id)) {
    const device = ac(body.id);
    if (!Number.isFinite(body.target) || body.target < device.min || body.target > device.max)
      throw new runtime.WebOSError('Invalid target temperature.', 'INVALID_ACTION');
    items = [{ section: 'acs', device, patch: { target: body.target } }];
  } else if (body.kind === 'scene' || body.kind === 'allLights' || body.kind === 'room') {
    if (body.kind === 'scene') {
      const scene = config.scenes.find(s => s.id === body.id);
      if (!scene) throw new runtime.WebOSError('Unknown scene.', 'UNKNOWN_SCENE');
      items = sceneItems(runtime, scene, config);
      for (const item of items) item.refreshOnFailure = false;
      options = { scene: true, sceneId: scene.toggle ? null : scene.id };
      runtime.home.state.scene = null;
    } else {
      if (body.kind === 'room' && !config.rooms.some(r => r.id === body.id)) throw new runtime.WebOSError('Unknown room.', 'UNKNOWN_ROOM');
      if (typeof body.on !== 'boolean') throw new runtime.WebOSError('Expected an on/off value.', 'INVALID_ACTION');
      items = config.lights
        .filter(device => body.kind !== 'room' || device.room === body.id)
        .map(device => ({ section: 'lights', device, patch: { on: body.on } }));
      runtime.home.state.scene = null;
    }
  } else throw new runtime.WebOSError('Unknown action.', 'INVALID_ACTION');

  if (items.length === 1 && !options.scene) preflight(runtime, items[0]);
  const operation = createOperation(runtime, body.kind, items.length);
  runBatch(runtime, operation, items, options);
  return { ok: true, direct: true, operation: structuredClone(operation), home: structuredClone(runtime.home) };
}
