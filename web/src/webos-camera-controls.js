// Single-pointer 3D camera controls (orbit, tilt, zoom, reset) for House Control for webOS.
// Provides a pointer- and keyboard-accessible alternative to canvas drag and pinch gestures
// when "Explore in 3D" mode is active.

import { TV_RENDERER_OPTIONS } from './vendor/three/tv.js';

export const CAMERA_ORBIT_STEP_X = 4;
export const CAMERA_ORBIT_STEP_Y = 3;
export const CAMERA_ZOOM_STEP = 0.1;
export const CAMERA_DEFAULT_ZOOM = 1;

/**
 * @typedef {object} CameraWorld
 * @property {(dx: number, dy?: number) => void} [orbit]
 * @property {(zoom: number) => void} [setZoom]
 * @property {() => void} [resetView]
 */

/**
 * @typedef {object} CameraControlsOptions
 * @property {CameraWorld | null} [world]
 * @property {() => CameraWorld | null | undefined} [getWorld]
 * @property {readonly [number, number]} [zoomRange]
 * @property {number} [orbitStepX]
 * @property {number} [orbitStepY]
 * @property {number} [zoomStep]
 * @property {((name: string) => Node | null) | null} [createIcon]
 * @property {Document | null} [document]
 */

/**
 * @typedef {object} CameraControlsController
 * @property {HTMLElement} element
 * @property {Readonly<Record<string, HTMLButtonElement>>} buttons
 * @property {(open: boolean) => void} setOpen
 * @property {() => number} getZoom
 * @property {(dx: number, dy?: number) => void} orbit
 * @property {() => number} zoomIn
 * @property {() => number} zoomOut
 * @property {() => number} resetView
 * @property {() => number} resetZoom
 */

/**
 * @param {number} value
 * @returns {number}
 */
function roundZoom(value) {
  return Math.round(value * 100) / 100;
}

/**
 * @param {CameraControlsOptions} [options]
 * @returns {CameraControlsController}
 */
export function createCameraControls(options = {}) {
  const {
    world = null,
    getWorld = null,
    zoomRange = TV_RENDERER_OPTIONS.zoomRange,
    orbitStepX = CAMERA_ORBIT_STEP_X,
    orbitStepY = CAMERA_ORBIT_STEP_Y,
    zoomStep = CAMERA_ZOOM_STEP,
    createIcon = null,
    document: doc = globalThis.document,
  } = options;

  if (!doc) throw new Error('Camera controls require a document.');

  const minZoom = roundZoom(Math.min(zoomRange[0], zoomRange[1]));
  const maxZoom = roundZoom(Math.max(zoomRange[0], zoomRange[1]));

  /** @param {number} value */
  const clampZoom = (value) => roundZoom(Math.min(maxZoom, Math.max(minZoom, value)));
  const resolveWorld = () => (typeof getWorld === 'function' ? getWorld() : world) || null;

  let zoom = clampZoom(CAMERA_DEFAULT_ZOOM);

  const element = doc.createElement('div');
  element.className = 'camera-controls';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', '3D camera controls');
  element.hidden = true;

  /**
   * @param {string} action
   * @param {string} label
   * @param {string} iconName
   * @param {string} fallbackText
   * @param {() => void} onClick
   * @returns {HTMLButtonElement}
   */
  function makeButton(action, label, iconName, fallbackText, onClick) {
    const btn = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
    btn.type = 'button';
    btn.className = 'camera-control-button';
    btn.dataset.cameraAction = action;
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    const glyph = createIcon ? createIcon(iconName) : null;
    if (glyph) {
      btn.append(glyph);
    } else {
      const span = doc.createElement('span');
      span.setAttribute('aria-hidden', 'true');
      span.textContent = fallbackText;
      btn.append(span);
    }
    btn.addEventListener('click', onClick);
    element.append(btn);
    return btn;
  }

  /** @param {number} dx @param {number} [dy] */
  function orbit(dx, dy = 0) {
    resolveWorld()?.orbit?.(dx, dy);
  }

  /** @param {number} next */
  function applyZoom(next) {
    const clamped = clampZoom(next);
    if (clamped !== zoom) {
      zoom = clamped;
      resolveWorld()?.setZoom?.(zoom);
    }
    syncZoomButtons();
    return zoom;
  }

  function zoomIn() {
    return applyZoom(zoom - zoomStep);
  }

  function zoomOut() {
    return applyZoom(zoom + zoomStep);
  }

  function resetZoom() {
    zoom = clampZoom(CAMERA_DEFAULT_ZOOM);
    syncZoomButtons();
    return zoom;
  }

  function resetView() {
    zoom = clampZoom(CAMERA_DEFAULT_ZOOM);
    resolveWorld()?.resetView?.();
    syncZoomButtons();
    return zoom;
  }

  const rotateLeft = makeButton('rotate-left', 'Rotate left', 'ChevronLeft', '←', () => orbit(-orbitStepX, 0));
  const rotateRight = makeButton('rotate-right', 'Rotate right', 'ChevronRight', '→', () => orbit(orbitStepX, 0));
  const tiltUp = makeButton('tilt-up', 'Tilt up', 'ChevronUp', '↑', () => orbit(0, orbitStepY));
  const tiltDown = makeButton('tilt-down', 'Tilt down', 'ChevronDown', '↓', () => orbit(0, -orbitStepY));
  const zoomInBtn = makeButton('zoom-in', 'Zoom in', 'Plus', '+', () => zoomIn());
  const zoomOutBtn = makeButton('zoom-out', 'Zoom out', 'Minus', '−', () => zoomOut());
  const resetBtn = makeButton('reset', 'Reset view', 'RotateCcw', '↺', () => resetView());

  function syncZoomButtons() {
    zoomInBtn.disabled = zoom <= minZoom;
    zoomOutBtn.disabled = zoom >= maxZoom;
  }

  syncZoomButtons();

  /** @param {boolean} open */
  function setOpen(open) {
    element.hidden = !open;
  }

  const buttons = Object.freeze({
    rotateLeft,
    rotateRight,
    tiltUp,
    tiltDown,
    zoomIn: zoomInBtn,
    zoomOut: zoomOutBtn,
    reset: resetBtn,
  });

  return {
    element,
    buttons,
    setOpen,
    getZoom: () => zoom,
    orbit,
    zoomIn,
    zoomOut,
    resetView,
    resetZoom,
  };
}
