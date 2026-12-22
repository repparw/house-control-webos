import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachNavigation, stepZoom } from '../src/webos-nav.js';
import { TV_RENDERER_OPTIONS } from '../src/vendor/three/tv.js';

test('stepZoom steps cleanly and clamps to TV_RENDERER_OPTIONS.zoomRange', () => {
  const range = TV_RENDERER_OPTIONS.zoomRange;
  let zoom = 1;
  const inSteps = [];
  for (let i = 0; i < 6; i++) inSteps.push(zoom = stepZoom(zoom, -0.1, range));
  assert.deepEqual(inSteps, [0.9, 0.8, 0.7, 0.6, 0.55, 0.55]);

  const outSteps = [];
  for (let i = 0; i < 8; i++) outSteps.push(zoom = stepZoom(zoom, 0.1, range));
  assert.deepEqual(outSteps, [0.65, 0.75, 0.85, 0.95, 1.05, 1.15, 1.2, 1.2]);
});

test('attachNavigation routes orbit, zoom, reset, and Enter/Escape keys while orbiting', () => {
  let onKeyDown;
  const doc = {
    activeElement: null,
    addEventListener: (_type, fn) => { onKeyDown = fn; },
    removeEventListener() {},
    querySelector: () => null,
  };
  const calls = [];
  const state = {
    app: /** @type {any} */ ({ querySelectorAll: () => [] }),
    sceneNodes: new Map(),
    modal: null,
    room: 'all',
    deviceKind: 'lights',
    orbiting: true,
    world: { orbit: (dx, dy) => calls.push(['orbit', dx, dy]) },
    zoomIn: () => calls.push(['zoomIn']),
    zoomOut: () => calls.push(['zoomOut']),
    resetView: () => calls.push(['resetView']),
    closeModal() {},
    selectRoom() {},
  };

  const nav = attachNavigation(state, { document: /** @type {any} */ (doc), window: /** @type {any} */ ({ close() {} }) });
  const press = key => {
    let prevented = false;
    onKeyDown({ key, preventDefault() { prevented = true; } });
    return prevented;
  };

  for (const key of ['ArrowLeft', 'ArrowUp', '+', '=', '-', '_', '0']) assert.equal(press(key), true);
  assert.deepEqual(calls, [['orbit', -4, 0], ['orbit', 0, 3], ['zoomIn'], ['zoomIn'], ['zoomOut'], ['zoomOut'], ['resetView']]);

  assert.equal(press('Enter'), true);
  assert.equal(state.orbiting, false);

  state.orbiting = true;
  assert.equal(press('Escape'), true);
  assert.equal(state.orbiting, false);
  nav.detach();
});

test('attachNavigation yields Enter to focused buttons while orbiting and exits on #orbit or non-interactive focus', () => {
  let onKeyDown;
  const body = { tagName: 'BODY' };
  const documentElement = { tagName: 'HTML' };
  const doc = {
    activeElement: null,
    body,
    documentElement,
    addEventListener: (_type, fn) => { onKeyDown = fn; },
    removeEventListener() {},
    querySelector: () => null,
  };
  const state = {
    app: /** @type {any} */ ({ querySelectorAll: () => [] }),
    sceneNodes: new Map(),
    modal: null,
    room: 'all',
    deviceKind: 'lights',
    orbiting: true,
    world: { orbit() {} },
    closeModal() {},
    selectRoom() {},
  };

  const nav = attachNavigation(state, { document: /** @type {any} */ (doc), window: /** @type {any} */ ({ close() {} }) });
  const pressEnter = () => {
    let prevented = false;
    onKeyDown({ key: 'Enter', preventDefault() { prevented = true; } });
    return prevented;
  };

  // Focused interactive controls other than #orbit keep native Enter activation.
  for (const active of [
    { id: 'all-off', matches: sel => sel === '#all-off' },
    { id: '', matches: sel => sel === '.camera-button' },
    { id: 'all-off' },
  ]) {
    state.orbiting = true;
    doc.activeElement = active;
    assert.equal(pressEnter(), false);
    assert.equal(state.orbiting, true);
  }

  // #orbit, document.body, document.documentElement, and null still exit 3D mode on Enter.
  for (const active of [
    { id: 'orbit' },
    { id: '', matches: sel => sel === '#orbit' },
    body,
    documentElement,
    null,
  ]) {
    state.orbiting = true;
    doc.activeElement = active;
    assert.equal(pressEnter(), true);
    assert.equal(state.orbiting, false);
  }
  nav.detach();
});

test('attachNavigation notifies orbiting setter on Enter, Escape, BrowserBack, and webOS Back (461)', () => {
  let onKeyDown;
  const doc = {
    activeElement: null,
    addEventListener: (_type, fn) => { onKeyDown = fn; },
    removeEventListener() {},
    querySelector: () => null,
  };
  let orbiting = false;
  const transitions = [];
  const state = {
    app: /** @type {any} */ ({ querySelectorAll: () => [] }),
    sceneNodes: new Map(),
    modal: null,
    room: 'all',
    deviceKind: 'lights',
    get orbiting() { return orbiting; },
    set orbiting(value) { orbiting = value; transitions.push(value); },
    world: { orbit() {} },
    closeModal() {},
    selectRoom() {},
  };

  const nav = attachNavigation(state, { document: /** @type {any} */ (doc), window: /** @type {any} */ ({ close() {} }) });
  for (const event of [{ key: 'Enter' }, { key: 'Escape' }, { key: 'BrowserBack' }, { key: 'Unidentified', keyCode: 461 }]) {
    orbiting = true;
    let prevented = false;
    onKeyDown({ ...event, preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(orbiting, false);
  }
  assert.deepEqual(transitions, [false, false, false, false]);
  nav.detach();
});
