// Unit tests for modal focus trapping, #app inertness, ARIA wiring, and focus restoration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createModalHost } from '../src/webos-modals.js';
import { getFocusableElements } from '../src/webos-ui.js';

class StubNode {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    this.children = [];
    this.parentNode = null;
    this.attrs = Object.create(null);
    this.style = {};
    this.id = '';
    this.className = '';
    this.type = '';
    this.disabled = false;
    this.hidden = false;
    this.inert = false;
    this._tabIndex = null;
    this._rect = { width: 100, height: 40 };
  }
  get tabIndex() { return this._tabIndex; }
  set tabIndex(v) { this._tabIndex = Number(v); this.attrs.tabindex = String(v); }
  get isConnected() {
    for (let n = this; n; n = n.parentNode) if (n === this.ownerDocument.body) return true;
    return false;
  }
  append(...nodes) {
    for (const n of nodes) {
      if (!n) continue;
      if (n.parentNode) n.remove();
      n.parentNode = this;
      this.children.push(n);
    }
  }
  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter(c => c !== this);
    this.parentNode = null;
  }
  contains(target) {
    for (let n = target; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'id') this.id = String(v); }
  getAttribute(k) { return Object.hasOwn(this.attrs, k) ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  getBoundingClientRect() { return this._rect; }
  focus() { this.ownerDocument.activeElement = this; }
  matches(sel) {
    return sel.split(',').some(p => {
      const s = p.trim();
      if (s === 'h1' || s === 'h2' || s === 'h3') return this.tagName === s.toUpperCase();
      if (s === 'button:not(:disabled)') return this.tagName === 'BUTTON' && !this.disabled;
      if (s === 'input:not(:disabled):not([type="hidden"])') return this.tagName === 'INPUT' && !this.disabled && this.type !== 'hidden';
      if (s === '[tabindex]:not([tabindex="-1"])') return Object.hasOwn(this.attrs, 'tabindex') && this.attrs.tabindex !== '-1';
      if (s === '[hidden]') return this.hidden;
      if (s === '[inert]') return this.inert;
      return false;
    });
  }
  closest(sel) {
    for (let n = this; n; n = n.parentNode) if (n.matches(sel)) return n;
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = n => { for (const c of n.children) { if (c.matches(sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

function createHarness() {
  const listeners = new Set();
  const doc = {
    activeElement: null,
    body: null,
    defaultView: { getComputedStyle: el => ({ display: el.style.display || 'block', visibility: el.style.visibility || 'visible' }) },
    createElement: tag => new StubNode(tag, doc),
    addEventListener: (_t, fn) => listeners.add(fn),
    removeEventListener: (_t, fn) => listeners.delete(fn),
    pressTab(shiftKey = false) {
      const ev = { key: 'Tab', shiftKey, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      for (const fn of [...listeners]) fn(ev);
      return ev;
    },
  };
  doc.body = doc.createElement('body');
  const app = doc.createElement('div');
  const fallback = doc.createElement('button');
  const trigger = doc.createElement('button');
  app.append(fallback, trigger);
  doc.body.append(app);
  trigger.focus();
  return { doc, app, trigger, fallback, host: createModalHost({ app, document: /** @type {any} */ (doc) }) };
}

test('getFocusableElements filters disabled, hidden, inert, display:none, and zero-size nodes', () => {
  const { doc } = createHarness();
  const root = doc.createElement('section');
  const ok = doc.createElement('button');
  const disabled = doc.createElement('button'); disabled.disabled = true;
  const hidden = doc.createElement('button'); hidden.hidden = true;
  const none = doc.createElement('button'); none.style.display = 'none';
  const zero = doc.createElement('button'); zero._rect = { width: 0, height: 0 };
  const inertBox = doc.createElement('div'); inertBox.inert = true;
  inertBox.append(doc.createElement('button'));
  const card = doc.createElement('section'); card.tabIndex = 0;
  root.append(ok, disabled, hidden, none, zero, inertBox, card);

  assert.deepEqual(getFocusableElements(root, /** @type {any} */ (doc)), [ok, card]);
});

test('open/close toggles #app inertness, traps Tab/Shift+Tab, and restores focus', () => {
  const { doc, app, trigger, fallback, host } = createHarness();
  const panel = doc.createElement('section');
  const h2 = doc.createElement('h2');
  const a = doc.createElement('button');
  const b = doc.createElement('button');
  panel.append(h2, a, b);

  const dialog = host.open({ panel: /** @type {any} */ (panel), initialFocus: /** @type {any} */ (a) });
  assert.equal(app.inert, true);
  assert.equal(app.getAttribute('aria-hidden'), 'true');
  assert.equal(dialog.getAttribute('role'), 'dialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.equal(dialog.getAttribute('aria-labelledby'), h2.id);
  assert.equal(doc.activeElement, a);

  // Tab forward wrap, Shift+Tab backward wrap, and stray focus recovery.
  assert.equal(doc.pressTab().defaultPrevented, true);
  assert.equal(doc.activeElement, b);
  doc.pressTab();
  assert.equal(doc.activeElement, a);
  doc.pressTab(true);
  assert.equal(doc.activeElement, b);
  doc.activeElement = doc.body;
  doc.pressTab();
  assert.equal(doc.activeElement, a);

  host.close();
  assert.equal(app.inert, false);
  assert.equal(app.getAttribute('aria-hidden'), null);
  assert.equal(doc.activeElement, trigger);

  // Falls back to visible #app control when saved trigger is removed.
  host.open({ panel: /** @type {any} */ (panel) });
  trigger.remove();
  host.close();
  assert.equal(doc.activeElement, fallback);
});

test('panel swap keeps #app inert, updates ARIA, and honors canDismiss guard', () => {
  const { doc, app, trigger, host } = createHarness();
  const first = doc.createElement('section');
  const h1 = doc.createElement('h2');
  const btn = doc.createElement('button');
  first.append(h1, btn);

  const confirm = doc.createElement('section');
  confirm.tabIndex = -1;
  const h2 = doc.createElement('h2');
  const cancel = doc.createElement('button');
  confirm.append(h2, cancel);

  let submitting = true;
  let backed = 0;
  const dialog = host.open({ panel: /** @type {any} */ (first) });
  host.open({
    panel: /** @type {any} */ (confirm),
    describedBy: 'webos-import-description',
    canDismiss: () => !submitting,
    onBack: () => { backed += 1; },
  });

  assert.equal(app.inert, true);
  assert.equal(dialog.getAttribute('aria-labelledby'), h2.id);
  assert.equal(dialog.getAttribute('aria-describedby'), 'webos-import-description');

  // While submitting with disabled buttons, Tab stays on panel and Back is blocked.
  cancel.disabled = true;
  doc.pressTab();
  assert.equal(doc.activeElement, confirm);
  assert.equal(host.handleBack(), true);
  assert.equal(backed, 0);

  submitting = false;
  assert.equal(host.handleBack(), true);
  assert.equal(backed, 1);

  host.close();
  assert.equal(app.inert, false);
  assert.equal(doc.activeElement, trigger);
});
