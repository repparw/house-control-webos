// Unit tests for shared UI, device status, and webOS back-key helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceStatus, el, isBackKey } from '../src/webos-ui.js';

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
