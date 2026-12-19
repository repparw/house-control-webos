import { HAConnection } from './webos-ha.js';
import {
  PLAN_KEY, STATE_KEY, storage, makeHome, setHome, loadHome,
  refreshDeviceState, refreshLinkedStates, updateConnectionStale, saveCachedState, planPreview,
} from './webos-state.js';
import {
  snapshotDeviceState, deviceStateChanged, createStateCache,
} from './webos-cache.js';
import { reconcilePending, failAllPending, demoAction, liveAction } from './webos-commands.js';

export class WebOSError extends Error {
  constructor(message, code = 'ADAPTER_ERROR', details = null) {
    super(message);
    this.name = 'WebOSError';
    this.code = code;
    this.details = details;
  }
}

const stateCache = createStateCache({
  stateKey: STATE_KEY,
  getStorage: storage,
  getHome: () => runtime.home,
  getPendingCommands: () => runtime.pendingCommands,
});

const runtime = {
  home: null,
  config: null,
  /** @type {Map<string, Array<{ section: 'lights' | 'acs', device: any, control: boolean }>>} */
  entityLinks: new Map(),
  ha: null,
  haAddress: '',
  haCredentials: null,
  haGeneration: 0,
  reconnectTimer: null,
  reconnectAttempt: 0,
  foreground: true,
  operationCounter: 0,
  haStates: new Map(),
  pendingCommands: new Map(),
  supersededCommands: new Map(),
  operations: new Map(),
  WebOSError,
  stateCache,
};

function setHAState(state) {
  if (!state?.entity_id) return;
  runtime.haStates.set(state.entity_id, state);
  if (!runtime.ha?.connected || !runtime.home) return; // The initial snapshot is applied once after authentication.
  const targets = runtime.entityLinks.get(state.entity_id);
  if (!targets) return;
  const staleBefore = runtime.home.connection?.stale;
  let changed = false;
  for (const { section, device, control } of targets) {
    const deviceState = runtime.home.state[section][device.id];
    const before = snapshotDeviceState(deviceState);
    refreshDeviceState(runtime, section, device, true);
    if (control) reconcilePending(runtime, `${section}:${device.id}`, state);
    if (!changed && deviceStateChanged(before, deviceState)) changed = true;
  }
  updateConnectionStale(runtime);
  if (changed || runtime.home.connection?.stale !== staleBefore) saveCachedState(runtime);
}

function setHASnapshot(states) {
  for (const [id, state] of states) {
    if (state?.entity_id) runtime.haStates.set(id, state);
  }
  if (!runtime.ha?.connected || !runtime.home) return;
  refreshLinkedStates(runtime, true);
  for (const pending of [...runtime.pendingCommands.values()]) {
    const entity = pending.entityId ? states.get(pending.entityId) : null;
    if (entity) reconcilePending(runtime, pending.key, entity);
  }
  saveCachedState(runtime);
}

function setConnectionStatus(state, label, error = null) {
  if (!runtime.home) return;
  runtime.home.mode = state === 'demo' || (runtime.home.mode === 'demo' && !runtime.haCredentials) ? 'demo' : 'standalone';
  runtime.home.controlReady = state === 'connected' || state === 'demo';
  runtime.home.connection = {
    state,
    foreground: runtime.foreground,
    connected: state === 'connected',
    reconnecting: runtime.foreground && !!runtime.haCredentials && state === 'offline',
    stale: false,
    label,
    error,
  };
  refreshLinkedStates(runtime, state === 'connected');
  saveCachedState(runtime);
}

function cancelReconnect() {
  if (runtime.reconnectTimer !== null) clearTimeout(runtime.reconnectTimer);
  runtime.reconnectTimer = null;
}

function queueReconnect(generation) {
  if (generation !== runtime.haGeneration || !runtime.haCredentials || !runtime.foreground || runtime.reconnectTimer !== null) return;
  const delay = Math.min(30000, 1000 * 2 ** Math.min(runtime.reconnectAttempt++, 5));
  runtime.reconnectTimer = setTimeout(async () => {
    runtime.reconnectTimer = null;
    if (generation !== runtime.haGeneration || !runtime.haCredentials || !runtime.foreground) return;
    try {
      await startHA(generation);
    } catch (error) {
      if (generation !== runtime.haGeneration) return;
      handleConnectionFailure(generation, error);
    }
  }, delay);
  /** @type {any} */ (runtime.reconnectTimer).unref?.();
}

