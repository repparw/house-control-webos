import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMERA_DEFAULT_ZOOM,
  CAMERA_ORBIT_STEP_X,
  CAMERA_ORBIT_STEP_Y,
  CAMERA_ZOOM_STEP,
  createCameraControls,
} from '../src/webos-camera-controls.js';
import { TV_RENDERER_OPTIONS } from '../src/vendor/three/tv.js';

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentElement = null;
    this.attributes = new Map();
    this.dataset = {};
    this.listeners = new Map();
    this.textContent = '';
    this.hidden = false;
    this.disabled = false;
    this.type = '';
    this.className = '';
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  append(...children) {
    for (const child of children) {
      child.parentElement = this;
      this.children.push(child);
    }
  }

  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  click() {
    if (this.disabled) return;
    for (const listener of this.listeners.get('click') ?? []) listener();
  }
}

class FakeDocument {
  createElement(tagName) {
    return new FakeElement(tagName, this);
  }
}

test('camera controls render seven single-pointer buttons in a hidden group', () => {
  const controls = createCameraControls({ document: new FakeDocument() });

  assert.equal(controls.element.getAttribute('role'), 'group');
  assert.equal(controls.element.getAttribute('aria-label'), '3D camera controls');
  assert.equal(controls.element.hidden, true);
  assert.equal(controls.element.children.length, 7);
  assert.deepEqual(
    controls.element.children.map(btn => btn.getAttribute('aria-label')),
    ['Rotate left', 'Rotate right', 'Tilt up', 'Tilt down', 'Zoom in', 'Zoom out', 'Reset view'],
  );
  assert.equal(controls.getZoom(), CAMERA_DEFAULT_ZOOM);
  assert.equal(controls.buttons.zoomIn.disabled, false);
  assert.equal(controls.buttons.zoomOut.disabled, false);

  controls.setOpen(true);
  assert.equal(controls.element.hidden, false);
  controls.setOpen(false);
  assert.equal(controls.element.hidden, true);
});

test('orbit buttons call world.orbit with expected step deltas', () => {
  const calls = [];
  const world = {
    orbit(dx, dy) {
      calls.push([dx, dy]);
    },
  };
  const controls = createCameraControls({ world, document: new FakeDocument() });

  controls.buttons.rotateLeft.click();
  controls.buttons.rotateRight.click();
  controls.buttons.tiltUp.click();
  controls.buttons.tiltDown.click();

  assert.deepEqual(calls, [
    [-CAMERA_ORBIT_STEP_X, 0],
    [CAMERA_ORBIT_STEP_X, 0],
    [0, CAMERA_ORBIT_STEP_Y],
    [0, -CAMERA_ORBIT_STEP_Y],
  ]);
});

test('zoom buttons clamp across TV_RENDERER_OPTIONS.zoomRange and disable at boundaries', () => {
  const zooms = [];
  const world = {
    setZoom(z) {
      zooms.push(z);
    },
  };
  const controls = createCameraControls({ world, document: new FakeDocument() });
  const [minZoom, maxZoom] = TV_RENDERER_OPTIONS.zoomRange;

  assert.equal(minZoom, 0.55);
  assert.equal(maxZoom, 1.2);
  assert.equal(CAMERA_ZOOM_STEP, 0.1);

  // Zoom in from 1.0 -> 0.9 -> 0.8 -> 0.7 -> 0.6 -> 0.55 (clamped)
  for (let i = 0; i < 8; i++) controls.buttons.zoomIn.click();
  assert.equal(controls.getZoom(), minZoom);
  assert.equal(controls.buttons.zoomIn.disabled, true);
  assert.equal(controls.buttons.zoomOut.disabled, false);
  assert.deepEqual(zooms, [0.9, 0.8, 0.7, 0.6, 0.55]);

  // Zoom out from 0.55 -> 0.65 -> ... -> 1.15 -> 1.2 (clamped)
  zooms.length = 0;
  for (let i = 0; i < 10; i++) controls.buttons.zoomOut.click();
  assert.equal(controls.getZoom(), maxZoom);
  assert.equal(controls.buttons.zoomIn.disabled, false);
  assert.equal(controls.buttons.zoomOut.disabled, true);
  assert.deepEqual(zooms, [0.65, 0.75, 0.85, 0.95, 1.05, 1.15, 1.2]);
});

test('reset view resets zoom, re-enables buttons, and calls world.resetView', () => {
  let resetCalls = 0;
  const world = {
    setZoom() {},
    resetView() {
      resetCalls += 1;
    },
  };
  const controls = createCameraControls({ world, document: new FakeDocument() });

  for (let i = 0; i < 6; i++) controls.zoomIn();
  assert.equal(controls.buttons.zoomIn.disabled, true);

  controls.buttons.reset.click();
  assert.equal(resetCalls, 1);
  assert.equal(controls.getZoom(), 1);
  assert.equal(controls.buttons.zoomIn.disabled, false);
  assert.equal(controls.buttons.zoomOut.disabled, false);
});

test('resetZoom resets tracked zoom without calling world.resetView', () => {
  let resetCalls = 0;
  const world = {
    setZoom() {},
    resetView() {
      resetCalls += 1;
    },
  };
  const controls = createCameraControls({ world, document: new FakeDocument() });

  for (let i = 0; i < 3; i++) controls.zoomOut();
  assert.equal(controls.getZoom(), 1.2);
  assert.equal(controls.buttons.zoomOut.disabled, true);

  controls.resetZoom();
  assert.equal(resetCalls, 0);
  assert.equal(controls.getZoom(), 1);
  assert.equal(controls.buttons.zoomOut.disabled, false);
});

test('controls stay safe when world is null', () => {
  const controls = createCameraControls({ getWorld: () => null, document: new FakeDocument() });

  assert.doesNotThrow(() => {
    controls.buttons.rotateLeft.click();
    controls.buttons.rotateRight.click();
    controls.buttons.tiltUp.click();
    controls.buttons.tiltDown.click();
    controls.buttons.zoomIn.click();
    controls.buttons.zoomOut.click();
    controls.buttons.reset.click();
  });
  assert.equal(controls.getZoom(), 1);
});
