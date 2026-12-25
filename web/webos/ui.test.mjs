// Unit tests for shared UI, device status, and webOS back-key helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceStatus, el, isBackKey, setDisabled, setHidden } from '../src/webos-ui.js';
import { createHASetupForm } from '../src/webos-setup.js';
import { createDocument } from './fake-dom.mjs';

test('el creates elements with optional className, textContent, and injected document', () => {
  const created = [];
  const fakeDoc = {
    createElement(tag) {
      const node = { tagName: tag.toUpperCase(), className: '', textContent: '' };
      created.push(node);
      return node;
    },
  };

  const plain = el('div', undefined, undefined, /** @type {any} */ (fakeDoc));
  assert.deepEqual(plain, { tagName: 'DIV', className: '', textContent: '' });

  const styled = el('span', 'badge', 'Hello', /** @type {any} */ (fakeDoc));
  assert.deepEqual(styled, { tagName: 'SPAN', className: 'badge', textContent: 'Hello' });

  const emptyText = el('p', '', '', /** @type {any} */ (fakeDoc));
  assert.equal(emptyText.textContent, '');
  assert.equal(created.length, 3);
});

test('deviceStatus applies pending > error > status label precedence', () => {
  assert.equal(deviceStatus(null), '');
  assert.equal(deviceStatus({ pending: true, error: 'Timeout', status: 'unavailable' }), 'Pending');
  assert.equal(deviceStatus({ pending: false, error: 'Bridge error', status: 'stale' }), 'Bridge error');
  assert.equal(deviceStatus({ status: 'stale' }), 'Last known');
  assert.equal(deviceStatus({ status: 'unavailable' }), 'Unavailable');
  assert.equal(deviceStatus({ status: 'disconnected' }), 'Offline');
  assert.equal(deviceStatus({ status: 'unsupported' }), 'Unsupported');
  assert.equal(deviceStatus({ status: 'invalid' }), 'Invalid entity');
  assert.equal(deviceStatus({ status: 'simulated' }), '');
  assert.equal(deviceStatus({ status: 'live' }), '');
});

test('isBackKey recognizes Escape, BrowserBack, and webOS keyCode 461', () => {
  assert.equal(isBackKey({ key: 'Escape' }), true);
  assert.equal(isBackKey({ key: 'BrowserBack' }), true);
  assert.equal(isBackKey({ key: 'Unidentified', keyCode: 461 }), true);
  assert.equal(isBackKey({ key: 'Enter', keyCode: 13 }), false);
  assert.equal(isBackKey({ key: 'ArrowLeft', keyCode: 37 }), false);
  assert.equal(isBackKey(null), false);
});

test('setDisabled transfers focus to the first connected, visible, enabled fallback before disabling', () => {
  const doc = createDocument();
  const target = doc.createElement('button');
  const disabledFallback = doc.createElement('button');
  disabledFallback.disabled = true;
  const hiddenFallback = doc.createElement('button');
  hiddenFallback.hidden = true;
  const detachedFallback = doc.createElement('button');
  detachedFallback.isConnected = false;
  const inertFallback = doc.createElement('button');
  inertFallback.closest = selector => (selector.includes('[inert]') ? inertFallback : null);
  const validFallback = doc.createElement('button');

  const events = [];
  const origFocus = validFallback.focus.bind(validFallback);
  validFallback.focus = (opts) => {
    events.push({ focusedBeforeDisable: !target.disabled, preventScroll: opts?.preventScroll });
    origFocus();
  };

  target.focus();
  let lazyCalls = 0;
  setDisabled(target, true, () => {
    lazyCalls += 1;
    return [null, target, disabledFallback, hiddenFallback, detachedFallback, inertFallback, validFallback];
  });

  assert.equal(lazyCalls, 1);
  assert.equal(target.disabled, true);
  assert.equal(doc.activeElement, validFallback);
  assert.deepEqual(events, [{ focusedBeforeDisable: true, preventScroll: true }]);

  // Re-enabling or disabling an unfocused control does not move focus or invoke lazy fallbacks.
  setDisabled(target, false, () => { lazyCalls += 1; return [target]; });
  assert.equal(target.disabled, false);
  assert.equal(doc.activeElement, validFallback);
  setDisabled(target, true, () => { lazyCalls += 1; return [target]; });
  assert.equal(target.disabled, true);
  assert.equal(doc.activeElement, validFallback);
  assert.equal(lazyCalls, 1);
});

