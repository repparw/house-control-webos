// Shared modal lifecycle controller for House Control for webOS.
// Owns dialog container ARIA attributes, #app inertness, Tab/Shift+Tab focus
// trapping, modal-to-modal swaps, Back/Escape guards, and focus restoration.

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Check whether an element is currently visible, enabled, and eligible for focus.
 * Works both in browsers and in lightweight Node DOM stubs.
 *
 * @param {any} element
 * @param {Document | null} [doc]
 * @returns {boolean}
 */
export function isFocusableElement(element, doc = globalThis.document) {
  if (!element || element.disabled || element.hidden) return false;
  if (typeof element.getAttribute === 'function') {
    if (element.getAttribute('disabled') !== null) return false;
    if (element.getAttribute('tabindex') === '-1') return false;
  }
  if (typeof element.closest === 'function' && element.closest('[hidden], [inert]')) {
    return false;
  }
  // Check ancestor hidden/inert flags even in stubs without closest().
  for (let node = element.parentNode; node; node = node.parentNode) {
    if (node.hidden || node.inert) return false;
    if (typeof node.hasAttribute === 'function' && (node.hasAttribute('hidden') || node.hasAttribute('inert'))) {
      return false;
    }
  }
  const view = doc?.defaultView || globalThis;
  if (typeof view?.getComputedStyle === 'function') {
    try {
      const style = view.getComputedStyle(element);
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
    } catch {
      // Ignore stubbed environments where getComputedStyle rejects non-DOM nodes.
    }
  }
  if (typeof element.getBoundingClientRect === 'function') {
    const rect = element.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
  }
  return true;
}

/**
 * Return visible, enabled focusable descendants of root in DOM order (WCAG G59).
 *
 * @param {any} root
 * @param {Document | null} [doc]
 * @returns {HTMLElement[]}
 */
export function getFocusableElements(root, doc = globalThis.document) {
  if (!root || typeof root.querySelectorAll !== 'function') return [];
  const candidates = Array.from(root.querySelectorAll(FOCUSABLE_SELECTOR));
  return candidates.filter(element => isFocusableElement(element, doc));
}

/**
 * @param {any} container
 * @param {any} node
 * @returns {boolean}
 */
function containsNode(container, node) {
  if (!container || !node) return false;
  if (container === node) return true;
  if (typeof container.contains === 'function') return container.contains(node);
  for (let current = node.parentNode; current; current = current.parentNode) {
    if (current === container) return true;
  }
  return false;
}

/**
 * @param {any} element
 * @returns {boolean}
 */
function isConnectedNode(element) {
  if (!element) return false;
  if (typeof element.isConnected === 'boolean') return element.isConnected;
  return Boolean(element.parentNode);
}

/**
 * @param {any} element
 */
function focusElement(element) {
  if (!element || typeof element.focus !== 'function') return;
  try {
    element.focus({ preventScroll: true });
  } catch {
    element.focus();
  }
}

/**
 * @typedef {object} ModalOpenOptions
 * @property {HTMLElement} panel
 * @property {string} [backdropClass]
 * @property {HTMLElement | string | null} [labelledBy]
 * @property {string} [label]
 * @property {HTMLElement | string | null} [describedBy]
 * @property {HTMLElement | (() => HTMLElement | null) | null} [initialFocus]
 * @property {Element | null} [trigger]
 * @property {() => boolean} [canDismiss]
 * @property {() => void} [onBack]
 * @property {() => void} [onClose]
 */

/**
 * @typedef {object} ModalControllerOptions
 * @property {HTMLElement | null} app
 * @property {Document} [document]
 */

/**
 * Create a shared modal controller that manages open/swap/close transitions,
 * #app inertness, Tab/Shift+Tab trapping, ARIA attributes, and focus restoration.
 *
 * @param {ModalControllerOptions} options
 */
