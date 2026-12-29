// Compact light controls and the D-pad OK repeat guard for House Control for webOS.
// This module owns two TV-specific input behaviors so src/main.js stays small:
//   1. held OK/Space repeats are dropped on device buttons instead of spamming toggles;
//   2. a compact light modal body (brightness, color temperature and RGB when supported).
// It uses only the injected document and reads state through getState(), keeping the
// adapter and renderer out of the input path.

import { deviceStatus, el, isBackKey, setDisabled } from './webos-ui.js';

export const LONG_PRESS_MS = 450;

const DEVICE_CONTROL_SELECTOR = '.light-row, .light-adjust, .power, .step, .scene-button, #all-off';
const DEFAULT_CAPABILITIES = { brightness: false, temp: false, color: false, minTemp: 2200, maxTemp: 6500 };
const BRIGHTNESS_STEP = 0.1;
const BRIGHTNESS_MIN = 0.05;
const BRIGHTNESS_MAX = 1;
const TEMP_STEP = 300;

export const COLOR_SWATCHES = [
  { name: 'Warm', hex: '#ff9f43' },
  { name: 'Red', hex: '#ff4d4f' },
  { name: 'Rose', hex: '#ff6b9d' },
  { name: 'Purple', hex: '#a855f7' },
  { name: 'Blue', hex: '#3b82f6' },
  { name: 'Cyan', hex: '#06b6d4' },
  { name: 'Green', hex: '#22c55e' },
];

export const KELVIN_PRESETS = [2700, 3200, 4000, 5000, 6500];

/** @param {{ key?: string, keyCode?: number }} event */
const isEnterKey = (event) => event.key === 'Enter' || event.keyCode === 13;

/**
 * True when a repeated OK/Space keydown belongs to a device control button. Those repeats
 * must be dropped before they reach the button's click activation.
 * @param {{ repeat?: boolean, key?: string, keyCode?: number, target?: any }} [event]
 * @returns {boolean}
 */
export function shouldIgnoreDeviceRepeat(event) {
  if (!event?.repeat) return false;
  if (!isEnterKey(event) && event.key !== ' ') return false;
  const candidates = /** @type {Array<any>} */ ([event.target, globalThis.document?.activeElement]);
  return candidates.some(candidate => typeof candidate?.matches === 'function' && candidate.matches(DEVICE_CONTROL_SELECTOR));
}

/**
 * Attach D-pad OK and Magic Remote pointer handling to one device button.
 *
 * Held OK never repeat-toggles: repeats are ignored, a hold below the long-press
 * threshold toggles once on release, and a hold past the threshold opens the light
 * controls and suppresses the release toggle. A pointer long-press does the same and
 * swallows the trailing click.
 *
 * @param {any} button
 * @param {{
 *   onToggle?: () => void,
 *   onLongPress?: () => void,
 *   isOrbiting?: () => boolean,
 *   longPressMs?: number,
 *   setTimer?: (callback: () => void, ms: number) => any,
 *   clearTimer?: (handle: any) => void,
 * }} [options]
 * @returns {() => void} detach
 */
export function attachLightRowInput(button, options = {}) {
  const {
    onToggle = () => {},
    onLongPress = () => {},
    isOrbiting = () => false,
    longPressMs = LONG_PRESS_MS,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
  } = options;

  /** @type {any} */
  let holdTimer = null;
  /** @type {'key' | 'pointer' | null} */
  let holdSource = null;
  let longPressed = false;
  let suppressNextClick = false;

  const cancelHold = () => {
    if (holdTimer !== null) {
      clearTimer(holdTimer);
      holdTimer = null;
    }
    holdSource = null;
    longPressed = false;
  };

  /** @param {'key' | 'pointer'} source */
  const startHold = (source) => {
    cancelHold();
    holdSource = source;
    holdTimer = setTimer(() => {
      holdTimer = null;
      if (holdSource !== source) return;
      if (source === 'pointer') holdSource = null;
      if (button.disabled) return;
      if (source === 'pointer') suppressNextClick = true;
      else longPressed = true;
      onLongPress();
    }, longPressMs);
  };

  const onKeyDown = (event) => {
    if (isBackKey(event)) {
      cancelHold();
      return;
    }
    const enter = isEnterKey(event);
    const space = event.key === ' ';
    if (!enter && !space) return;
    if (enter && isOrbiting()) {
      cancelHold();
      return;
    }
    if (event.repeat || button.disabled) {
      event.preventDefault();
      return;
    }
    if (!enter) return; // Space activates through the native click on keyup.
    event.preventDefault();
    if (holdSource === 'key') return;
    startHold('key');
  };

  const onKeyUp = (event) => {
    if (!isEnterKey(event) || holdSource !== 'key') return;
    const wasLongPressed = longPressed;
    cancelHold();
    if (!wasLongPressed && !button.disabled) onToggle();
  };

  const onBlur = () => cancelHold();

  const onPointerDown = (event) => {
    if (event.isPrimary === false) return;
    if (event.button != null && event.button !== 0) return;
    if (button.disabled) return;
    startHold('pointer');
  };

  const onPointerEnd = () => {
    if (holdSource === 'pointer') cancelHold();
  };

  const onClick = () => {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    if (button.disabled) return;
    onToggle();
  };

  /** @type {Array<[string, (event: any) => void]>} */
  const listeners = [
    ['keydown', onKeyDown], ['keyup', onKeyUp], ['blur', onBlur],
    ['pointerdown', onPointerDown], ['pointerup', onPointerEnd],
    ['pointercancel', onPointerEnd], ['pointerleave', onPointerEnd],
    ['click', onClick],
  ];
  for (const [event, handler] of listeners) button.addEventListener(event, handler);

  return function detach() {
    cancelHold();
    suppressNextClick = false;
    for (const [event, handler] of listeners) button.removeEventListener(event, handler);
  };
}