function handleConnectionFailure(generation, error) {
  if (generation !== runtime.haGeneration) return;
  if (/rejected the token/i.test(error?.message || '')) {
    runtime.haCredentials = null;
    setConnectionStatus('unauthorized', 'Home Assistant authorization expired. Reconnect in Sync & connect.', error.message);
    return;
  }
  setConnectionStatus('offline', 'Home Assistant offline. Retrying connection.', error?.message || 'Home Assistant is offline.');
  queueReconnect(generation);
}

async function startHA(generation) {
  runtime.haStates.clear();
  const previous = runtime.ha;
  const client = new HAConnection();
  runtime.ha = client;
  failAllPending(runtime, 'Home Assistant connection was replaced before the command was confirmed.');
  previous?.close();
  setConnectionStatus('connecting', 'Connecting to Home Assistant…');
  let established = false;
  let info;
  try {
    info = await client.connect(runtime.haCredentials.url, runtime.haCredentials.token, state => {
      if (runtime.ha === client && generation === runtime.haGeneration) setHAState(state);
    }, () => {
      if (!established || runtime.ha !== client || generation !== runtime.haGeneration) return;
      failAllPending(runtime, 'Home Assistant disconnected before the command was confirmed.');
      setConnectionStatus('offline', 'Home Assistant disconnected. Reconnecting.', 'Home Assistant disconnected.');
      queueReconnect(generation);
    }, states => {
      if (runtime.ha === client && generation === runtime.haGeneration) setHASnapshot(states);
    });
  } catch (error) {
    client.close();
    if (runtime.ha === client) runtime.ha = null;
    throw error;
  }
  if (generation !== runtime.haGeneration || runtime.ha !== client) {
    client.close();
    throw new WebOSError('Connection was cancelled.', 'CONNECTION_CANCELLED');
  }
  established = true;
  runtime.haAddress = info.url;
  runtime.reconnectAttempt = 0;
  cancelReconnect();
  setConnectionStatus('connected', 'Home Assistant connected');
  return { connected: true, url: runtime.haAddress };
}

async function connectHA(body) {
  if (!body || typeof body.url !== 'string' || typeof body.token !== 'string')
    throw new WebOSError('Enter the server address and access token.', 'INVALID_CREDENTIALS');
  const generation = ++runtime.haGeneration;
  cancelReconnect();
  failAllPending(runtime, 'Home Assistant connection was replaced before the command was confirmed.');
  runtime.ha?.close(); runtime.ha = null;
  runtime.haCredentials = { url: body.url, token: body.token };
  if (!runtime.foreground) {
    setConnectionStatus('paused', 'House Control is in the background. Home Assistant will reconnect when it is visible.');
    return { connected: false, pending: true, url: '' };
  }
  try {
    return await startHA(generation);
  } catch (error) {
    if (generation === runtime.haGeneration) handleConnectionFailure(generation, error);
    throw error;
  }
}

function disconnectHA() {
  ++runtime.haGeneration;
  cancelReconnect();
  runtime.haCredentials = null;
  failAllPending(runtime, 'Home Assistant disconnected before the command was confirmed.');
  runtime.ha?.close(); runtime.ha = null; runtime.haAddress = '';
  if (runtime.home) setConnectionStatus('disconnected', 'Home Assistant is not connected');
  stateCache.flush();
  return statusHA();
}

function statusHA() {
  return {
    connected: !!runtime.ha?.connected,
    reconnecting: runtime.foreground && !!runtime.haCredentials && !runtime.ha?.connected && runtime.home?.connection?.state === 'offline',
    foreground: runtime.foreground,
    state: runtime.home?.connection?.state || 'disconnected',
    stale: !!runtime.home?.connection?.stale,
    url: runtime.haAddress,
    lastError: runtime.home?.connection?.error || null,
    operation: runtime.home?.operation ? structuredClone(runtime.home.operation) : null,
  };
}

async function setForeground(visible) {
  const nextForeground = visible !== false;
  if (nextForeground === runtime.foreground) {
    if (!runtime.foreground) stateCache.flush();
    return statusHA();
  }
  runtime.foreground = nextForeground;
  if (!runtime.foreground) {
    ++runtime.haGeneration;
    cancelReconnect();
    failAllPending(runtime, 'House Control closed before Home Assistant confirmed the command.');
    runtime.ha?.close(); runtime.ha = null; runtime.haAddress = '';
    setConnectionStatus('paused', 'House Control is in the background. Home Assistant is disconnected.');
    stateCache.flush();
    return statusHA();
  }
  const generation = ++runtime.haGeneration;
  if (runtime.haCredentials) {
    runtime.reconnectAttempt = 0;
    setConnectionStatus('connecting', 'Reconnecting to Home Assistant…');
    try { await startHA(generation); }
    catch (error) {
      if (generation === runtime.haGeneration) handleConnectionFailure(generation, error);
      throw error;
    }
  } else setConnectionStatus(runtime.home?.mode === 'demo' ? 'demo' : 'disconnected', runtime.home?.mode === 'demo' ? 'Demo · no real devices' : 'Home Assistant is not connected');
  return statusHA();
}

