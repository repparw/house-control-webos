import './style.css';
import { createHACredentialStore } from './webos-credentials.js';
import { createElement, House, Settings2, SlidersHorizontal, ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Lightbulb, Power, Minus, Plus, Snowflake, Sun, Moon, Sofa, Film, DoorOpen, Rotate3d, Check, ArrowLeft, Smartphone, RefreshCw, Info, HandHeart } from 'lucide';
import { normalize } from '@house-control/visuals/config';
import { api } from './api.js';
import { applyAppearance, getAppearanceMode, setAppearanceMode } from './webos-theme.js';
import { attachLightRowInput } from './webos-light-modal.js';
import { deviceStatus, el, setDisabled, setHidden } from './webos-ui.js';
import { createModalController } from './webos-modals.js';
import { attachNavigation, stepZoom } from './webos-nav.js';
import { TV_RENDERER_OPTIONS } from './vendor/three/tv.js';

const credentials = createHACredentialStore();
const app = /** @type {HTMLElement} */ (document.querySelector('#app'));
const $ = (s) => document.querySelector(s);
const icons = { House, Settings2, SlidersHorizontal, Lightbulb, Power, Snowflake, Sun, Moon, Sofa, Film, DoorOpen, Rotate3d, Check, ArrowLeft, Smartphone, RefreshCw, Minus, Plus, ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Info, HandHeart };
function icon(name, size = 24) { return createElement(icons[name] || House, { width: size, height: size, 'stroke-width': 1.65, 'aria-hidden': 'true', focusable: 'false' }); }
function button(label, name, action, cls = '') {
  const b = el('button', cls); b.type = 'button'; b.setAttribute('aria-label', label);
  if (name) b.append(icon(name)); if (label) b.append(el('span', '', label)); b.onclick = action; return b;
}
function setPressed(node, cls, pressed, ariaNode = node) {
  if (!node) return;
  const on = Boolean(pressed);
  node.classList.toggle(cls, on);
  ariaNode?.setAttribute('aria-pressed', String(on));
}
const modes = { cool: 'Cooling', heat: 'Heating', auto: 'Auto', dry: 'Dry', fan: 'Fan' };
let config, bundle, world = null, resizeObserver = null, deviceKind = 'lights', room = 'all', online = false, busy = false, orbiting = false;
let worldMountId = 0, worldModulePromise = null, worldStatsTimer = null;
let store = { state: { lights: {}, acs: {}, scene: null }, listeners: new Set(), on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); } };
let lightNodes = new Map(), acNodes = new Map(), sceneNodes = new Map(), roomNames = new Map();
let lightRowDetach = [], cameraZoom = 1, zoomInButton = null, zoomOutButton = null;
/** @type {Array<[number, number]> | null} */
let pendingOrbit = null;
let toastTimer, reportedOperation;
const appVersion = () => bundle?.appVersion || (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '');
// Small TV chips (2 GB, 4 cores) draw the 3D view at a lower internal resolution; the UI stays sharp.
const RES = (navigator.deviceMemory || 4) <= 2 || (navigator.hardwareConcurrency || 8) <= 4 ? 0.62 : 1;
function toast(message) { const n = $('#toast'); if (!n) return; n.textContent = message; n.classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => n.classList.remove('visible'), 4500); }
function sameValue(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every(key => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}
function emit() { for (const fn of store.listeners) fn({ type: 'bulk', remote: true }); }
function apply(next) {
  const stateChanged = !sameValue(store.state, next.state);
  const uiChanged = stateChanged
    || online !== Boolean(next.controlReady)
    || !sameValue(bundle?.connection, next.connection)
    || !sameValue(bundle?.operation, next.operation);
  bundle = next; online = Boolean(next.controlReady); store.state = next.state;
  if (stateChanged) emit();
  if (uiChanged) update();
  const op = next.operation;
  if (op?.finishedAt && op.failed && op.id !== reportedOperation) {
    reportedOperation = op.id;
    toast([op.message, ...op.failures.map(f => f.name + ': ' + f.message)].join(' · '));
  }
}
async function command(action) {
  if (busy) return;
  busy = true; app.classList.add('pending');
  try { apply((await api('/api/action', action)).home); }
  catch (error) { toast(error.message); }
  finally { busy = false; app.classList.remove('pending'); }
}
function roomName(id) { return roomNames.get(id) || ''; }
function setCameraZoom(next, applyToWorld = true) {
  const [minZoom, maxZoom] = TV_RENDERER_OPTIONS.zoomRange;
  const clamped = stepZoom(next, 0, TV_RENDERER_OPTIONS.zoomRange);
  if (clamped !== cameraZoom) {
    cameraZoom = clamped;
    if (applyToWorld) world?.setZoom?.(cameraZoom);
  }
  const zoomInDisabled = cameraZoom <= minZoom;
  const zoomOutDisabled = cameraZoom >= maxZoom;
  if (!zoomInDisabled) setDisabled(zoomInButton, false);
  if (!zoomOutDisabled) setDisabled(zoomOutButton, false);
  const orbit = /** @type {HTMLElement | null} */ ($('#orbit'));
  if (zoomInDisabled) setDisabled(zoomInButton, true, [zoomOutButton, orbit]);
  if (zoomOutDisabled) setDisabled(zoomOutButton, true, [zoomInButton, orbit]);
}
function orbitCamera(dx, dy) {
  if (world) world.orbit(dx, dy);
  else pendingOrbit?.push([dx, dy]);
}
function resetCameraView() {
  if (pendingOrbit) pendingOrbit.length = 0;
  setCameraZoom(1, false);
  world?.resetView?.();
}
function setOrbiting(next) {
  orbiting = Boolean(next);
  const orbit = /** @type {HTMLButtonElement | null} */ ($('#orbit'));
  const controls = /** @type {HTMLElement | null} */ ($('#camera-controls'));
  const shouldRefocus = !orbiting && Boolean(controls?.contains(document.activeElement));
  setPressed(orbit, 'active', orbiting);
  if (controls) controls.hidden = !orbiting;
  if (shouldRefocus) orbit?.focus({ preventScroll: true });
}
function selectRoom(id) {
  if (pendingOrbit) pendingOrbit.length = 0;
  room = id; world?.focus(id === 'all' ? null : { kind: 'room', id }); setCameraZoom(1, false);
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-room]'))) {
    setPressed(b, 'selected', b.dataset.room === id);
  }
  $('#room-title').textContent = id === 'all' ? 'Whole home' : roomName(id);
  renderDevices(); update();
}
function renderDevices() {
  const list = $('#device-list');
  for (const detach of lightRowDetach) detach();
  lightRowDetach = [];
  list.replaceChildren(); lightNodes.clear(); acNodes.clear();
  const lights = config.lights.filter(d => deviceKind === 'lights' && (room === 'all' || d.room === room));
  const acs = config.acs.filter(d => deviceKind === 'acs' && (room === 'all' || d.room === room));
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-kind]'))) {
    setPressed(b, 'selected', b.dataset.kind === deviceKind);
  }
  $('#device-count').textContent = String(lights.length + acs.length);
  $('#all-off').hidden = deviceKind !== 'lights';
  if (!lights.length && !acs.length) list.append(el('p', 'empty', 'No devices in this category. Try another room or import an updated floor plan.'));
  for (const d of acs) {
    const unitName = store.state.acs[d.id]?.displayName || d.name;
    const card = el('section', 'climate-card');
    const top = el('div', 'climate-top');
    const title = el('div', 'device-title'); const name = el('h3', '', unitName); title.append(el('span', 'device-room', roomName(d.room)), name);
    const power = button(`${unitName} power`, 'Power', () => command({ kind: 'acPower', id: d.id, on: !store.state.acs[d.id].on }), 'power icon-button');
    top.append(title, power);
    const dial = el('div', 'climate-dial');
    const minus = button(`Lower ${unitName} temperature`, 'Minus', () => { const n = store.state.acs[d.id].target; if (n > d.min) command({ kind: 'acTarget', id: d.id, target: n - 1 }); }, 'step icon-button');
    const target = el('div', 'temperature');
    target.setAttribute('role', 'status');
    target.setAttribute('aria-live', 'polite');
    target.setAttribute('aria-atomic', 'true');
    const plus = button(`Raise ${unitName} temperature`, 'Plus', () => { const n = store.state.acs[d.id].target; if (n < d.max) command({ kind: 'acTarget', id: d.id, target: n + 1 }); }, 'step icon-button');
    dial.append(minus, target, plus);
    const info = el('div', 'climate-info'); const mode = el('span'); const current = el('span'); info.append(mode, current);
    card.append(top, dial, info); list.append(card); acNodes.set(d.id, { d, card, power, name, target, targetText: '', mode, current, minus, plus });
  }
  for (const d of lights) {
    const item = el('div', 'light-item');
    const b = el('button', 'light-row'); b.type = 'button';
    const lamp = el('span', 'light-icon'); lamp.append(icon('Lightbulb'));
    const title = el('span', 'light-title'); const name = el('strong', '', d.name); const detail = el('small'); title.append(name, detail);
    const toggle = el('span', 'toggle'); toggle.append(el('i'));
    b.append(lamp, title, toggle);
    const adjust = el('button', 'light-adjust'); adjust.type = 'button';
    adjust.setAttribute('aria-haspopup', 'dialog');
    adjust.setAttribute('aria-label', `Adjust ${d.name}`);
    adjust.append(icon('SlidersHorizontal'));
    adjust.onclick = () => modals.openLightModal(d);
    lightRowDetach.push(attachLightRowInput(b, {
      onToggle: () => command({ kind: 'light', id: d.id, on: !store.state.lights[d.id].on }),
      onLongPress: () => modals.openLightModal(d),
      isOrbiting: () => orbiting && !modals.modal,
    }));
    // On small TV chips the 3D lamp highlight would redraw the model on every move; keep focus instant there.
    const hover = goal => () => { const u = world?.lights.get(d.id); if (u && RES === 1) { u.hoverGoal = goal; world.setRunning(true); } };
    b.onfocus = adjust.onfocus = hover(1);
    b.onblur = adjust.onblur = hover(0);
    item.append(b, adjust); list.append(item); lightNodes.set(d.id, { d, b, adjust, detail, name, lamp });
  }
}
function update() {
  const statusEl = $('#status');
  if (!config || !statusEl) return;
  const on = Object.values(store.state.lights).filter(s => s.on).length;
  const statusText = bundle?.connection ? bundle.connection.label : 'Demo · no real devices';
  if (statusEl.textContent !== statusText) statusEl.textContent = statusText;
  if (bundle?.connection) {
    const settings = bundle.connection.connected || bundle.connection.reconnecting;
    const control = $('.sync-button');
    const label = settings ? 'Settings' : 'Sync & connect';
    if (control.getAttribute('aria-label') !== label) {
      control.setAttribute('aria-label', label);
      control.replaceChildren(icon(settings ? 'Settings2' : 'Smartphone'), el('span', '', label));
    }
  }
  statusEl.classList.toggle('offline', !online);
  const acOn = Object.values(store.state.acs).filter(s => s.on).length;
  const sceneName = config.scenes.find(s => s.id === store.state.scene)?.name;
  const parts = [on ? `${on} of ${config.lights.length} lights on` : 'All lights off'];
  if (config.acs.length) parts.push(acOn ? `${acOn} AC running` : 'Climate off');
  if (sceneName) parts.push(sceneName);
  $('#summary').textContent = parts.join('  ·  ');
  const deviceFallbacks = () => [
    .../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#device-list button:not(:disabled)')),
    /** @type {HTMLElement | null} */ ($('#all-off')),
    /** @type {HTMLElement | null} */ ($(`[data-kind="${deviceKind}"]`)),
  ];
  for (const [id, n] of lightNodes) {
    const s = store.state.lights[id];
    if (!s || sameValue(n.renderedState, s)) continue;
    n.renderedState = s;
    setPressed(n.b, 'on', s.on);
    const name = s.displayName || n.d.name;
    n.name.textContent = name;
    n.detail.textContent = (room === 'all' ? roomName(n.d.room) + ' · ' : '') + (s.on ? 'On' : 'Off');
    const status = deviceStatus(s);
    if (status) n.detail.textContent += ' · ' + status;
    const c = s.capabilities;
    const adjustHidden = !(c?.brightness || c?.temp || c?.color);
    const disabled = !s.controlEnabled;
    const adjustFallbacks = () => [n.b, ...deviceFallbacks()];
    n.adjust.setAttribute('aria-label', `Adjust ${name}`);
    setDisabled(n.b, disabled, () => deviceFallbacks().filter(node => node !== n.adjust));
    setHidden(n.adjust, adjustHidden, adjustFallbacks);
    setDisabled(n.adjust, disabled, adjustFallbacks);
  }
  for (const [id, n] of acNodes) {
    const s = store.state.acs[id]; if (!s) continue;
    const unitName = s.displayName || n.d.name;
    n.name.textContent = unitName;
    n.power.setAttribute('aria-label', `${unitName} power`);
    n.minus.setAttribute('aria-label', `Lower ${unitName} temperature`);
    n.plus.setAttribute('aria-label', `Raise ${unitName} temperature`);
    setPressed(n.card, 'on', s.on, n.power);
    const targetText = `${s.target}°`;
    if (n.targetText !== targetText) {
      n.targetText = targetText;
      n.target.replaceChildren(document.createTextNode(String(s.target)), el('span', '', '°'));
    }
    n.mode.textContent = s.on ? modes[s.mode] || s.mode : 'Off';
    n.current.textContent = Number.isFinite(s.roomTemp) ? `${Math.round(s.roomTemp * 10) / 10}° in room` : 'No sensor';
    const status = deviceStatus(s);
    if (status) n.mode.textContent += ' · ' + status;
    const disabled = !s.controlEnabled;
    const minusDisabled = disabled || s.target <= n.d.min;
    const plusDisabled = disabled || s.target >= n.d.max;
    if (!disabled) setDisabled(n.power, false);
    if (!minusDisabled) setDisabled(n.minus, false);
    if (!plusDisabled) setDisabled(n.plus, false);
    if (disabled) setDisabled(n.power, true, deviceFallbacks);
    if (minusDisabled) setDisabled(n.minus, true, () => (disabled ? deviceFallbacks() : [n.plus, n.power, ...deviceFallbacks()]));
    if (plusDisabled) setDisabled(n.plus, true, () => (disabled ? deviceFallbacks() : [n.minus, n.power, ...deviceFallbacks()]));
  }
  for (const [id, b] of sceneNodes) { setPressed(b, 'active', id === store.state.scene); b.disabled = false; }
  modals.syncActiveLight(store.state.lights);
  $('#all-off').disabled = false;
}
function loadWorldModule() {
  worldModulePromise ??= import('./vendor/three/world.js').catch(error => {
    worldModulePromise = null;
    throw error;
  });
  return worldModulePromise;
}
function disposeWorld() {
  worldMountId += 1;
  clearTimeout(worldStatsTimer);
  worldStatsTimer = null;
  resizeObserver?.disconnect();
  resizeObserver = null;
  world?.dispose();
  world = null;
  pendingOrbit = null;
}
async function mountWorld(canvas, fallback, currentConfig) {
  const mountId = ++worldMountId;
  pendingOrbit = [];
  try {
    const firstRestore = RES < 1 && bundle.mode === 'standalone' && !worldModulePromise;
    const { createWorld } = await loadWorldModule();
    if (firstRestore) {
      // Give restored controls a paint before synchronous scene construction.
      await Promise.race([restoreConnection, new Promise(resolve => setTimeout(resolve, 500))]);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    if (mountId !== worldMountId || !canvas.isConnected) return;
    const nextWorld = createWorld(canvas, currentConfig, store, { background: 'transparent', resolution: () => RES, onHover() {}, onPick(t) { if (!t) return; if (t.kind === 'room') selectRoom(t.id); if (t.kind === 'light') command({ kind: 'light', id: t.id, on: !store.state.lights[t.id].on }); if (t.kind === 'ac') { const d = config.acs.find(d => d.id === t.id); deviceKind = 'acs'; selectRoom(d.room); acNodes.get(t.id)?.power.focus(); } } });
    if (mountId !== worldMountId || !canvas.isConnected) {
      nextWorld.dispose();
      return;
    }
    world = nextWorld;
    if (room !== 'all') world.focus({ kind: 'room', id: room });
    // Focus resets the camera. Replay steps in order so the renderer applies its limits.
    for (const [dx, dy] of pendingOrbit) world.orbit(dx, dy);
    pendingOrbit = null;
    if (cameraZoom !== 1) world.setZoom(cameraZoom);
    syncAppearance(true); world.setInsets(70, 30); world.setRunning(!document.hidden); world.intro();
    clearTimeout(worldStatsTimer);
    worldStatsTimer = setTimeout(() => console.info('TV_RENDER_STATS', JSON.stringify(world?.stats())), 6000);
    resizeObserver?.disconnect(); resizeObserver = new ResizeObserver(() => world?.resize()); resizeObserver.observe(canvas);
  } catch (error) {
    if (mountId !== worldMountId || !fallback.isConnected) return;
    pendingOrbit = null;
    fallback.replaceChildren(el('div', 'render-error', '3D is unavailable on this device. You can still use the Devices and Scenes controls.'));
    console.error(error);
  }
}
function sceneIcon(s) { return ({ sun: 'Sun', sofa: 'Sofa', film: 'Film', moon: 'Moon', door: 'DoorOpen' })[s.icon] || 'Sun'; }
function render() {
  disposeWorld();
  app.replaceChildren(); sceneNodes.clear();
  const header = el('header');
  const brand = el('div', 'brand'); const logo = el('span', 'logo'); logo.append(icon('House', 28));
  const brandText = el('div'); brandText.append(el('strong', '', 'House Control')); brand.append(logo, brandText);
  const tabs = el('nav', 'rooms'); tabs.setAttribute('aria-label', 'Rooms');
  for (const r of [{ id: 'all', name: 'Whole home' }, ...config.rooms]) {
    const b = button(r.name, null, () => selectRoom(r.id), 'room-tab'); b.dataset.room = r.id; setPressed(b, 'selected', r.id === room); tabs.append(b);
  }
  const connection = el('div', 'connection');
  const clock = el('time'); clock.id = 'clock';
  connection.append(clock, button('Sync & connect', 'Smartphone', () => modals.openSettings(), 'sync-button'));
  header.append(brand, tabs, connection);
  const layout = el('main', 'layout');
  const stage = el('section', 'stage');
  const caption = el('div', 'stage-caption');
  const title = el('h1', '', 'Whole home'); title.id = 'room-title';
  const summary = el('p', 'summary'); summary.id = 'summary';
  const status = el('p'); status.id = 'status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  caption.append(title, summary, status);
  const canvas = el('canvas'); canvas.id = 'world'; canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Interactive 3D home model');
  const stageControls = el('div', 'stage-controls');
  const orbit = button('Explore in 3D', 'Rotate3d', () => { setOrbiting(!orbiting); toast(orbiting ? 'Arrow keys rotate · +/- zoom · 0 reset · OK or Back to finish' : 'Remote navigation'); }, 'orbit-button'); orbit.id = 'orbit'; orbit.setAttribute('aria-pressed', 'false');
  const cameraControls = el('div', 'camera-controls'); cameraControls.id = 'camera-controls'; cameraControls.setAttribute('role', 'toolbar'); cameraControls.setAttribute('aria-label', '3D camera controls'); cameraControls.hidden = true;
  const cameraButton = (label, name, action) => button(label, name, action, 'camera-button icon-button');
  zoomInButton = cameraButton('Zoom in', 'Plus', () => setCameraZoom(cameraZoom - 0.1));
  zoomOutButton = cameraButton('Zoom out', 'Minus', () => setCameraZoom(cameraZoom + 0.1));
  cameraControls.append(
    cameraButton('Rotate left', 'ChevronLeft', () => orbitCamera(-4, 0)),
    cameraButton('Rotate right', 'ChevronRight', () => orbitCamera(4, 0)),
    cameraButton('Tilt up', 'ChevronUp', () => orbitCamera(0, 3)),
    cameraButton('Tilt down', 'ChevronDown', () => orbitCamera(0, -3)),
    zoomInButton,
    zoomOutButton,
    cameraButton('Reset view', 'RefreshCw', resetCameraView),
  );
  stageControls.append(orbit, cameraControls);
  const renderFallback = el('div');
  renderFallback.setAttribute('role', 'status');
  renderFallback.setAttribute('aria-live', 'polite');
  renderFallback.setAttribute('aria-atomic', 'true');
  orbiting = false; setCameraZoom(1, false);
  stage.append(canvas, caption, stageControls, renderFallback);
  const aside = el('aside', 'controls'); aside.setAttribute('aria-labelledby', 'controls-heading'); const heading = el('div', 'controls-heading'); const controlsTitle = el('h2', '', 'Devices'); controlsTitle.id = 'controls-heading'; const count = el('span'); count.id = 'device-count'; heading.append(controlsTitle, count);
  const off = button('Lights off', 'Power', () => command({ kind: room === 'all' ? 'allLights' : 'room', ...(room === 'all' ? {} : { id: room }), on: false }), 'all-off'); off.id = 'all-off';
  const filters = el('div', 'device-filters');
  for (const [kind, label, name] of [['lights', 'Lighting', 'Lightbulb'], ['acs', 'Climate', 'Snowflake']]) {
    const b = button(label, name, () => { deviceKind = kind; renderDevices(); update(); }, 'device-filter'); b.dataset.kind = kind; filters.append(b);
  }
  const list = el('div', 'device-list'); list.id = 'device-list'; aside.append(heading, filters, off, list);
  layout.append(stage, aside);
  const scenes = el('section', 'scenes'); scenes.setAttribute('aria-labelledby', 'scenes-heading'); const sceneTitle = el('div', 'scene-heading'); const scenesHeading = el('h2', '', 'Scenes'); scenesHeading.id = 'scenes-heading'; sceneTitle.append(scenesHeading);
  const sceneList = el('div', 'scene-list');
  for (const s of config.scenes) { const b = button(s.name, sceneIcon(s), () => command({ kind: 'scene', id: s.id }), 'scene-button'); sceneList.append(b); sceneNodes.set(s.id, b); }
  if (!config.scenes.length) sceneList.append(el('p', 'empty', 'No scenes in this floor plan. Add scenes in your floor-plan JSON.'));
  scenes.append(sceneTitle, sceneList);
  const toastNode = el('div', 'toast'); toastNode.id = 'toast'; toastNode.setAttribute('role', 'status');
  app.append(header, layout, scenes, toastNode);
  renderDevices(); update(); tickClock();
  requestAnimationFrame(() => /** @type {HTMLElement | null} */ (tabs.querySelector('button'))?.focus({ preventScroll: true }));
  window.__houseTV = { get config() { return config; }, get state() { return store.state; }, get online() { return online; }, get world() { return world; }, command, selectRoom };
  mountWorld(canvas, renderFallback, config);
}
let appearanceMode = getAppearanceMode();
function syncAppearance(instant = false) { applyAppearance({ mode: appearanceMode, world, instant }); }
syncAppearance(true);
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => syncAppearance());
document.addEventListener('visibilitychange', () => { world?.setRunning(!document.hidden); if (!document.hidden) syncAppearance(); });
function tickClock() { if ($('#clock')) $('#clock').textContent = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
setInterval(tickClock, 15000);
async function rebootHome() { modals.closeModal(); disposeWorld(); config = null; roomNames.clear(); room = 'all'; await boot(); }
const modals = createModalController({
  app, credentials, icon, button, roomName, appVersion, command, toast, rebootHome,
  getLightState: id => store.state.lights[id], getAppearanceMode: () => appearanceMode,
  onAppearanceChange(nextMode) { appearanceMode = setAppearanceMode(nextMode); syncAppearance(); },
});
attachNavigation({
  app, sceneNodes, selectRoom, closeModal: () => modals.closeModal(), handleBack: () => modals.handleBack(),
  get modal() { return modals.modal; }, get room() { return room; }, get deviceKind() { return deviceKind; },
  get orbiting() { return orbiting; }, set orbiting(value) { setOrbiting(value); }, world: { orbit: orbitCamera },
  zoomIn: () => setCameraZoom(cameraZoom - 0.1), zoomOut: () => setCameraZoom(cameraZoom + 0.1), resetView: resetCameraView,
});
function showSetup(error) {
  disposeWorld();
  zoomInButton = null; zoomOutButton = null;
  app.replaceChildren();
  const box = el('div', 'setup');
  box.append(icon('House', 58), el('h1', '', 'House Control for webOS'), el('p', '', 'Could not load your home. Retry or open Settings to import a floor plan and connect Home Assistant.'), el('p', 'setup-error', error.message), button('Try again', 'RefreshCw', () => location.reload(), 'primary'));
  app.append(box);
  /** @type {HTMLElement | null} */ (box.querySelector('button'))?.focus();
}
async function boot() {
  try {
    const next = await api('/api/home');
    config = normalize(next.plan); roomNames = new Map(config.rooms.map(r => [r.id, r.name])); bundle = next; online = Boolean(next.controlReady); store.state = next.state;
    render(); apply(next);
  } catch (error) { console.warn('TV_BOOT', error.message); showSetup(error); }
}
window.addEventListener('weboshomechange', async () => { const next = await api('/api/home'); if (config && next.revision === bundle?.revision) apply(next); });
const savedCredentials = credentials.load();
savedCredentials.catch(() => {});
const restoreConnection = boot().then(async () => {
  if (!config) return;
  try {
    const saved = await savedCredentials;
    if (saved) await api('/api/webos/ha/connect', saved);
  } catch { toast('Could not restore the Home Assistant connection. Open Settings.'); }
});
