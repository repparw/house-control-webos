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
  const stageControl = { closest: sel => (sel === '.stage-controls' ? {} : null) };
  const doc = {
    activeElement: stageControl,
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
  const press = (key, extra = {}) => {
    let prevented = false;
    onKeyDown({ key, ...extra, preventDefault() { prevented = true; } });
    return prevented;
  };

  for (const [key, extra] of [
    ['ArrowLeft', {}],
    ['ArrowUp', {}],
    ['+', { shiftKey: true }],
    ['=', {}],
    ['-', {}],
    ['_', { shiftKey: true }],
    ['0', {}],
  ]) {
    assert.equal(press(key, extra), true);
  }
  assert.deepEqual(calls, [['orbit', -4, 0], ['orbit', 0, 3], ['zoomIn'], ['zoomIn'], ['zoomOut'], ['zoomOut'], ['resetView']]);

  assert.equal(press('Enter'), true);
  assert.equal(state.orbiting, false);

  state.orbiting = true;
  assert.equal(press('Escape'), true);
  assert.equal(state.orbiting, false);
  nav.detach();
});

test('attachNavigation ignores 3D character shortcuts outside .stage-controls or with non-shift modifiers', () => {
  let onKeyDown;
  const stageControl = { closest: sel => (sel === '.stage-controls' ? {} : null) };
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
  const press = (key, extra = {}) => {
    let prevented = false;
    onKeyDown({ key, ...extra, preventDefault() { prevented = true; } });
    return prevented;
  };

  const keys = ['+', '=', '-', '_', '0'];

  // Focus outside .stage-controls: null, body (no closest), or another control.
  for (const active of [null, { tagName: 'BODY' }, { closest: () => null }]) {
    doc.activeElement = active;
    for (const key of keys) {
      assert.equal(press(key), false);
    }
  }

  // Non-shift modifiers, defaultPrevented, or IME composition while focused inside .stage-controls.
  doc.activeElement = stageControl;
  for (const extra of [
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { defaultPrevented: true },
    { isComposing: true },
    { keyCode: 229 },
  ]) {
    for (const key of keys) {
      assert.equal(press(key, extra), false);
    }
  }
  assert.deepEqual(calls, []);

  // Shift alone still allows + and _ while focused inside .stage-controls.
  assert.equal(press('+', { shiftKey: true }), true);
  assert.equal(press('_', { shiftKey: true }), true);
  assert.deepEqual(calls, [['zoomIn'], ['zoomOut']]);
  nav.detach();
});

test('attachNavigation yields Enter only to enabled camera toolbar buttons while orbiting and exits otherwise', () => {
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
  const press = (event) => {
    let prevented = false;
    onKeyDown({ ...event, preventDefault() { prevented = true; } });
    return prevented;
  };

  const enabledCameraButton = {
    id: '',
    disabled: false,
    matches: sel => sel === '#camera-controls .camera-button:not(:disabled)',
  };

  // Enabled camera toolbar buttons keep native Enter activation.
  state.orbiting = true;
  doc.activeElement = enabledCameraButton;
  assert.equal(press({ key: 'Enter' }), false);
  assert.equal(state.orbiting, true);

  // Back (461) and Escape still exit 3D mode when a camera toolbar button is focused.
  for (const event of [{ key: 'Unidentified', keyCode: 461 }, { key: 'Escape' }]) {
    state.orbiting = true;
    doc.activeElement = enabledCameraButton;
    assert.equal(press(event), true);
    assert.equal(state.orbiting, false);
  }

  // Disabled camera buttons, other controls (#all-off, #orbit), and non-interactive focus exit 3D mode on Enter.
  for (const active of [
    { id: '', disabled: true, matches: sel => sel === '#camera-controls .camera-button:not(:disabled)' },
    { id: '', disabled: true, matches: () => false },
    { id: 'all-off', disabled: false, matches: sel => sel === '#all-off' },
    { id: 'orbit', disabled: false, matches: sel => sel === '#orbit' },
    body,
    documentElement,
    null,
  ]) {
    state.orbiting = true;
    doc.activeElement = active;
    assert.equal(press({ key: 'Enter' }), true);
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
