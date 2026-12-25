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
 * @param {{ pending?: boolean, error?: string | null, status?: string } | null | undefined} state
 * @returns {string}
 */
export function deviceStatus(state) {
  if (!state) return '';
  if (state.pending) return 'Pending';
  if (state.error) return state.error;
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
  const doc = control.ownerDocument || globalThis.document;
  if (next && doc?.activeElement === control) {
    const list = typeof fallbacks === 'function' ? fallbacks() : fallbacks;
    for (const candidate of list) {
      if (!candidate || candidate === control || /** @type {any} */ (candidate).disabled || candidate.hidden) continue;
      if (candidate.isConnected === false || candidate.closest?.('[hidden],[inert]')) continue;
      const style = doc?.defaultView?.getComputedStyle?.(candidate);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) continue;
      candidate.focus({ preventScroll: true });
      break;
    }
  }
  control.disabled = next;
}
