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
  const button = {};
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
    cameraControlsEl: /** @type {any} */ ({ contains: node => node === button }),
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

  // Enter on a focused camera button is not intercepted; Enter elsewhere exits orbiting.
  doc.activeElement = button;
  assert.equal(press('Enter'), false);
  assert.equal(state.orbiting, true);

  doc.activeElement = null;
  assert.equal(press('Enter'), true);
  assert.equal(state.orbiting, false);

  state.orbiting = true;
  assert.equal(press('Escape'), true);
  assert.equal(state.orbiting, false);
  nav.detach();
});