test('setHidden transfers focus before hiding and guards repeated activation until keyup or fresh press', () => {
  const doc = createDocument();
  const target = doc.createElement('button');
  const fallback = doc.createElement('button');

  const events = [];
  const origFocus = fallback.focus.bind(fallback);
  fallback.focus = () => {
    events.push({ focusedBeforeHide: !target.hidden });
    origFocus();
  };

  target.focus();
  setHidden(target, true, [fallback]);
  assert.equal(target.hidden, true);
  assert.equal(doc.activeElement, fallback);
  assert.deepEqual(events, [{ focusedBeforeHide: true }]);

  // Repeated Enter on the newly focused fallback is prevented until keyup.
  let prevented = 0;
  fallback.dispatchEvent({ type: 'keydown', key: 'Enter', repeat: true, preventDefault() { prevented += 1; } });
  assert.equal(prevented, 1);

  // Non-activation keys do not disarm the guard.
  fallback.dispatchEvent({ type: 'keydown', key: 'ArrowLeft', repeat: false, preventDefault() { prevented += 1; } });
  fallback.dispatchEvent({ type: 'keyup', key: 'ArrowLeft' });
  fallback.dispatchEvent({ type: 'keydown', key: 'Enter', repeat: true, preventDefault() { prevented += 1; } });
  assert.equal(prevented, 2);

  // Releasing Enter disarms the guard.
  fallback.dispatchEvent({ type: 'keyup', key: 'Enter' });
  fallback.dispatchEvent({ type: 'keydown', key: 'Enter', repeat: true, preventDefault() { prevented += 1; } });
  assert.equal(prevented, 2);

  // A fresh non-repeat Enter press is allowed and disarms the guard for subsequent repeats.
  setHidden(target, false);
  target.focus();
  setDisabled(target, true, [fallback]);
  fallback.dispatchEvent({ type: 'keydown', key: 'Enter', repeat: false, preventDefault() { prevented += 1; } });
  fallback.dispatchEvent({ type: 'keydown', key: 'Enter', repeat: true, preventDefault() { prevented += 1; } });
  assert.equal(prevented, 2);
});

test('createHASetupForm holds focus on form while submitting and restores submit focus after failure', async () => {
  const doc = createDocument();
  let rejectConnect;
  const form = createHASetupForm({
    document: /** @type {any} */ (doc),
    connect: () => new Promise((_, reject) => { rejectConnect = reject; }),
  });
  doc.body.append(form);
  assert.equal(form.tabIndex, -1);

  const submit = form.querySelector('button');
  submit.focus();
  assert.equal(doc.activeElement, submit);

  form.dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(submit.disabled, true);
  assert.equal(doc.activeElement, form, 'holds focus on form while connect() is pending');

  rejectConnect(new Error('Connection refused'));
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.equal(submit.disabled, false);
  assert.equal(doc.activeElement, submit, 'restores focus to submit after failed connection');
  assert.equal(form.querySelector('[role="status"]').textContent, 'Connection refused');

  // If the user moves focus away while pending, finally does not steal focus back.
  const other = doc.createElement('button');
  doc.body.append(other);
  submit.focus();
  form.dispatchEvent({ type: 'submit', preventDefault() {} });
  assert.equal(doc.activeElement, form);
  other.focus();
  rejectConnect(new Error('Second failure'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(submit.disabled, false);
  assert.equal(doc.activeElement, other, 'preserves user focus if moved during pending request');
});
