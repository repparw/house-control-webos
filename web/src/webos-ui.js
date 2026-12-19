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

export const FOCUSABLE_SELECTOR =
  'a[href],area[href],button:not(:disabled),input:not(:disabled):not([type="hidden"]),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])';

/**
 * Return visible, enabled focusable descendants of root in DOM order.
 *
 * @param {ParentNode | null | undefined} root
 * @param {Document} [doc]
 * @returns {HTMLElement[]}
 */
export function getFocusableElements(root, doc = globalThis.document) {
  if (!root) return [];
  const view = doc?.defaultView;
  return /** @type {HTMLElement[]} */ ([...root.querySelectorAll(FOCUSABLE_SELECTOR)]).filter((node) => {
    if (/** @type {any} */ (node).disabled || node.hidden || node.closest?.('[hidden],[inert]')) return false;
    const style = view?.getComputedStyle?.(node);
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    const rect = node.getBoundingClientRect?.();
    return !rect || (rect.width > 0 && rect.height > 0);
  });
}