/**
 * @param {Document} doc
 * @param {string} cls
 * @param {string} label
 * @returns {HTMLButtonElement}
 */
function lightButton(doc, cls, label) {
  const node = el('button', cls, undefined, doc);
  node.type = 'button';
  node.setAttribute('aria-label', label);
  return node;
}

/**
 * @param {any} state
 * @param {number} fallback
 * @returns {number}
 */
function tempOr(state, fallback) {
  return Number.isFinite(state.temp) ? state.temp : fallback;
}

/**
 * @typedef {object} LightPanelOptions
 * @property {{ id: string, name: string }} device
 * @property {() => any} getState
 * @property {string} [roomName]
 * @property {(action: any) => void} [onAction]
 * @property {() => void} [onClose]
 * @property {((name: string) => any) | null} [createIcon]
 * @property {Document} [document]
 */

/**
 * Build the light-controls modal body and a sync() helper that reconciles it with the
 * adapter state. The caller owns the backdrop, focus and commands.
 *
 * @param {LightPanelOptions} [options]
 * @returns {{ panel: HTMLElement, sync: (next?: any) => void }}
 */
export function createLightControlsPanel(options = /** @type {LightPanelOptions} */ ({})) {
  const {
    device,
    getState,
    roomName = '',
    onAction = () => {},
    onClose = () => {},
    createIcon = null,
    document: doc = globalThis.document,
  } = options;

  const readState = () => {
    const state = typeof getState === 'function' ? getState() : null;
    return state && typeof state === 'object' ? state : {};
  };

  const initial = readState();
  const caps = initial?.capabilities || DEFAULT_CAPABILITIES;

  const panel = /** @type {HTMLElement} */ (doc.createElement('section'));
  panel.className = 'sync-panel light-modal';

  const addIcon = (button, name) => {
    if (!createIcon) return;
    const node = createIcon(name);
    if (node) button.append(node);
  };

  const header = el('div', 'light-modal-header', undefined, doc);
  const back = lightButton(doc, 'back-button', 'Back');
  addIcon(back, 'ArrowLeft');
  back.append(el('span', '', 'Back', doc));
  back.addEventListener('click', () => onClose());

  const heading = el('div', 'light-modal-heading', undefined, doc);
  const title = el('h2', 'light-modal-title', undefined, doc);
  const subtitle = el('p', 'sync-description light-modal-subtitle', undefined, doc);
  heading.append(title, subtitle);

  const power = lightButton(doc, 'power light-power', 'Off, toggle power');
  addIcon(power, 'Power');
  const powerLabel = el('span', 'light-power-label', undefined, doc);
  power.append(powerLabel);
  power.addEventListener('click', () => onAction({ kind: 'light', id: device.id, on: !readState().on }));

  header.append(back, heading, power);
  panel.append(header);
  const actions = [power];

  /**
   * Build one stepper + preset control section and return its state sync callback.
   * @param {{ cls: string, title: string, subject: string, presets: number[], format: (v: number) => string, readValue: (s: any) => number, onStep: (dir: -1 | 1) => void, onSelect: (v: number) => void }} cfg
   * @returns {(state: any) => void}
   */
  const createStepperSection = ({ cls, title: headingText, subject, presets: values, format, readValue, onStep, onSelect }) => {
    const section = el('div', `light-section ${cls}`, undefined, doc);
    section.append(el('h3', 'light-section-title', headingText, doc));
    const controls = el('div', 'light-control', undefined, doc);
    const minus = lightButton(doc, 'step light-step', `Decrease ${subject}`);
    minus.append(el('span', 'step-sign', '-', doc));
    const readout = el('span', 'light-readout', undefined, doc);
    readout.setAttribute('role', 'status');
    readout.setAttribute('aria-live', 'polite');
    readout.setAttribute('aria-atomic', 'true');
    const plus = lightButton(doc, 'step light-step', `Increase ${subject}`);
    plus.append(el('span', 'step-sign', '+', doc));
    minus.addEventListener('click', () => onStep(-1));
    plus.addEventListener('click', () => onStep(1));
    controls.append(minus, readout, plus);
    actions.push(minus, plus);

    const presets = el('div', 'light-presets', undefined, doc);
    const presetButtons = [];
    for (const value of values) {
      const text = format(value);
      const preset = lightButton(doc, 'light-preset', `Set ${subject} ${text}`);
      preset.setAttribute('data-value', String(value));
      preset.append(el('span', '', text, doc));
      preset.addEventListener('click', () => onSelect(value));
      presets.append(preset);
      presetButtons.push(preset);
      actions.push(preset);
    }

    section.append(controls, presets);
    panel.append(section);

    return (state) => {
      const text = format(readValue(state));
      if (readout.textContent !== text) readout.textContent = text;
      for (const preset of presetButtons) {
        preset.setAttribute('aria-pressed', String(text === format(Number(preset.dataset.value))));
      }
    };
  };

  /** @type {Array<(state: any) => void>} */
  const syncSections = [];
  if (caps.brightness) {
    const readBrightness = (state) => (Number.isFinite(state.brightness) ? state.brightness : 0.75);
    syncSections.push(createStepperSection({
      cls: 'light-brightness',
      title: 'Brightness',
      subject: 'brightness',
      presets: [0.25, 0.5, 0.75, 1],
      format: value => `${Math.round(value * 100)}%`,
      readValue: readBrightness,
      onStep: (direction) => {
        const next = Math.min(BRIGHTNESS_MAX, Math.max(BRIGHTNESS_MIN, Math.round((readBrightness(readState()) + direction * BRIGHTNESS_STEP) * 100) / 100));
        onAction({ kind: 'lightSet', id: device.id, on: true, brightness: next });
      },
      onSelect: value => onAction({ kind: 'lightSet', id: device.id, on: true, brightness: value }),
    }));
  }

  if (caps.temp) {
    const minTemp = Number.isFinite(caps.minTemp) ? caps.minTemp : DEFAULT_CAPABILITIES.minTemp;
    const maxTemp = Number.isFinite(caps.maxTemp) ? caps.maxTemp : DEFAULT_CAPABILITIES.maxTemp;
    const low = Math.min(minTemp, maxTemp);
    const high = Math.max(minTemp, maxTemp);
    const tempFallback = Math.round((low + high) / 2);
    const standard = KELVIN_PRESETS.filter(kelvin => kelvin >= low && kelvin <= high);
    const values = standard.length ? standard : [...new Set([low, tempFallback, high])];
    syncSections.push(createStepperSection({
      cls: 'light-temp',
      title: 'Color temperature',
      subject: 'color temperature',
      presets: values,
      format: value => `${Math.round(value)}K`,
      readValue: state => tempOr(state, tempFallback),
      onStep: (direction) => {
        const next = Math.min(high, Math.max(low, Math.round(tempOr(readState(), tempFallback) + direction * TEMP_STEP)));
        onAction({ kind: 'lightSet', id: device.id, on: true, temp: next, color: null });
      },
      onSelect: value => onAction({ kind: 'lightSet', id: device.id, on: true, temp: value, color: null }),
    }));
  }

  const swatches = [];
  if (caps.color) {
    const section = el('div', 'light-section light-color', undefined, doc);
    section.append(el('h3', 'light-section-title', 'Color', doc));
    const row = el('div', 'color-swatches', undefined, doc);
    for (const swatch of COLOR_SWATCHES) {
      const button = lightButton(doc, 'color-swatch', swatch.name);
      button.setAttribute('data-color', swatch.hex);
      button.setAttribute('aria-pressed', 'false');
      const dot = el('span', 'color-dot', undefined, doc);
      dot.style.backgroundColor = swatch.hex;
      button.append(dot);
      button.addEventListener('click', () => onAction({ kind: 'lightSet', id: device.id, on: true, color: swatch.hex }));
      row.append(button);
      swatches.push(button);
      actions.push(button);
    }
    section.append(row);
    panel.append(section);
  }

  if (!caps.brightness && !caps.temp && !caps.color) {
    panel.append(el('p', 'sync-note', 'This light supports on/off only.', doc));
  }

  const sync = (next) => {
    const state = next === undefined ? readState() : (next ?? {});
    title.textContent = state.displayName || device.name || '';
    const on = Boolean(state.on);
    const powerText = state.on === null ? 'Unknown' : on ? 'On' : 'Off';
    subtitle.textContent = [roomName, powerText, deviceStatus(state)].filter(Boolean).join(' · ');

    if (state.on === null) power.removeAttribute('aria-pressed');
    else power.setAttribute('aria-pressed', String(on));
    power.setAttribute('aria-label', `${powerText}, toggle power`);
    powerLabel.textContent = powerText;
    power.classList.toggle('on', on);

    for (const syncSection of syncSections) syncSection(state);

    const color = typeof state.color === 'string' ? state.color.toLowerCase() : '';
    for (const swatch of swatches) {
      swatch.setAttribute('aria-pressed', String(color === swatch.dataset.color.toLowerCase()));
    }

    const disabled = !state.controlEnabled;
    for (const button of actions) setDisabled(button, disabled, [back]);
  };

  sync();
  return { panel, sync };
}
