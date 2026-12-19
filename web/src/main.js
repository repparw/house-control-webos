import './style.css';
import { createHACredentialStore } from './webos-credentials.js';
import { createElement, House, Settings2, ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Lightbulb, Power, Minus, Plus, Snowflake, Sun, Moon, Sofa, Film, DoorOpen, Wifi, Rotate3d, RotateCcw, Check, ArrowLeft, Smartphone, RefreshCw, Info, HandHeart } from 'lucide';
import { normalize } from '@house-control/visuals';
import { createWorld } from './vendor/three/world.js';
import { api } from './api.js';
import { applyAppearance, getAppearanceMode, setAppearanceMode } from './webos-theme.js';
import { attachLightRowInput } from './webos-light-modal.js';
import { deviceStatus, el } from './webos-ui.js';
import { createModalController } from './webos-modals.js';
import { attachNavigation, stepZoom } from './webos-nav.js';
import { TV_RENDERER_OPTIONS } from './vendor/three/tv.js';

const credentials = createHACredentialStore();
const app = /** @type {HTMLElement} */ (document.querySelector('#app'));
const $ = (s) => document.querySelector(s);
const icons = { House, Settings2, Lightbulb, Power, Snowflake, Sun, Moon, Sofa, Film, DoorOpen, Wifi, Rotate3d, RotateCcw, Check, ArrowLeft, Smartphone, RefreshCw, Minus, Plus, ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Info, HandHeart };
function icon(name, size = 24) { return createElement(icons[name] || House, { width: size, height: size, 'stroke-width': 1.65 }); }
function button(label, name, action, cls = '') {
  const b = el('button', cls); b.type = 'button'; b.setAttribute('aria-label', label);
  if (name) b.append(icon(name)); if (label) b.append(el('span', '', label)); b.onclick = action; return b;
}
const modes = { cool: 'Cooling', heat: 'Heating', auto: 'Auto', dry: 'Dry', fan: 'Fan' };
let config, bundle, world, resizeObserver, deviceKind = 'lights', room = 'all', online = false, busy = false, orbiting = false;
let store = { state: { lights: {}, acs: {}, scene: null }, listeners: new Set(), on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); } };
let lightNodes = new Map(), acNodes = new Map(), sceneNodes = new Map();
let lightRowDetach = [], cameraZoom = 1, cameraBar = null, zoomInBtn = null, zoomOutBtn = null;
let toastTimer, reportedOperation;
const appVersion = () => bundle?.appVersion || (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '');
// Small TV chips (2 GB, 4 cores) draw the 3D view at a lower internal resolution; the UI stays sharp.
const RES = (navigator.deviceMemory || 4) <= 2 || (navigator.hardwareConcurrency || 8) <= 4 ? 0.62 : 1;
function toast(message) { const n = $('#toast'); if (!n) return; n.textContent = message; n.classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => n.classList.remove('visible'), 4500); }
function emit() { for (const fn of store.listeners) fn({ type: 'bulk', remote: true }); }
function apply(next) {
  bundle = next; online = Boolean(next.controlReady);
  const changed = JSON.stringify(store.state) !== JSON.stringify(next.state);
  store.state = structuredClone(next.state); if (changed) emit(); update();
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
function roomName(id) { return config.rooms.find(r => r.id === id)?.name || ''; }
function setCameraZoom(next, applyToWorld = true) {
  const [min, max] = TV_RENDERER_OPTIONS.zoomRange;
  const clamped = stepZoom(next, 0, TV_RENDERER_OPTIONS.zoomRange);
  if (clamped !== cameraZoom) {
    cameraZoom = clamped;
    if (applyToWorld) world?.setZoom?.(cameraZoom);
  }
  if (zoomInBtn) zoomInBtn.disabled = cameraZoom <= min;
  if (zoomOutBtn) zoomOutBtn.disabled = cameraZoom >= max;
}
function resetCameraView() { setCameraZoom(1, false); world?.resetView?.(); }
function selectRoom(id) {
  room = id; world?.focus(id === 'all' ? null : { kind: 'room', id }); setCameraZoom(1, false);
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-room]'))) {
    const selected = b.dataset.room === id;
    b.classList.toggle('selected', selected);
    b.setAttribute('aria-pressed', String(selected));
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
    b.classList.toggle('selected', b.dataset.kind === deviceKind);
    b.setAttribute('aria-pressed', String(b.dataset.kind === deviceKind));
  }
  $('#device-count').textContent = String(lights.length + acs.length);
  $('#all-off').hidden = deviceKind !== 'lights';
  if (!lights.length && !acs.length) list.append(el('p', 'empty', 'No devices in this category. Try another room or import an updated floor plan.'));
  for (const d of acs) {
    const card = el('section', 'climate-card');
    const top = el('div', 'climate-top');
    const title = el('div', 'device-title'); const name = el('h3', '', d.name); title.append(el('span', 'device-room', roomName(d.room)), name);
    const power = button('Air conditioner power', 'Power', () => command({ kind: 'acPower', id: d.id, on: !store.state.acs[d.id].on }), 'power icon-button');
    top.append(title, power);
    const dial = el('div', 'climate-dial');
    const minus = button('Lower temperature', 'Minus', () => { const n = store.state.acs[d.id].target; if (n > d.min) command({ kind: 'acTarget', id: d.id, target: n - 1 }); }, 'step icon-button');
    const target = el('div', 'temperature');
    const plus = button('Raise temperature', 'Plus', () => { const n = store.state.acs[d.id].target; if (n < d.max) command({ kind: 'acTarget', id: d.id, target: n + 1 }); }, 'step icon-button');
    dial.append(minus, target, plus);
    const info = el('div', 'climate-info'); const mode = el('span'); const current = el('span'); info.append(mode, current);
    card.append(top, dial, info); list.append(card); acNodes.set(d.id, { card, power, name, target, mode, current, minus, plus });
  }
  for (const d of lights) {
    const b = el('button', 'light-row'); b.type = 'button';
    const lamp = el('span', 'light-icon'); lamp.append(icon('Lightbulb'));
    const title = el('span', 'light-title'); const name = el('strong', '', d.name); const detail = el('small'); title.append(name, detail);
    const toggle = el('span', 'toggle'); toggle.append(el('i'));
    b.append(lamp, title, toggle);
    lightRowDetach.push(attachLightRowInput(b, {
      onToggle: () => command({ kind: 'light', id: d.id, on: !store.state.lights[d.id].on }),
      onLongPress: () => modals.openLightModal(d),
    }));
    // On small TV chips the 3D lamp highlight would redraw the model on every move; keep focus instant there.
    b.onfocus = () => { const u = world?.lights.get(d.id); if (u && RES === 1) { u.hoverGoal = 1; world.setRunning(true); } };
    b.onblur = () => { const u = world?.lights.get(d.id); if (u && RES === 1) { u.hoverGoal = 0; world.setRunning(true); } };
    list.append(b); lightNodes.set(d.id, { b, detail, name, lamp });
  }
}
function update() {
  if (!config || !$('#status')) return;
  const on = Object.values(store.state.lights).filter(s => s.on).length;
  if (bundle?.connection) {
    $('#status').textContent = bundle.connection.label;
    const settings = bundle.connection.connected || bundle.connection.reconnecting;
    const control = $('.sync-button');
    const label = settings ? 'Settings' : 'Sync & connect';
    if (control.getAttribute('aria-label') !== label) {
      control.setAttribute('aria-label', label);
      control.replaceChildren(icon(settings ? 'Settings2' : 'Smartphone'), el('span', '', label));
    }
  } else {
    $('#status').textContent = 'Demo · no real devices';
  }
  $('#status').classList.toggle('offline', !online);
  const acOn = Object.values(store.state.acs).filter(s => s.on).length;
  const sceneName = config.scenes.find(s => s.id === store.state.scene)?.name;
  const parts = [on ? `${on} of ${config.lights.length} lights on` : 'All lights off'];
  if (config.acs.length) parts.push(acOn ? `${acOn} AC running` : 'Climate off');
  if (sceneName) parts.push(sceneName);
  $('#summary').textContent = parts.join('  ·  ');
  for (const [id, n] of lightNodes) {
    const s = store.state.lights[id]; if (!s) continue;
    n.b.classList.toggle('on', s.on); n.b.setAttribute('aria-pressed', String(s.on));
    const device = config.lights.find(d => d.id === id);
    const name = s.displayName || device.name;
    n.name.textContent = name;
    n.b.setAttribute('aria-label', `${name}, ${s.on ? 'on' : 'off'}`);
    n.detail.textContent = (room === 'all' ? roomName(device.room) + ' · ' : '') + (s.on ? 'On' : 'Off');
    const status = deviceStatus(s);
    if (status) n.detail.textContent += ' · ' + status;
    n.b.disabled = !s.controlEnabled;
  }
  for (const [id, n] of acNodes) {
    const s = store.state.acs[id]; if (!s) continue;
    const d = config.acs.find(d => d.id === id);
    n.name.textContent = s.displayName || d.name;
    n.card.classList.toggle('on', s.on); n.power.setAttribute('aria-pressed', String(s.on));
    n.target.replaceChildren(document.createTextNode(s.target), el('span', '', '°'));
    n.mode.textContent = s.on ? modes[s.mode] || s.mode : 'Off';
    n.current.textContent = Number.isFinite(s.roomTemp) ? `${Math.round(s.roomTemp * 10) / 10}° in room` : 'No sensor';
    const status = deviceStatus(s);
    if (status) n.mode.textContent += ' · ' + status;
    const disabled = !s.controlEnabled;
    n.power.disabled = disabled; n.minus.disabled = disabled || s.target <= d.min; n.plus.disabled = disabled || s.target >= d.max;
  }
  for (const [id, b] of sceneNodes) { b.classList.toggle('active', id === store.state.scene); b.setAttribute('aria-pressed', String(id === store.state.scene)); b.disabled = false; }
  modals.syncActiveLight(store.state.lights);
  $('#all-off').disabled = false;
}
function sceneIcon(s) { return ({ sun: 'Sun', sofa: 'Sofa', film: 'Film', moon: 'Moon', door: 'DoorOpen' })[s.icon] || 'Sun'; }
function render() {
  app.replaceChildren(); sceneNodes.clear();
  const header = el('header');
  const brand = el('div', 'brand'); const logo = el('span', 'logo'); logo.append(icon('House', 28));
  const brandText = el('div'); brandText.append(el('strong', '', 'House Control')); brand.append(logo, brandText);
  const tabs = el('nav', 'rooms'); tabs.setAttribute('aria-label', 'Rooms');
  for (const r of [{ id: 'all', name: 'Whole home' }, ...config.rooms]) {
    const b = button(r.name, null, () => selectRoom(r.id), 'room-tab'); b.dataset.room = r.id; b.classList.toggle('selected', r.id === room); b.setAttribute('aria-pressed', String(r.id === room)); tabs.append(b);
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
  caption.append(title, summary, status);
  const canvas = el('canvas'); canvas.id = 'world'; canvas.setAttribute('aria-label', 'Interactive 3D home model');
  const stageControls = el('div', 'stage-controls');
  const orbit = button('Explore in 3D', 'Rotate3d', () => setOrbiting(!orbiting, true), 'orbit-button'); orbit.id = 'orbit'; orbit.setAttribute('aria-expanded', 'false');
  cameraBar = el('div', 'camera-controls'); cameraBar.setAttribute('role', 'group'); cameraBar.setAttribute('aria-label', '3D camera controls'); cameraBar.hidden = true;
  /** @type {[string, string, () => void][]} */
  const camDefs = [
    ['Rotate left', 'ChevronLeft', () => world?.orbit?.(-4, 0)],
    ['Rotate right', 'ChevronRight', () => world?.orbit?.(4, 0)],
    ['Tilt up', 'ChevronUp', () => world?.orbit?.(0, 3)],
    ['Tilt down', 'ChevronDown', () => world?.orbit?.(0, -3)],
    ['Zoom in', 'Plus', () => setCameraZoom(cameraZoom - 0.1)],
    ['Zoom out', 'Minus', () => setCameraZoom(cameraZoom + 0.1)],
    ['Reset view', 'RotateCcw', resetCameraView],
  ];
  const camButtons = camDefs.map(([label, name, action]) => {
    const b = el('button', 'camera-control-button'); b.type = 'button';
    b.setAttribute('aria-label', label); b.title = label; b.append(icon(name, 20)); b.onclick = action;
    return b;
  });
  [, , , , zoomInBtn, zoomOutBtn] = camButtons;
  cameraBar.append(...camButtons);
  orbiting = false; setCameraZoom(1, false);
  stageControls.append(orbit, cameraBar);
  stage.append(canvas, caption, stageControls);
  const aside = el('aside', 'controls'); const heading = el('div', 'controls-heading'); const count = el('span'); count.id = 'device-count'; heading.append(el('h2', '', 'Devices'), count);
  const off = button('Lights off', 'Power', () => command({ kind: room === 'all' ? 'allLights' : 'room', ...(room === 'all' ? {} : { id: room }), on: false }), 'all-off'); off.id = 'all-off';
  const filters = el('div', 'device-filters');
  for (const [kind, label, name] of [['lights', 'Lighting', 'Lightbulb'], ['acs', 'Climate', 'Snowflake']]) {
    const b = button(label, name, () => { deviceKind = kind; renderDevices(); update(); }, 'device-filter'); b.dataset.kind = kind; filters.append(b);
  }
  const list = el('div', 'device-list'); list.id = 'device-list'; aside.append(heading, filters, off, list);
  layout.append(stage, aside);
  const scenes = el('section', 'scenes'); const sceneTitle = el('div', 'scene-heading'); sceneTitle.append(el('h2', '', 'Scenes'));
  const sceneList = el('div', 'scene-list');
  for (const s of config.scenes) { const b = button(s.name, sceneIcon(s), () => command({ kind: 'scene', id: s.id }), 'scene-button'); sceneList.append(b); sceneNodes.set(s.id, b); }
  if (!config.scenes.length) sceneList.append(el('p', 'empty', 'No scenes in this floor plan. Add scenes in your floor-plan JSON.'));
  scenes.append(sceneTitle, sceneList);
  const toastNode = el('div', 'toast'); toastNode.id = 'toast'; toastNode.setAttribute('role', 'status');
  app.append(header, layout, scenes, toastNode);
  renderDevices(); update(); tickClock();
  try {
    world = createWorld(canvas, config, store, { background: 'transparent', resolution: () => RES, onHover() {}, onPick(t) { if (!t) return; if (t.kind === 'room') selectRoom(t.id); if (t.kind === 'light') command({ kind: 'light', id: t.id, on: !store.state.lights[t.id].on }); if (t.kind === 'ac') { const d = config.acs.find(d => d.id === t.id); deviceKind = 'acs'; selectRoom(d.room); acNodes.get(t.id)?.power.focus(); } } });
    syncAppearance(true); world.setInsets(70, 30); world.setRunning(true); world.intro();
    setTimeout(() => console.info('TV_RENDER_STATS', JSON.stringify(world?.stats())), 6000);
    resizeObserver?.disconnect(); resizeObserver = new ResizeObserver(() => world?.resize()); resizeObserver.observe(canvas);
  } catch (error) { stage.append(el('div', 'render-error', '3D is unavailable on this device. You can still use the controls on the right.')); console.error(error); }
  requestAnimationFrame(() => /** @type {HTMLElement | null} */ (tabs.querySelector('button'))?.focus({ preventScroll: true }));
  window.__houseTV = { get config() { return config; }, get state() { return store.state; }, get online() { return online; }, get world() { return world; }, command, selectRoom };
}
let appearanceMode = getAppearanceMode();
function syncAppearance(instant = false) { applyAppearance({ mode: appearanceMode, world, instant }); }
syncAppearance(true);
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => syncAppearance());
document.addEventListener('visibilitychange', () => { world?.setRunning(!document.hidden); if (!document.hidden) syncAppearance(); });
function tickClock() { if ($('#clock')) $('#clock').textContent = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
setInterval(tickClock, 15000);
function setOrbiting(next, announce = false) {
  orbiting = Boolean(next);
  const orbitBtn = /** @type {HTMLElement | null} */ ($('#orbit'));
  const wasInControls = !orbiting && (cameraBar?.contains(document.activeElement) || !document.activeElement || document.activeElement === document.body);
  orbitBtn?.classList.toggle('active', orbiting);
  orbitBtn?.setAttribute('aria-expanded', String(orbiting));
  if (cameraBar) cameraBar.hidden = !orbiting;
  if (wasInControls) orbitBtn?.focus({ preventScroll: true });
  if (announce) toast(orbiting ? 'Use arrow keys, +/-/0, or on-screen controls · Back to finish' : 'Remote navigation');
}
async function rebootHome() { modals.closeModal(); world?.dispose(); config = null; room = 'all'; await boot(); }
const modals = createModalController({
  credentials, icon, button, roomName, appVersion, command, toast, rebootHome,
  getLightState: id => store.state.lights[id], getAppearanceMode: () => appearanceMode,
  onAppearanceChange(nextMode) { appearanceMode = setAppearanceMode(nextMode); syncAppearance(); },
});
attachNavigation({
  app, sceneNodes, selectRoom, closeModal: () => modals.closeModal(),
  get modal() { return modals.modal; }, get room() { return room; }, get deviceKind() { return deviceKind; },
  get orbiting() { return orbiting; }, set orbiting(value) { setOrbiting(value); }, get world() { return world; },
  zoomIn: () => setCameraZoom(cameraZoom - 0.1), zoomOut: () => setCameraZoom(cameraZoom + 0.1), resetView: resetCameraView,
  get cameraControlsEl() { return cameraBar; },
});
function showSetup(error) {
  app.replaceChildren();
  const box = el('div', 'setup');
  box.append(icon('House', 58), el('h1', '', 'House Control for webOS'), el('p', '', 'Could not load your home. Retry or open Settings to import a floor plan and connect Home Assistant.'), el('p', 'setup-error', error.message), button('Try again', 'RefreshCw', () => location.reload(), 'primary'));
  app.append(box);
  /** @type {HTMLElement | null} */ (box.querySelector('button'))?.focus();
}
async function boot() {
  try {
    const next = await api('/api/home');
    config = normalize(next.plan); bundle = next; online = Boolean(next.controlReady); store.state = next.state;
    render(); apply(next);
  } catch (error) { console.warn('TV_BOOT', error.message); showSetup(error); }
}
window.addEventListener('weboshomechange', async () => { const next = await api('/api/home'); if (config && next.revision === bundle?.revision) apply(next); });
boot().then(async () => {
  try {
    const saved = await credentials.load();
    if (saved) { await api('/api/webos/ha/connect', saved); apply(await api('/api/home')); }
  } catch { toast('Could not restore the Home Assistant connection. Open Settings.'); }
});