export function createModalController({ app, document: doc = globalThis.document }) {
  /** @type {HTMLElement | null} */
  let backdrop = null;
  /** @type {HTMLElement | null} */
  let activePanel = null;
  /** @type {any} */
  let savedTrigger = null;
  /** @type {() => boolean} */
  let canDismiss = () => true;
  /** @type {(() => void) | null} */
  let onBack = null;
  /** @type {(() => void) | null} */
  let onClose = null;
  let idCounter = 0;

  /**
   * @param {string} prefix
   * @returns {string}
   */
  function nextId(prefix) {
    idCounter += 1;
    return `${prefix}-${idCounter}`;
  }

  /**
   * @param {boolean} inert
   */
  function setAppInert(inert) {
    if (!app) return;
    app.inert = inert;
    if (inert) {
      app.setAttribute('inert', '');
      app.setAttribute('aria-hidden', 'true');
    } else {
      app.removeAttribute('inert');
      app.removeAttribute('aria-hidden');
    }
  }

  /**
   * @param {HTMLElement} container
   * @param {HTMLElement} panel
   * @param {ModalOpenOptions} options
   */
  function applyAria(container, panel, options) {
    let labelledById = '';
    if (typeof options.labelledBy === 'string' && options.labelledBy) {
      labelledById = options.labelledBy;
    } else {
      const heading = /** @type {HTMLElement | null} */ (
        (options.labelledBy && typeof options.labelledBy !== 'string' ? options.labelledBy : null)
        || panel.querySelector?.('h1, h2, h3')
        || null
      );
      if (heading) {
        if (!heading.id) heading.id = nextId('webos-modal-title');
        labelledById = heading.id;
      }
    }

    if (labelledById) {
      container.setAttribute('aria-labelledby', labelledById);
      container.removeAttribute('aria-label');
    } else {
      container.removeAttribute('aria-labelledby');
      if (options.label) container.setAttribute('aria-label', options.label);
      else container.removeAttribute('aria-label');
    }

    let describedById = '';
    if (typeof options.describedBy === 'string' && options.describedBy) {
      describedById = options.describedBy;
    } else if (options.describedBy && typeof options.describedBy !== 'string') {
      if (!options.describedBy.id) options.describedBy.id = nextId('webos-modal-description');
      describedById = options.describedBy.id;
    }

    if (describedById) container.setAttribute('aria-describedby', describedById);
    else container.removeAttribute('aria-describedby');
  }

  /**
   * @param {ModalOpenOptions} options
   */
  function moveInitialFocus(options) {
    const requested = typeof options.initialFocus === 'function'
      ? options.initialFocus()
      : options.initialFocus;
    if (requested && isFocusableElement(requested, doc)) {
      focusElement(requested);
      return;
    }
    const list = getFocusableElements(backdrop, doc);
    if (list.length) {
      focusElement(list[0]);
      return;
    }
    const fallback = activePanel || backdrop;
    if (fallback) {
      if (fallback.getAttribute?.('tabindex') === null) fallback.tabIndex = -1;
      focusElement(fallback);
    }
  }

  /**
   * @param {KeyboardEvent} event
   */
  function handleKeyDown(event) {
    if (!backdrop || event.key !== 'Tab') return;
    const list = getFocusableElements(backdrop, doc);
    event.preventDefault();
    if (!list.length) {
      const fallback = activePanel || backdrop;
      if (fallback) {
        if (fallback.getAttribute?.('tabindex') === null) fallback.tabIndex = -1;
        focusElement(fallback);
      }
      return;
    }
    const active = doc.activeElement;
    const index = list.indexOf(/** @type {HTMLElement} */ (active));
    if (index === -1) {
      focusElement(event.shiftKey ? list[list.length - 1] : list[0]);
      return;
    }
    const nextIndex = event.shiftKey
      ? (index - 1 + list.length) % list.length
      : (index + 1) % list.length;
    focusElement(list[nextIndex]);
  }

  /**
   * @param {ModalOpenOptions} options
   */
  function mountPanel(options) {
    const previousClose = onClose;
    onClose = null;
    previousClose?.();

    const extraClass = options.backdropClass ? ` ${options.backdropClass}` : '';
    backdrop.className = `modal-backdrop${extraClass}`;
    activePanel = options.panel;
    canDismiss = typeof options.canDismiss === 'function' ? options.canDismiss : () => true;
    onBack = typeof options.onBack === 'function' ? options.onBack : null;
    onClose = typeof options.onClose === 'function' ? options.onClose : null;

    backdrop.replaceChildren(options.panel);
    applyAria(backdrop, options.panel, options);
    moveInitialFocus(options);
  }

  /**
   * Open a modal dialog. If another modal is already open, swaps its content
   * while keeping #app inert and preserving the original #app trigger.
   *
   * @param {ModalOpenOptions} options
   * @returns {HTMLElement}
   */
  function open(options) {
    if (backdrop) {
      mountPanel(options);
      return backdrop;
    }

    const trigger = options.trigger !== undefined ? options.trigger : doc.activeElement;
    savedTrigger = trigger && containsNode(app, trigger) ? trigger : null;

    backdrop = doc.createElement('div');
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');

    setAppInert(true);
    doc.body.append(backdrop);
    doc.addEventListener('keydown', handleKeyDown, true);
    mountPanel(options);
    return backdrop;
  }

  /**
   * Swap the active modal's panel while keeping #app inert and preserving the
   * original #app trigger. Opens a new modal if none is active.
   *
   * @param {ModalOpenOptions} options
   * @returns {HTMLElement}
   */
  function swap(options) {
    return open(options);
  }

  /**
   * Close the active modal, restore #app interactivity, and return focus to the
   * saved trigger (or a visible enabled fallback inside #app).
   *
   * @param {{ restoreFocus?: boolean }} [options]
   */
  function close({ restoreFocus = true } = {}) {
    if (!backdrop) return;
    const container = backdrop;
    const trigger = savedTrigger;
    const closeHook = onClose;

    backdrop = null;
    activePanel = null;
    savedTrigger = null;
    canDismiss = () => true;
    onBack = null;
    onClose = null;

    doc.removeEventListener('keydown', handleKeyDown, true);
    container.remove();
    closeHook?.();
    setAppInert(false);

    if (!restoreFocus) return;
    if (trigger && isConnectedNode(trigger) && containsNode(app, trigger) && isFocusableElement(trigger, doc)) {
      focusElement(trigger);
      return;
    }
    const fallback = getFocusableElements(app, doc)[0] || null;
    if (fallback) focusElement(fallback);
  }

  /**
   * Handle Escape or webOS Back while a modal is open.
   * Returns true if a modal is open (even when dismissal is blocked).
   *
   * @returns {boolean}
   */
  function handleBack() {
    if (!backdrop) return false;
    if (!canDismiss()) return true;
    if (onBack) onBack();
    else close();
    return true;
  }

  return {
    get container() {
      return backdrop;
    },
    get panel() {
      return activePanel;
    },
    isOpen() {
      return Boolean(backdrop);
    },
    focusables() {
      return getFocusableElements(backdrop, doc);
    },
    open,
    swap,
    close,
    handleBack,
  };
}
