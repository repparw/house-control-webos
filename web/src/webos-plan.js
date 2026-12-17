import { normalize, linkOf } from '@house-control/visuals';
import { haReading, haLightCapabilities, isHAControlEntity } from './webos-ha.js';

export function validHAEntity(section, entityId) {
  if (!isHAControlEntity(entityId)) return false;
  const domain = entityId.split('.')[0];
  return section === 'lights' ? ['light', 'switch'].includes(domain) : domain === 'climate';
}

export function deviceLabel(home, section, device) {
  return String(home?.state?.[section]?.[device.id]?.displayName || '').trim() || device.name;
}

export function deviceError(home, section, device, link) {
  if (!link) return null;
  const name = deviceLabel(home, section, device);
  if (link.service !== 'homeassistant')
    return `${name} uses an unsupported provider: ${link.service}.`;
  if (!validHAEntity(section, link.id)) return `${name} has an invalid Home Assistant entity: ${link.id}.`;
  return null;
}

/**
 * Normalizes a floor plan once and indexes linked Home Assistant control entities and AC temperature sensors.
 * @param {any} plan
 */
export function buildPlanIndex(plan) {
  const config = normalize(plan);
  /** @type {Map<string, Array<{ section: 'lights' | 'acs', device: any }>>} */
  const controlLinks = new Map();
  /** @type {Map<string, Array<any>>} */
  const sensorLinks = new Map();
  for (const [section, devices] of /** @type {const} */ ([['lights', config.lights], ['acs', config.acs]])) {
    for (const device of devices) {
      const link = linkOf(device);
      if (link?.service === 'homeassistant' && link.id) {
        let list = controlLinks.get(link.id);
        if (!list) { list = []; controlLinks.set(link.id, list); }
        list.push({ section, device });
      }
      if (section === 'acs' && device.sensor?.service === 'homeassistant' && device.sensor.id) {
        let list = sensorLinks.get(device.sensor.id);
        if (!list) { list = []; sensorLinks.set(device.sensor.id, list); }
        list.push(device);
      }
    }
  }
  return { config, controlLinks, sensorLinks };
}

/**
 * Projects Home Assistant state, sensor readings, connectivity, and pending commands onto one device state record.
 * @param {any} home
 * @param {'lights' | 'acs'} section
 * @param {any} device
 * @param {Map<string, any>} haStates
 * @param {Map<string, any>} pendingCommands
 * @param {boolean} connected
 * @param {boolean} applyAuthority
 */
export function projectDeviceState(home, section, device, haStates, pendingCommands, connected, applyAuthority) {
  const state = home?.state?.[section]?.[device.id];
  if (!state) return;
  const link = linkOf(device);
  if (!link) {
    state.online = true;
    state.known = true;
    state.simulated = true;
    state.stale = false;
    state.pending = false;
    state.controlEnabled = true;
    state.status = 'simulated';
    if (applyAuthority && section === 'acs' && device.sensor?.service === 'homeassistant') {
      const value = haReading(haStates.get(device.sensor.id))?.temperature;
      if (Number.isFinite(value)) state.roomTemp = value;
    }
    return;
  }
  const entity = haStates.get(link.id);
  if (applyAuthority && entity) {
    const name = entity.attributes?.friendly_name;
    state.displayName = typeof name === 'string' ? name.trim() || null : null;
    if (section === 'lights') state.capabilities = haLightCapabilities(entity);
  }
  if (link.service !== 'homeassistant') {
    state.online = false;
    state.known = false;
    state.simulated = false;
    state.stale = false;
    state.pending = false;
    state.controlEnabled = false;
    state.status = 'unsupported';
    state.error = deviceError(home, section, device, link);
    state.errorCode = 'UNSUPPORTED_PROVIDER';
    return;
  }
  if (!validHAEntity(section, link.id)) {
    state.online = false;
    state.known = false;
    state.simulated = false;
    state.stale = false;
    state.pending = false;
    state.controlEnabled = false;
    state.status = 'invalid';
    state.error = deviceError(home, section, device, link);
    state.errorCode = 'INVALID_ENTITY';
    return;
  }
  const reading = haReading(entity);
  const part = reading?.[section === 'lights' ? 'light' : 'ac'];
  if (applyAuthority && reading?.online && part) {
    Object.assign(state, part);
    state.known = true;
  }
  if (applyAuthority && section === 'acs' && device.sensor?.service === 'homeassistant') {
    const value = haReading(haStates.get(device.sensor.id))?.temperature;
    if (Number.isFinite(value)) state.roomTemp = value;
  }
  if (connected) {
    state.online = reading?.online === true;
    state.stale = false;
    state.status = reading?.online ? 'live' : 'unavailable';
    state.controlEnabled = reading?.online === true;
  } else {
    state.online = false;
    state.stale = state.known === true;
    state.status = state.stale ? 'stale' : 'disconnected';
    state.controlEnabled = false;
  }
  const pending = pendingCommands.get(`${section}:${device.id}`);
  if (pending) {
    Object.assign(state, pending.patch);
    state.pending = true;
  } else state.pending = false;
}

export function updateConnectionStale(home) {
  if (!home?.connection) return;
  let stale = false;
  for (const s of Object.values(home.state.lights)) {
    if (s.stale) { stale = true; break; }
  }
  if (!stale) {
    for (const s of Object.values(home.state.acs)) {
      if (s.stale) { stale = true; break; }
    }
  }
  home.connection.stale = stale;
}