async function importPlan(raw, confirmed) {
  let preview;
  try { preview = planPreview(runtime, raw); }
  catch (error) { throw new WebOSError(error.message, 'PLAN_INVALID'); }
  if (!confirmed) throw new WebOSError('Confirm replacing the current floor plan.', 'PLAN_CONFIRMATION_REQUIRED', preview);
  let next;
  try { next = makeHome(runtime, raw, { mode: 'standalone', previous: runtime.home, previousConfig: runtime.config }); }
  catch (error) { throw new WebOSError(error.message, 'PLAN_INVALID'); }
  try { storage()?.setItem(PLAN_KEY, JSON.stringify(raw)); }
  catch { throw new WebOSError('The new floor plan could not be saved. The current plan was not changed.', 'PLAN_STORAGE_FAILED'); }
  failAllPending(runtime, 'Floor plan was replaced.');
  setHome(runtime, next.home, next.config);
  if (runtime.ha?.connected) setConnectionStatus('connected', 'Home Assistant connected');
  else if (runtime.foreground && runtime.haCredentials) setConnectionStatus('offline', 'Home Assistant offline. Retrying connection.');
  else if (!runtime.foreground && runtime.haCredentials) setConnectionStatus('paused', 'House Control is in the background. Home Assistant is disconnected.');
  else setConnectionStatus('disconnected', 'Home Assistant is not connected');
  let refreshError = null;
  if (runtime.ha?.connected) {
    try { await runtime.ha.snapshot(); }
    catch (error) { refreshError = error?.message || 'Home Assistant states could not be refreshed.'; }
  }
  saveCachedState(runtime);
  stateCache.flush();
  return { ok: true, imported: preview, refreshError, home: structuredClone(runtime.home) };
}

/**
 * Request bodies with a fixed contract. An import must carry the confirmation the UI
 * collected; a bare plan is only a preview (7d3210d).
 * @typedef {Record<string, unknown> & { plan?: never, confirm?: never }} RawPlan
 * @typedef {{ plan: unknown, confirm: true }} ImportRequest
 * @typedef {{
 *   '/api/import': ImportRequest,
 *   '/api/webos/plan/preview': { plan: unknown },
 *   '/api/webos/ha/connect': { url: string, token: string },
 *   '/api/webos/visibility': { visible: boolean },
 * }} WebOSRequestBodies
 */
/**
 * Paths listed in WebOSRequestBodies must send exactly that body shape.
 * @template {string} P
 * @param {P} path
 * @param {P extends keyof WebOSRequestBodies ? WebOSRequestBodies[P] : object} [body]
 * @returns {Promise<any>}
 */
export async function webosAPI(path, body) {
  await loadHome(runtime);
  if (path === '/api/home') return structuredClone(runtime.home);
  if (path === '/api/webos/ha/status') return statusHA();
  if (path === '/api/webos/ha/connect') return connectHA(body);
  if (path === '/api/webos/ha/disconnect') return disconnectHA();
  if (path === '/api/webos/visibility' || path === '/api/webos/ha/visibility') return setForeground(body?.visible);
  if (path === '/api/webos/operation') return runtime.home.operation ? structuredClone(runtime.home.operation) : null;
  if (path === '/api/webos/operations') return [...runtime.operations.values()].map(operation => structuredClone(operation));
  if (path === '/api/webos/plan/preview') {
    const raw = body?.plan ?? body?.rawPlan ?? body;
    try { return planPreview(runtime, raw); }
    catch (error) { throw new WebOSError(error.message, 'PLAN_INVALID'); }
  }
  if (path === '/api/import') {
    const raw = body?.plan ?? body?.rawPlan ?? body;
    const confirmed = body?.confirm === true;
    return importPlan(raw, confirmed);
  }
  if (path === '/api/demo') {
    disconnectHA();
    stateCache.cancel();
    try { storage()?.removeItem(PLAN_KEY); storage()?.removeItem(STATE_KEY); } catch { /* Ignore storage cleanup failures. */ }
    setHome(runtime, null, null); await loadHome(runtime);
    return { ok: true };
  }
  if (path === '/api/action') return liveAction(runtime, body);
  if (path === '/api/demo/action') return demoAction(runtime, body);
  throw new WebOSError('Unsupported webOS API call.', 'UNKNOWN_API');
}
