// Shared DOM, device status, and webOS remote back-key helpers used across
// src/main.js, src/webos-modals.js, src/webos-nav.js, and src/webos-light-modal.js.

/** @type {Readonly<Record<string, string>>} */
const STATUS_LABELS = Object.freeze({
  stale: 'Last known',
  unavailable: 'Unavailable',
  disconnected: 'Offline',
  unsupported: 'Unsupported',
  invalid: 'Invalid entity',
});

/**
 * Create a DOM element with optional className and textContent.
 * Accepts an optional document so modules remain testable in Node without JSDOM.
 *
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {string} [cls]
 * @param {string | null} [text]
 * @param {Document} [doc]
 * @returns {HTMLElementTagNameMap[K]}
 */
export function el(tag, cls, text, doc = globalThis.document) {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

/**
 * Map a device state to its abnormal/actionable status badge text, or ''.
 *
 * @param {{ on?: boolean | null, pending?: boolean, error?: string | null, status?: string } | null | undefined} state
 * @returns {string}
 */
export function deviceStatus(state) {
  if (!state) return '';
  if (state.pending) return 'Pending';
  if (state.error) return state.error;
  if (state.status === 'stale' && state.on === null) return 'Offline';
  return (state.status && STATUS_LABELS[state.status]) || '';
}

/**
 * True when a keyboard event represents the webOS Back key or Escape.
 *
 * @param {{ key?: string, keyCode?: number } | null | undefined} event
 * @returns {boolean}
 */
export function isBackKey(event) {
  return Boolean(event && (event.key === 'Escape' || event.key === 'BrowserBack' || event.keyCode === 461));
}

/** @param {{ key?: string, keyCode?: number } | null | undefined} event */
const isActivationKey = (event) => Boolean(event && (event.key === 'Enter' || event.keyCode === 13 || event.key === ' '));

/** @type {WeakMap<HTMLElement, () => void>} */
const repeatGuards = new WeakMap();

/**
 * Guard a newly focus-transferred control against repeated Enter/Space activation
 * from a held key until key release, focus loss, or a fresh non-repeat keydown.
 *
 * @param {HTMLElement} target
 * @param {Document | null | undefined} doc
 */
function guardRepeatActivation(target, doc) {
  repeatGuards.get(target)?.();
  if (typeof target.addEventListener !== 'function') return;
  const disarm = () => {
    repeatGuards.delete(target);
    target.removeEventListener('keydown', onKeyDown);
    target.removeEventListener('keyup', onKeyUp);
    target.removeEventListener('blur', disarm);
    doc?.removeEventListener?.('keyup', onKeyUp, true);
  };
  /** @param {KeyboardEvent} event */
  const onKeyDown = (event) => {
    if (!isActivationKey(event)) return;
    if (event.repeat) {
      event.preventDefault();
      return;
    }
    disarm();
  };
  /** @param {KeyboardEvent} event */
  const onKeyUp = (event) => {
    if (isActivationKey(event)) disarm();
  };
  repeatGuards.set(target, disarm);
  target.addEventListener('keydown', onKeyDown);
  target.addEventListener('keyup', onKeyUp);
  target.addEventListener('blur', disarm);
  doc?.addEventListener?.('keyup', onKeyUp, true);
}

/**
 * Move focus from a currently focused control to the first connected, visible,
 * and enabled fallback candidate, guarding the recipient against held-key repeats.
 *
 * @param {HTMLElement} control
 * @param {Iterable<HTMLElement | null | undefined> | (() => Iterable<HTMLElement | null | undefined>)} [fallbacks]
 */
function transferFocus(control, fallbacks = []) {
  const doc = control.ownerDocument || globalThis.document;
  if (doc?.activeElement !== control) return;
  const list = typeof fallbacks === 'function' ? fallbacks() : fallbacks;
  for (const candidate of list) {
    if (!candidate || candidate === control || /** @type {any} */ (candidate).disabled || candidate.hidden) continue;
    if (candidate.isConnected === false || candidate.closest?.('[hidden],[inert]')) continue;
    const style = doc?.defaultView?.getComputedStyle?.(candidate);
    if (style && (style.display === 'none' || style.visibility === 'hidden')) continue;
    candidate.focus({ preventScroll: true });
    guardRepeatActivation(candidate, doc);
    break;
  }
}

/**
 * Toggle a control's disabled state, transferring focus to the first connected,
 * visible, and enabled fallback before disabling a focused control.
 *
 * @param {(HTMLElement & { disabled: boolean }) | null | undefined} control
 * @param {boolean} disabled
 * @param {Iterable<HTMLElement | null | undefined> | (() => Iterable<HTMLElement | null | undefined>)} [fallbacks]
 */
export function setDisabled(control, disabled, fallbacks = []) {
  if (!control) return;
  const next = Boolean(disabled);
  if (next) transferFocus(control, fallbacks);
  control.disabled = next;
}

/**
 * Toggle an element's hidden state, transferring focus to the first connected,
 * visible, and enabled fallback before hiding a focused control.
 *
 * @param {HTMLElement | null | undefined} control
 * @param {boolean} hidden
 * @param {Iterable<HTMLElement | null | undefined> | (() => Iterable<HTMLElement | null | undefined>)} [fallbacks]
 */
export function setHidden(control, hidden, fallbacks = []) {
  if (!control) return;
  const next = Boolean(hidden);
  if (next) transferFocus(control, fallbacks);
  control.hidden = next;
}
