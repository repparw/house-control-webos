import { normalize, linkOf } from '@house-control/visuals/config';
import { haReading, haLightCapabilities, isHAControlEntity } from './webos-ha.js';

export const PLAN_KEY = 'house-control:webos:demo:v1';
export const STATE_KEY = 'house-control:webos:state:v1';
const LIGHT_STATE_KEYS = ['on', 'brightness', 'temp', 'color', 'capabilities'];
const AC_STATE_KEYS = ['on', 'target', 'mode', 'fan', 'roomTemp'];

export function storage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

export function fingerprint(value) {
  const text = JSON.stringify(value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function copyStateFields(target, source, keys) {
  if (!source) return;
  for (const key of keys) {
    if (Object.hasOwn(source, key) && source[key] !== undefined) target[key] = structuredClone(source[key]);
  }
}

export function validHAEntity(section, entityId) {
  if (!isHAControlEntity(entityId)) return false;
  const domain = entityId.split('.')[0];
  return section === 'lights' ? ['light', 'switch'].includes(domain) : domain === 'climate';
}

export function deviceLabel(runtime, section, device) {
  return String(runtime.home?.state?.[section]?.[device.id]?.displayName || '').trim() || device.name;
}

function deviceError(runtime, section, device, link) {
  if (!link) return null;
  const name = deviceLabel(runtime, section, device);
  if (link.service !== 'homeassistant')
    return `${name} uses an unsupported provider: ${link.service}.`;
  if (!validHAEntity(section, link.id)) return `${name} has an invalid Home Assistant entity: ${link.id}.`;
  return null;
}

function initialDeviceState(runtime, section, device) {
  const link = linkOf(device);
  const simulated = !link;
  const state = section === 'lights'
    ? { on: true, brightness: .75, temp: 3000, color: null }
    : { on: false, target: 23, mode: 'cool', fan: 'auto' };
  return {
    ...state,
    ...(section === 'lights' ? { capabilities: { brightness: simulated, temp: simulated, color: simulated, minTemp: 2200, maxTemp: 6500 } } : {}),
    online: simulated,
    known: simulated,
    provider: link?.service || null,
    simulated,
    stale: false,
    pending: false,
    error: deviceError(runtime, section, device, link),
    errorCode: link && link.service !== 'homeassistant' ? 'UNSUPPORTED_PROVIDER' : link && !validHAEntity(section, link.id) ? 'INVALID_ENTITY' : null,
    controlEnabled: simulated,
    status: simulated ? 'simulated' : link.service === 'homeassistant' ? 'disconnected' : 'unsupported',
  };
}

function carryOverDeviceState(targetState, config, oldConfig, oldStates) {
  for (const [section, oldDevices] of [['lights', oldConfig.lights], ['acs', oldConfig.acs]]) {
    const oldById = new Map(oldDevices.map(d => [d.id, d]));
    const keys = section === 'lights' ? LIGHT_STATE_KEYS : AC_STATE_KEYS;
    for (const device of config[section]) {
      // Device ids are unique across a plan, so a matching id in the same section is the
      // compatibility check. A light may change its fixture type without becoming an AC.
      const oldDevice = oldById.get(device.id);
      if (!oldDevice) continue;
      const oldState = oldStates?.[section]?.[device.id];
      const oldLink = linkOf(oldDevice);
      const newLink = linkOf(device);
      // Local-only state survives only when the device stayed simulated and compatible.
      if (!newLink && !oldLink) {
        copyStateFields(targetState[section][device.id], oldState, keys);
      // A linked display value may be retained as last-known presentation, never as authority.
      } else if (oldState && newLink?.service === 'homeassistant' && oldLink?.service === 'homeassistant' && oldLink.id === newLink.id) {
        copyStateFields(targetState[section][device.id], oldState, keys);
        const state = targetState[section][device.id];
        state.displayName = oldState.displayName;
        state.known = state.stale = oldState.known === true;
      }
    }
  }
}

export function setHome(runtime, home, config = null) {
  runtime.home = home;
  runtime.config = config;
  const entityLinks = new Map();
  if (config) {
    const add = (id, entry) => (entityLinks.get(id) ?? entityLinks.set(id, []).get(id)).push(entry);
    for (const [section, devices] of /** @type {const} */ ([['lights', config.lights], ['acs', config.acs]])) {
      for (const device of devices) {
        const link = linkOf(device);
        if (link?.service === 'homeassistant' && link.id) add(link.id, { section, device, control: true });
        if (section === 'acs' && device.sensor?.service === 'homeassistant' && device.sensor.id)
          add(device.sensor.id, { section: 'acs', device, control: false });
      }
    }
  }
  runtime.entityLinks = entityLinks;
}

export function makeHome(runtime, plan, options = {}) {
  const config = normalize(plan);
  const mode = options.mode || 'standalone';
  const next = {
    mode, revision: crypto.randomUUID(), appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : null, plan: structuredClone(plan),
    controlReady: mode === 'demo',
    state: {
      lights: Object.fromEntries(config.lights.map(d => [d.id, initialDeviceState(runtime, 'lights', d)])),
      acs: Object.fromEntries(config.acs.map(d => [d.id, initialDeviceState(runtime, 'acs', d)])),
      scene: null,
    },
    connection: {
      state: mode === 'demo' ? 'demo' : 'disconnected',
      foreground: runtime.foreground,
      connected: false,
      reconnecting: false,
      stale: false,
      label: mode === 'demo' ? 'Demo · no real devices' : 'Home Assistant is not connected',
      error: null,
    },
    operation: null,
  };
  if (options.previous) {
    const oldConfig = options.previousConfig || normalize(options.previous.plan);
    carryOverDeviceState(next.state, config, oldConfig, options.previous.state);
  }
  return { home: next, config };
}

function readCachedState() {
  try {
    const raw = storage()?.getItem(STATE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

export function restoreCachedState(runtime) {
  const cached = readCachedState();
  if (!cached || fingerprint(cached.plan) !== fingerprint(runtime.home.plan)) return;
  let oldConfig;
  try { oldConfig = normalize(cached.plan); } catch { return; }
  carryOverDeviceState(runtime.home.state, runtime.config, oldConfig, cached.state);
}

export function saveCachedState(runtime) {
  if (!runtime.home || runtime.saveScheduled) return;
  runtime.saveScheduled = true;
  queueMicrotask(() => {
    runtime.saveScheduled = false;
    if (!runtime.home) return;
    globalThis.window?.dispatchEvent(new Event('weboshomechange'));
    try {
      const state = structuredClone(runtime.home.state);
      for (const pending of runtime.pendingCommands.values()) {
        Object.assign(state[pending.section][pending.id], pending.authority);
      }
      storage()?.setItem(STATE_KEY, JSON.stringify({ version: 1, plan: runtime.home.plan, state }));
    } catch { /* Presentation caching is best effort. */ }
  });
}

export async function loadHome(runtime) {
  if (runtime.home) return;
  let saved = null;
  try { saved = JSON.parse(storage()?.getItem(PLAN_KEY) || 'null'); } catch { saved = null; }
  if (saved) {
    const { home, config } = makeHome(runtime, saved, { mode: 'standalone' });
    setHome(runtime, home, config);
    restoreCachedState(runtime);
    refreshLinkedStates(runtime, false);
    return;
  }
  const response = await fetch('./plans/demo-loft.json');
  if (!response.ok) throw new Error('The bundled demo plan could not be loaded.');
  const { home, config } = makeHome(runtime, await response.json(), { mode: 'demo' });
  setHome(runtime, home, config);
}

export function currentReading(runtime, section, device) {
  const link = linkOf(device);
  if (!link) return null;
  return haReading(runtime.haStates.get(link.id));
}

export function updateConnectionStale(runtime) {
  const { home } = runtime;
  if (home?.connection)
    home.connection.stale = Object.values(home.state.lights).some(s => s.stale) || Object.values(home.state.acs).some(s => s.stale);
}

export function refreshDeviceState(runtime, section, device, applyAuthority) {
  const { home, ha, haStates, pendingCommands } = runtime;
  const link = linkOf(device);
  const state = home.state[section][device.id];
  const syncSensor = () => {
    if (!applyAuthority || section !== 'acs' || device.sensor?.service !== 'homeassistant') return;
    const value = haReading(haStates.get(device.sensor.id))?.temperature;
    if (Number.isFinite(value)) state.roomTemp = value;
  };
  if (!link) {
    Object.assign(state, { online: true, known: true, simulated: true, stale: false, pending: false, controlEnabled: true, status: 'simulated' });
    syncSensor();
    return;
  }
  const entity = haStates.get(link.id);
  if (applyAuthority && entity) {
    const name = entity.attributes?.friendly_name;
    state.displayName = typeof name === 'string' ? name.trim() || null : null;
    if (section === 'lights') state.capabilities = haLightCapabilities(entity);
  }
  if (link.service !== 'homeassistant' || !validHAEntity(section, link.id)) {
    const unsupported = link.service !== 'homeassistant';
    Object.assign(state, {
      online: false, known: false, simulated: false, stale: false, pending: false, controlEnabled: false,
      status: unsupported ? 'unsupported' : 'invalid',
      error: deviceError(runtime, section, device, link),
      errorCode: unsupported ? 'UNSUPPORTED_PROVIDER' : 'INVALID_ENTITY',
    });
    return;
  }
  const reading = haReading(entity);
  const part = reading?.[section === 'lights' ? 'light' : 'ac'];
  if (applyAuthority && reading?.online && part) Object.assign(state, part, { known: true });
  syncSensor();
  if (ha?.connected) {
    Object.assign(state, { online: reading?.online === true, stale: false, status: reading?.online ? 'live' : 'unavailable', controlEnabled: reading?.online === true });
  } else {
    const stale = state.known === true;
    Object.assign(state, { online: false, stale, status: stale ? 'stale' : 'disconnected', controlEnabled: false });
  }
  const pending = pendingCommands.get(`${section}:${device.id}`);
  if (pending) Object.assign(state, pending.patch, { pending: true });
  else state.pending = false;
}

export function refreshLinkedStates(runtime, applyAuthority = runtime.ha?.connected === true) {
  if (!runtime.home || !runtime.config) return;
  const { config } = runtime;
  for (const [section, devices] of /** @type {const} */ ([['lights', config.lights], ['acs', config.acs]])) {
    for (const device of devices) refreshDeviceState(runtime, section, device, applyAuthority);
  }
  updateConnectionStale(runtime);
}

export function planPreview(runtime, raw) {
  const config = normalize(raw);
  const oldConfig = runtime.config;
  const changes = {};
  for (const section of ['lights', 'acs']) {
    const old = new Map((oldConfig?.[section] || []).map(d => [d.id, d]));
    const next = new Map(config[section].map(d => [d.id, d]));
    changes[section] = {
      added: config[section].filter(d => !old.has(d.id)).map(d => d.id),
      removed: (oldConfig?.[section] || []).filter(d => !next.has(d.id)).map(d => d.id),
      changed: config[section].filter(d => old.has(d.id) && fingerprint(old.get(d.id)) !== fingerprint(d)).map(d => d.id),
    };
  }
  return {
    valid: true,
    requiresConfirmation: true,
    plan: { name: config.name, lights: config.lights.length, acs: config.acs.length, scenes: config.scenes.length },
    changes,
  };
}
