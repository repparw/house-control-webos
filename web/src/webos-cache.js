import { normalize, linkOf } from '@house-control/visuals';

export const LIGHT_STATE_KEYS = ['on', 'brightness', 'temp', 'color', 'capabilities'];
export const AC_STATE_KEYS = ['on', 'target', 'mode', 'fan', 'roomTemp'];

const DEFAULT_DEBOUNCE_MS = 500;
const IDLE_TIMEOUT_MS = 1000;

/**
 * Deterministic 32-bit FNV-1a hex fingerprint for JSON-serializable values.
 * @param {unknown} value
 * @returns {string}
 */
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
 * Device ids are unique across a plan, so a matching id in the same section is the
 * compatibility check. A light may change its fixture type without becoming an AC.
 * @param {unknown} oldDevice
 * @returns {boolean}
 */
export function compatibleDevice(oldDevice) {
  return Boolean(oldDevice);
}

/**
 * @param {Record<string, any> | null} storage
 * @param {string} stateKey
 * @returns {any}
 */
function readCachedEntry(storage, stateKey) {
  try {
    const raw = storage?.getItem(stateKey);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * Restore last-known device states from a v2 (planFingerprint + compact state) or
 * legacy v1 (embedded plan + full state) cache entry when it matches `home.plan`.
 * @param {any} home
 * @param {Record<string, any> | null} storage
 * @param {string} stateKey
 * @returns {boolean}
 */
export function restoreCachedState(home, storage, stateKey) {
  if (!home) return false;
  const cached = readCachedEntry(storage, stateKey);
  if (!cached || typeof cached !== 'object' || !cached.state) return false;
  const currentFingerprint = fingerprint(home.plan);
  const currentConfig = normalize(home.plan);

  if (cached.version === 2) {
    if (cached.planFingerprint !== currentFingerprint) return false;
    for (const [section, devices] of /** @type {const} */ ([['lights', currentConfig.lights], ['acs', currentConfig.acs]])) {
      const keys = section === 'lights' ? LIGHT_STATE_KEYS : AC_STATE_KEYS;
      for (const device of devices) {
        const oldState = cached.state?.[section]?.[device.id];
        if (!oldState) continue;
        const link = linkOf(device);
        if (!link) {
          copyStateFields(home.state[section][device.id], oldState, keys);
        } else if (link.service === 'homeassistant') {
          copyStateFields(home.state[section][device.id], oldState, keys);
          const state = home.state[section][device.id];
          if (Object.hasOwn(oldState, 'displayName')) state.displayName = oldState.displayName;
          state.known = state.stale = oldState.known === true;
        }
      }
    }
    return true;
  }

  // Backward-compatible v1 cache entry containing embedded `plan`.
  if (!cached.plan || fingerprint(cached.plan) !== currentFingerprint) return false;
  let oldConfig;
  try { oldConfig = normalize(cached.plan); } catch { return false; }
  for (const [section, devices] of /** @type {const} */ ([['lights', oldConfig.lights], ['acs', oldConfig.acs]])) {
    const keys = section === 'lights' ? LIGHT_STATE_KEYS : AC_STATE_KEYS;
    const oldById = new Map(devices.map(d => [d.id, d]));
    for (const device of currentConfig[section]) {
      const oldDevice = oldById.get(device.id);
      if (!compatibleDevice(oldDevice)) continue;
      const oldState = cached.state?.[section]?.[device.id];
      const oldLink = linkOf(oldDevice);
      const newLink = linkOf(device);
      if (!newLink && !oldLink) {
        copyStateFields(home.state[section][device.id], oldState, keys);
      } else if (oldState && newLink?.service === 'homeassistant' && oldLink?.service === 'homeassistant' && oldLink.id === newLink.id) {
        copyStateFields(home.state[section][device.id], oldState, keys);
        const state = home.state[section][device.id];
        state.displayName = oldState.displayName;
        state.known = state.stale = oldState.known === true;
      }
    }
  }
  return true;
}

/**
 * Pick only persisted device fields and substitute the last confirmed reading for any
 * in-flight command so optimistic state never lands in localStorage.
 * @param {any} home
 * @param {Map<string, any>} pendingCommands
 * @returns {{ version: 2, planFingerprint: string, state: { lights: Record<string, any>, acs: Record<string, any> } }}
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
  return {
    version: 2,
    planFingerprint: fingerprint(home.plan),
    state,
  };
}

/**
 * Creates a per-adapter state cache controller that coalesces UI change events per
 * microtask while debouncing localStorage writes and flushing synchronously on lifecycle
 * boundaries (backgrounding, disconnect, plan import, and browser pagehide).
 * @param {{
 *   stateKey: string,
 *   getStorage: () => any,
 *   getHome: () => any,
 *   getPendingCommands: () => Map<string, any>,
 *   debounceMs?: number,
 * }} options
 */
export function createStateCache(options) {
  const { stateKey, getStorage, getHome, getPendingCommands, debounceMs = DEFAULT_DEBOUNCE_MS } = options;
  let notifyScheduled = false;
  let notifyGeneration = 0;
  let dirty = false;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let debounceTimer = null;
  /** @type {number | null} */
  let idleHandle = null;
  /** @type {any} */
  let boundWindow = null;

  function clearTimers() {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (idleHandle !== null) {
      const cancelIdle = /** @type {any} */ (globalThis).cancelIdleCallback;
      if (typeof cancelIdle === 'function') cancelIdle(idleHandle);
      idleHandle = null;
    }
  }

  function writeNow() {
    clearTimers();
    if (!dirty) return false;
    dirty = false;
    const home = getHome();
    if (!home) return false;
    try {
      const payload = JSON.stringify(serializeStateCache(home, getPendingCommands()));
      getStorage()?.setItem(stateKey, payload);
      return true;
    } catch {
      /* Presentation caching is best effort. */
      return false;
    }
  }

  const onPageHide = () => { writeNow(); };

  function bindLifecycle() {
    const win = globalThis.window;
    if (!win || typeof win.addEventListener !== 'function' || win === boundWindow) return;
    if (boundWindow && typeof boundWindow.removeEventListener === 'function') {
      boundWindow.removeEventListener('pagehide', onPageHide);
    }
    boundWindow = win;
    win.addEventListener('pagehide', onPageHide);
  }

  function scheduleWrite() {
    dirty = true;
    clearTimers();
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      const requestIdle = /** @type {any} */ (globalThis).requestIdleCallback;
      if (typeof requestIdle === 'function') {
        idleHandle = requestIdle(() => {
          idleHandle = null;
          writeNow();
        }, { timeout: IDLE_TIMEOUT_MS });
      } else {
        writeNow();
      }
    }, debounceMs);
    /** @type {any} */ (debounceTimer).unref?.();
  }

  function scheduleNotify() {
    if (notifyScheduled) return;
    notifyScheduled = true;
    const generation = notifyGeneration;
    queueMicrotask(() => {
      notifyScheduled = false;
      if (generation !== notifyGeneration || !getHome()) return;
      globalThis.window?.dispatchEvent(new Event('weboshomechange'));
    });
  }

  bindLifecycle();

  return {
    /**
     * Schedule an immediate microtask UI notification and a debounced cache write.
     * @param {{ notify?: boolean, persist?: boolean }} [opts]
     */
    schedule(opts = {}) {
      if (!getHome()) return;
      bindLifecycle();
      if (opts.notify !== false) scheduleNotify();
      if (opts.persist !== false) scheduleWrite();
    },

    /** Synchronously write any pending debounced state to storage. */
    flush() {
      return writeNow();
    },

    /** Cancel any pending timers and microtask notifications without writing. */
    cancel() {
      ++notifyGeneration;
      notifyScheduled = false;
      dirty = false;
      clearTimers();
    },

    /** Whether a debounced write is currently pending. */
    hasPending() {
      return dirty;
    },
  };
}
