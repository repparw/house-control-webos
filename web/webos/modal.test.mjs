// Unit tests for the shared modal controller (web/src/webos-modal.js).
// Uses a lightweight DOM stub so tests run directly under node --test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FOCUSABLE_SELECTOR,
  createModalController,
  getFocusableElements,
  isFocusableElement,
} from '../src/webos-modal.js';

// --- Minimal DOM stub -------------------------------------------------------

class StubElement {
  constructor(tagName, doc) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = doc;
    this.children = [];
    this.parentNode = null;
    this.attributes = Object.create(null);
    this.style = {};
    this._className = '';
    this._text = '';
    this._id = '';
    this._tabIndex = null;
    this.disabled = false;
    this.hidden = false;
    this.inert = false;
    this.type = '';
    this._rect = { width: 120, height: 40 };
  }

  get id() {
    return this._id;
  }

  set id(value) {
    this._id = String(value);
    this.attributes.id = this._id;
  }

  get className() {
    return this._className;
  }

  set className(value) {
    this._className = String(value);
    this.attributes.class = this._className;
  }

  get tabIndex() {
    return this._tabIndex;
  }

  set tabIndex(value) {
    this._tabIndex = Number(value);
    this.attributes.tabindex = String(this._tabIndex);
  }

  get textContent() {
    return this._text + this.children.map(child => child.textContent).join('');
  }

  set textContent(value) {
    this.children = [];
    this._text = value == null ? '' : String(value);
  }

  get isConnected() {
    let node = this;
    while (node) {
      if (node === this.ownerDocument.body) return true;
      node = node.parentNode;
    }
    return false;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (!node) continue;
      if (node.parentNode) node.remove();
      node.parentNode = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this._text = '';
    this.append(...nodes);
  }

  remove() {
    if (!this.parentNode) return;
    const index = this.parentNode.children.indexOf(this);
    if (index >= 0) this.parentNode.children.splice(index, 1);
    this.parentNode = null;
  }

  contains(target) {
    for (let node = target; node; node = node.parentNode) {
      if (node === this) return true;
    }
    return false;
  }

  setAttribute(name, value) {
    const text = String(value);
    this.attributes[name] = text;
    if (name === 'id') this._id = text;
    if (name === 'class') this._className = text;
    if (name === 'tabindex') this._tabIndex = Number(text);
    if (name === 'inert') this.inert = true;
    if (name === 'hidden') this.hidden = true;
    if (name === 'disabled') this.disabled = true;
  }

  getAttribute(name) {
    return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
  }

  hasAttribute(name) {
    return Object.hasOwn(this.attributes, name);
  }

  removeAttribute(name) {
    delete this.attributes[name];
    if (name === 'inert') this.inert = false;
    if (name === 'hidden') this.hidden = false;
    if (name === 'disabled') this.disabled = false;
    if (name === 'tabindex') this._tabIndex = null;
  }

  getBoundingClientRect() {
    return this._rect;
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }

  matchesPart(selector) {
    const trimmed = selector.trim();
    if (trimmed === 'h1' || trimmed === 'h2' || trimmed === 'h3') {
      return this.tagName === trimmed.toUpperCase();
    }
    if (trimmed === 'a[href]') return this.tagName === 'A' && this.hasAttribute('href');
    if (trimmed === 'area[href]') return this.tagName === 'AREA' && this.hasAttribute('href');
    if (trimmed === 'button:not(:disabled)') return this.tagName === 'BUTTON' && !this.disabled;
    if (trimmed === 'input:not(:disabled):not([type="hidden"])') {
      return this.tagName === 'INPUT' && !this.disabled && this.type !== 'hidden';
    }
    if (trimmed === 'select:not(:disabled)') return this.tagName === 'SELECT' && !this.disabled;
    if (trimmed === 'textarea:not(:disabled)') return this.tagName === 'TEXTAREA' && !this.disabled;
    if (trimmed === '[tabindex]:not([tabindex="-1"])') {
      return this.hasAttribute('tabindex') && this.getAttribute('tabindex') !== '-1';
    }
    if (trimmed === '[hidden]') return this.hidden || this.hasAttribute('hidden');
    if (trimmed === '[inert]') return this.inert || this.hasAttribute('inert');
    return this.tagName === trimmed.toUpperCase();
  }

  matches(selector) {
    return selector.split(',').some(part => this.matchesPart(part));
  }

  closest(selector) {
    for (let node = this; node; node = node.parentNode) {
      if (node.matches(selector)) return node;
    }
    return null;
  }

  querySelectorAll(selector) {
    const found = [];
    const visit = node => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function createStubDocument() {
  const listeners = new Map();
  const doc = {
    activeElement: null,
    body: null,
    defaultView: {
      getComputedStyle(element) {
        return {
          display: element.style.display || 'block',
          visibility: element.style.visibility || 'visible',
        };
      },
    },
    createElement(tagName) {
      return new StubElement(tagName, doc);
    },
    addEventListener(type, listener, capture = false) {
      const list = listeners.get(type) || [];
      list.push({ listener, capture: Boolean(capture) });
      listeners.set(type, list);
    },
    removeEventListener(type, listener, capture = false) {
      const list = listeners.get(type);
      if (!list) return;
      const index = list.findIndex(entry => entry.listener === listener && entry.capture === Boolean(capture));
      if (index >= 0) list.splice(index, 1);
    },
    dispatchKeyDown(init) {
      const event = {
        type: 'keydown',
        key: '',
        shiftKey: false,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
        ...init,
      };
      const list = listeners.get('keydown') || [];
      for (const entry of [...list]) entry.listener(event);
      return event;
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
  };
  doc.body = doc.createElement('body');
  return doc;
}

function createHarness() {
  const doc = createStubDocument();
  const app = doc.createElement('div');
  app.id = 'app';
  const trigger = doc.createElement('button');
  trigger.textContent = 'Sync & connect';
  const fallback = doc.createElement('button');
  fallback.textContent = 'Whole home';
  app.append(fallback, trigger);
  doc.body.append(app);
  trigger.focus();

  const controller = createModalController({ app, document: /** @type {any} */ (doc) });
  return { doc, app, trigger, fallback, controller };
}

// --- Tests ------------------------------------------------------------------

test('getFocusableElements filters hidden, disabled, inert, and zero-size nodes', () => {
  const doc = createStubDocument();
  const root = doc.createElement('section');
  const visibleBtn = doc.createElement('button');
  const disabledBtn = doc.createElement('button');
  disabledBtn.disabled = true;
  const hiddenBtn = doc.createElement('button');
  hiddenBtn.hidden = true;
  const zeroRectBtn = doc.createElement('button');
  zeroRectBtn._rect = { width: 0, height: 0 };
  const displayNoneBtn = doc.createElement('button');
  displayNoneBtn.style.display = 'none';
  const hiddenInput = doc.createElement('input');
  hiddenInput.type = 'hidden';
  const textInput = doc.createElement('input');
  textInput.type = 'text';
  const card = doc.createElement('section');
  card.tabIndex = 0;
  const negTab = doc.createElement('div');
  negTab.tabIndex = -1;
  const inertBox = doc.createElement('div');
  inertBox.inert = true;
  const inertBtn = doc.createElement('button');
  inertBox.append(inertBtn);

  root.append(
    visibleBtn,
    disabledBtn,
    hiddenBtn,
    zeroRectBtn,
    displayNoneBtn,
    hiddenInput,
    textInput,
    card,
    negTab,
    inertBox,
  );

  assert.ok(FOCUSABLE_SELECTOR.includes('button:not(:disabled)'));
  assert.deepEqual(getFocusableElements(root, /** @type {any} */ (doc)), [visibleBtn, textInput, card]);
  assert.equal(isFocusableElement(inertBtn, /** @type {any} */ (doc)), false);
});

test('open sets #app inert and aria-hidden, wires ARIA dialog attributes, and closes cleanly', () => {
  const { doc, app, trigger, controller } = createHarness();
  const panel = doc.createElement('section');
  const heading = doc.createElement('h2');
  heading.textContent = 'House Control for webOS';
  const first = doc.createElement('button');
  const second = doc.createElement('button');
  panel.append(heading, first, second);

  let closedCalls = 0;
  const container = controller.open({
    panel: /** @type {any} */ (panel),
    backdropClass: 'light-modal-backdrop',
    initialFocus: /** @type {any} */ (first),
    onClose: () => { closedCalls += 1; },
  });

  assert.equal(controller.isOpen(), true);
  assert.equal(app.inert, true);
  assert.equal(app.getAttribute('aria-hidden'), 'true');
  assert.equal(container.className, 'modal-backdrop light-modal-backdrop');
  assert.equal(container.getAttribute('role'), 'dialog');
  assert.equal(container.getAttribute('aria-modal'), 'true');
  assert.ok(heading.id.length > 0);
  assert.equal(container.getAttribute('aria-labelledby'), heading.id);
  assert.equal(container.getAttribute('aria-label'), null);
  assert.equal(container.getAttribute('aria-describedby'), null);
  assert.equal(doc.activeElement, first);
  assert.equal(doc.listenerCount('keydown'), 1);

  controller.close();

  assert.equal(controller.isOpen(), false);
  assert.equal(closedCalls, 1);
  assert.equal(app.inert, false);
  assert.equal(app.hasAttribute('inert'), false);
  assert.equal(app.getAttribute('aria-hidden'), null);
  assert.equal(doc.activeElement, trigger);
  assert.equal(doc.listenerCount('keydown'), 0);
});

test('Tab and Shift+Tab wrap inside the active modal and pull stray focus back in', () => {
  const { doc, controller } = createHarness();
  const panel = doc.createElement('section');
  const heading = doc.createElement('h2');
  heading.textContent = 'Dialog';
  const first = doc.createElement('button');
  const middle = doc.createElement('input');
  middle.type = 'text';
  const last = doc.createElement('button');
  panel.append(heading, first, middle, last);

  controller.open({ panel: /** @type {any} */ (panel), initialFocus: /** @type {any} */ (first) });
  assert.equal(doc.activeElement, first);

  // Forward Tab wraps around.
  let ev = doc.dispatchKeyDown({ key: 'Tab' });
  assert.equal(ev.defaultPrevented, true);
  assert.equal(doc.activeElement, middle);

  ev = doc.dispatchKeyDown({ key: 'Tab' });
  assert.equal(ev.defaultPrevented, true);
  assert.equal(doc.activeElement, last);

  ev = doc.dispatchKeyDown({ key: 'Tab' });
  assert.equal(ev.defaultPrevented, true);
  assert.equal(doc.activeElement, first);

  // Backward Shift+Tab wraps around.
  ev = doc.dispatchKeyDown({ key: 'Tab', shiftKey: true });
  assert.equal(ev.defaultPrevented, true);
  assert.equal(doc.activeElement, last);

  // Stray focus outside the modal is pulled back in.
  doc.activeElement = doc.body;
  ev = doc.dispatchKeyDown({ key: 'Tab' });
  assert.equal(ev.defaultPrevented, true);
  assert.equal(doc.activeElement, first);

  doc.activeElement = doc.body;
  ev = doc.dispatchKeyDown({ key: 'Tab', shiftKey: true });
  assert.equal(ev.defaultPrevented, true);
  assert.equal(doc.activeElement, last);

  controller.close();
});

test('swap keeps #app inert, updates aria-labelledby/describedby, and preserves original #app trigger', () => {
  const { doc, app, trigger, controller } = createHarness();
  const settings = doc.createElement('section');
  const settingsHeading = doc.createElement('h2');
  settingsHeading.textContent = 'Settings';
  const aboutBtn = doc.createElement('button');
  settings.append(settingsHeading, aboutBtn);

  const about = doc.createElement('section');
  const aboutHeading = doc.createElement('h2');
  aboutHeading.textContent = 'About';
  const backBtn = doc.createElement('button');
  const desc = doc.createElement('p');
  desc.id = 'about-desc';
  about.append(backBtn, aboutHeading, desc);

  const container = controller.open({ panel: /** @type {any} */ (settings), initialFocus: /** @type {any} */ (aboutBtn) });
  assert.equal(app.inert, true);
  assert.equal(container.getAttribute('aria-labelledby'), settingsHeading.id);

  controller.swap({
    panel: /** @type {any} */ (about),
    describedBy: /** @type {any} */ (desc),
    initialFocus: /** @type {any} */ (backBtn),
  });

  assert.equal(controller.container, container);
  assert.equal(app.inert, true);
  assert.equal(app.getAttribute('aria-hidden'), 'true');
  assert.equal(container.getAttribute('aria-labelledby'), aboutHeading.id);
  assert.equal(container.getAttribute('aria-describedby'), 'about-desc');
  assert.equal(doc.activeElement, backBtn);

  // Swap back to Settings.
  controller.swap({ panel: /** @type {any} */ (settings), initialFocus: /** @type {any} */ (aboutBtn) });
  assert.equal(app.inert, true);
  assert.equal(container.getAttribute('aria-labelledby'), settingsHeading.id);
  assert.equal(container.getAttribute('aria-describedby'), null);
  assert.equal(doc.activeElement, aboutBtn);

  // Closing restores original #app trigger.
  controller.close();
  assert.equal(app.inert, false);
  assert.equal(app.getAttribute('aria-hidden'), null);
  assert.equal(doc.activeElement, trigger);
});

test('submitting guard blocks handleBack and keeps Tab focus on the confirmation panel when buttons are disabled', () => {
  const { doc, app, controller } = createHarness();
  const confirmation = doc.createElement('section');
  confirmation.tabIndex = -1;
  const heading = doc.createElement('h2');
  heading.textContent = 'Replace floor plan';
  const cancel = doc.createElement('button');
  const replace = doc.createElement('button');
  confirmation.append(heading, cancel, replace);

  let submitting = false;
  let backCalls = 0;
  controller.open({
    panel: /** @type {any} */ (confirmation),
    initialFocus: /** @type {any} */ (cancel),
    canDismiss: () => !submitting,
    onBack: () => { backCalls += 1; },
  });

  // Start submission: disable actions and focus panel.
  submitting = true;
  cancel.disabled = true;
  replace.disabled = true;
  confirmation.focus();

  const tabEvent = doc.dispatchKeyDown({ key: 'Tab' });
  assert.equal(tabEvent.defaultPrevented, true);
  assert.equal(doc.activeElement, confirmation);

  assert.equal(controller.handleBack(), true);
  assert.equal(backCalls, 0);
  assert.equal(controller.isOpen(), true);
  assert.equal(app.inert, true);

  // Once submission finishes/errors, handleBack delegates to onBack.
  submitting = false;
  assert.equal(controller.handleBack(), true);
  assert.equal(backCalls, 1);

  controller.close();
});

test('close falls back to a visible enabled #app control when saved trigger is disconnected', () => {
  const { doc, trigger, fallback, controller } = createHarness();
  const panel = doc.createElement('section');
  const heading = doc.createElement('h2');
  heading.textContent = 'Settings';
  const closeBtn = doc.createElement('button');
  panel.append(heading, closeBtn);

  controller.open({ panel: /** @type {any} */ (panel), initialFocus: /** @type {any} */ (closeBtn) });
  // Simulate a re-render removing the original trigger button.
  trigger.remove();

  controller.close();
  assert.equal(doc.activeElement, fallback);
});
