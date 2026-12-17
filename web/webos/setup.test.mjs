// Unit tests for shouldYieldArrowKey in webos-setup.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldYieldArrowKey } from '../src/webos-setup.js';

const ALL_ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

function keyEvent(key, extra = {}) {
  return {
    key,
    keyCode: 0,
    defaultPrevented: false,
    isComposing: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...extra,
  };
}

function input(type, extra = {}) {
  return { tagName: 'INPUT', type, readOnly: false, disabled: false, isContentEditable: false, ...extra };
}

test('yields horizontal arrows only on editable text-entry input types', () => {
  for (const type of ['text', '', 'password', 'url', 'search', 'email', 'tel', 'TEXT']) {
    const element = input(type);
    assert.equal(shouldYieldArrowKey(keyEvent('ArrowLeft'), element), true, `${type || 'default'}: ArrowLeft`);
    assert.equal(shouldYieldArrowKey(keyEvent('ArrowRight'), element), true, `${type || 'default'}: ArrowRight`);
    assert.equal(shouldYieldArrowKey(keyEvent('ArrowUp'), element), false, `${type || 'default'}: ArrowUp`);
    assert.equal(shouldYieldArrowKey(keyEvent('ArrowDown'), element), false, `${type || 'default'}: ArrowDown`);
  }
});

test('does not yield arrows on read-only, disabled, or non-text inputs', () => {
  const readonlyText = input('text', { readOnly: true });
  const disabledPassword = input('password', { disabled: true });
  const nonTextInputs = ['file', 'checkbox', 'radio', 'button', 'submit', 'range'].map(type => input(type));

  for (const element of [readonlyText, disabledPassword, ...nonTextInputs]) {
    for (const key of ALL_ARROWS) {
      assert.equal(shouldYieldArrowKey(keyEvent(key), element), false, `${element.type} (${key})`);
    }
  }
});

test('does not yield arrows on buttons, plain elements, or null activeElement', () => {
  const button = { tagName: 'BUTTON', isContentEditable: false };
  const div = { tagName: 'DIV', isContentEditable: false };
  for (const element of [button, div, null]) {
    for (const key of ALL_ARROWS) {
      assert.equal(shouldYieldArrowKey(keyEvent(key), element), false, `${element?.tagName ?? 'null'} (${key})`);
    }
  }
});

test('yields all four arrow keys on editable textareas and contentEditable elements', () => {
  const textarea = { tagName: 'TEXTAREA', readOnly: false, disabled: false, isContentEditable: false };
  const editable = { tagName: 'DIV', isContentEditable: true };
  for (const element of [textarea, editable]) {
    for (const key of ALL_ARROWS) {
      assert.equal(shouldYieldArrowKey(keyEvent(key), element), true, `${element.tagName} (${key})`);
    }
  }

  const readonlyTextarea = { tagName: 'TEXTAREA', readOnly: true, disabled: false, isContentEditable: false };
  const disabledTextarea = { tagName: 'TEXTAREA', readOnly: false, disabled: true, isContentEditable: false };
  for (const element of [readonlyTextarea, disabledTextarea]) {
    for (const key of ALL_ARROWS) {
      assert.equal(shouldYieldArrowKey(keyEvent(key), element), false, `non-editable textarea (${key})`);
    }
  }
});

test('yields when defaultPrevented, modifier keys, or IME composition are active', () => {
  const button = { tagName: 'BUTTON', isContentEditable: false };
  assert.equal(shouldYieldArrowKey(keyEvent('ArrowLeft', { defaultPrevented: true }), button), true);
  assert.equal(shouldYieldArrowKey(keyEvent('ArrowDown', { isComposing: true }), button), true);
  assert.equal(shouldYieldArrowKey(keyEvent('ArrowDown', { keyCode: 229 }), button), true);
  assert.equal(shouldYieldArrowKey(keyEvent('ArrowRight', { altKey: true }), button), true);
  assert.equal(shouldYieldArrowKey(keyEvent('ArrowRight', { ctrlKey: true }), button), true);
  assert.equal(shouldYieldArrowKey(keyEvent('ArrowRight', { metaKey: true }), button), true);
  assert.equal(shouldYieldArrowKey(keyEvent('ArrowRight', { shiftKey: true }), button), true);
});
