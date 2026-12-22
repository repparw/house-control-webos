import { normalize, linkOf } from '@house-control/visuals/config';

export const LIGHT_STATE_KEYS = ['on', 'brightness', 'temp', 'color', 'capabilities'];
export const AC_STATE_KEYS = ['on', 'target', 'mode', 'fan', 'roomTemp'];

/** @param {unknown} value */
export function fingerprint(value) {
  const text = JSON.stringify(value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

/**
 * @param {Record<string, any> | null | undefined} a
 * @param {Record<string, any> | null | undefined} b
 */
function sameShallow(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(b, key) || !Object.is(a[key], b[key])) return false;
  }
  return true;
}

/** @param {Record<string, any>} state */
export function snapshotDeviceState(state) {
  return state.capabilities ? { ...state, capabilities: { ...state.capabilities } } : { ...state };
}

/**
 * @param {Record<string, any>} before
 * @param {Record<string, any>} after
 */
export function deviceStateChanged(before, after) {
  const keys = Object.keys(after);
  if (keys.length !== Object.keys(before).length) return true;
  for (const key of keys) {
    if (!Object.hasOwn(before, key)) return true;
    const prev = before[key];
    const next = after[key];
    if (key === 'capabilities') {
      if (!sameShallow(prev, next)) return true;
    } else if (!Object.is(prev, next)) {
      return true;
    }
  }
  return false;
}

/**
 * @param {Record<string, any>} target
 * @param {Record<string, any> | null | undefined} source
 * @param {string[]} keys
 */
export function copyStateFields(target, source, keys) {
  if (!source) return;
  for (const key of keys) {
    if (Object.hasOwn(source, key) && source[key] !== undefined) target[key] = structuredClone(source[key]);
  }
}

/**
 * Restore persisted light and AC device states from a previous state map.
 * When `oldConfig` differs from `config`, state carries over only for devices
 * present in both plans with compatible links.
 * @param {Record<string, any>} targetState
 * @param {Record<string, any>} config
 * @param {Record<string, any> | null | undefined} oldStates
 * @param {Record<string, any> | null} [oldConfig=config]
 */
export function restoreDeviceStates(targetState, config, oldStates, oldConfig = config) {
  const prevConfig = oldConfig ?? config;
  const sameConfig = prevConfig === config;
  for (const [section, keys] of /** @type {const} */ ([['lights', LIGHT_STATE_KEYS], ['acs', AC_STATE_KEYS]])) {
    const oldById = sameConfig ? null : new Map(prevConfig[section].map(d => [d.id, d]));
    for (const device of config[section]) {
      // Device ids are unique across a plan, so a matching id in the same section is the
      // compatibility check. A light may change its fixture type without becoming an AC.
      const oldDevice = sameConfig ? device : oldById.get(device.id);
      if (!oldDevice) continue;
      const oldState = oldStates?.[section]?.[device.id];
      if (!oldState) continue;
      const state = targetState?.[section]?.[device.id];
      if (!state) continue;
      const newLink = linkOf(device);
      const oldLink = sameConfig ? newLink : linkOf(oldDevice);
      // Local-only state survives only when the device stayed simulated and compatible.
      if (!newLink && !oldLink) {
        copyStateFields(state, oldState, keys);
      // A linked display value may be retained as last-known presentation, never as authority.
      } else if (newLink?.service === 'homeassistant' && oldLink?.service === 'homeassistant' && oldLink.id === newLink.id) {
        copyStateFields(state, oldState, keys);
        if (Object.hasOwn(oldState, 'displayName')) state.displayName = oldState.displayName;
        state.known = state.stale = oldState.known === true;
      }
    }
  }
}

/**
 * Restore last-known device states from a v2 (planFingerprint + compact state) or
 * legacy v1 (embedded plan + state) cache entry when it matches `home.plan`.
 * @param {any} home
 * @param {Record<string, any> | null} storage
 * @param {string} stateKey
 * @param {Record<string, any> | null} [config]
 */
export function restoreCachedState(home, storage, stateKey, config) {
  if (!home) return false;
  let cached = null;
  try {
    const raw = storage?.getItem(stateKey);
    cached = raw ? JSON.parse(raw) : null;
  } catch { return false; }
  if (!cached || typeof cached !== 'object' || !cached.state) return false;

  const planFingerprint = fingerprint(home.plan);
  const matchesPlan = cached.version === 2
    ? cached.planFingerprint === planFingerprint
    : Boolean(cached.plan) && fingerprint(cached.plan) === planFingerprint;
  if (!matchesPlan) return false;

  restoreDeviceStates(home.state, config ?? normalize(home.plan), cached.state);
  return true;
}

/**
 * Serialize only persisted device fields and substitute pending authority so
 * optimistic in-flight commands never land in localStorage.
 * @param {any} home
 * @param {Map<string, any>} pendingCommands
 */
export function serializeStateCache(home, pendingCommands) {
  /** @type {{ lights: Record<string, any>, acs: Record<string, any> }} */
  const state = { lights: {}, acs: {} };
  for (const [section, keys] of /** @type {const} */ ([['lights', LIGHT_STATE_KEYS], ['acs', AC_STATE_KEYS]])) {
    for (const [id, raw] of Object.entries(home.state?.[section] || {})) {
      const pending = pendingCommands.get(`${section}:${id}`);
      const effective = pending?.authority ? { ...raw, ...pending.authority } : raw;
      /** @type {Record<string, any>} */
      const compact = {};
      for (const key of keys) {
        if (Object.hasOwn(effective, key) && effective[key] !== undefined) compact[key] = effective[key];
      }
      if (effective.displayName) compact.displayName = effective.displayName;
      if (effective.known === true) compact.known = true;
      state[section][id] = compact;
    }
  }
  return { version: 2, planFingerprint: fingerprint(home.plan), state };
}

/**
 * Coalesces `weboshomechange` notifications per microtask and debounces state cache writes.
 * @param {{ stateKey: string, getStorage: () => any, getHome: () => any, getPendingCommands: () => Map<string, any>, debounceMs?: number }} options
 */
export function createStateCache({ stateKey, getStorage, getHome, getPendingCommands, debounceMs = 500 }) {
  let notifyScheduled = false;
  let notifyGen = 0;
  let dirty = false;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  /** @type {any} */
  let boundWindow = null;

  function flush() {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    if (!dirty) return false;
    dirty = false;
    const home = getHome();
    if (!home) return false;
    try {
      const payload = JSON.stringify(serializeStateCache(home, getPendingCommands()));
      getStorage()?.setItem(stateKey, payload);
      return true;
    } catch { return false; }
  }

  const onPageHide = () => { flush(); };

  function bindPageHide() {
    const win = globalThis.window;
    if (!win || typeof win.addEventListener !== 'function' || win === boundWindow) return;
    boundWindow?.removeEventListener?.('pagehide', onPageHide);
    boundWindow = win;
    win.addEventListener('pagehide', onPageHide);
  }

  return {
    schedule() {
      if (!getHome()) return;
      bindPageHide();
      if (!notifyScheduled) {
        notifyScheduled = true;
        const gen = notifyGen;
        queueMicrotask(() => {
          if (gen !== notifyGen) return;
          notifyScheduled = false;
          if (getHome()) globalThis.window?.dispatchEvent(new Event('weboshomechange'));
        });
      }
      dirty = true;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; flush(); }, debounceMs);
      /** @type {any} */ (timer).unref?.();
    },
    flush,
    cancel() {
      ++notifyGen;
      notifyScheduled = false;
      dirty = false;
      if (timer !== null) { clearTimeout(timer); timer = null; }
    },
  };
}
