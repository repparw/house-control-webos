// Unit tests for shouldYieldArrowKey in webos-setup.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldYieldArrowKey } from '../src/webos-setup.js';

test('shouldYieldArrowKey yields horizontal arrows on editable text inputs and all arrows on multiline editors', () => {
  const textInput = { tagName: 'INPUT', type: 'text' };
  const passwordInput = { tagName: 'INPUT', type: 'password' };
  const textarea = { tagName: 'TEXTAREA' };
  const editable = { tagName: 'DIV', isContentEditable: true };

  assert.equal(shouldYieldArrowKey({ key: 'ArrowLeft' }, textInput), true);
  assert.equal(shouldYieldArrowKey({ key: 'ArrowRight' }, passwordInput), true);
  assert.equal(shouldYieldArrowKey({ key: 'ArrowUp' }, textInput), false);
  assert.equal(shouldYieldArrowKey({ key: 'ArrowDown' }, passwordInput), false);

  assert.equal(shouldYieldArrowKey({ key: 'ArrowUp' }, textarea), true);
  assert.equal(shouldYieldArrowKey({ key: 'ArrowDown' }, editable), true);
});

test('shouldYieldArrowKey keeps spatial nav on non-editable targets unless modified or composing', () => {
  const button = { tagName: 'BUTTON' };

  assert.equal(shouldYieldArrowKey({ key: 'ArrowLeft' }, button), false);
  assert.equal(shouldYieldArrowKey({ key: 'ArrowLeft' }, null), false);
  assert.equal(shouldYieldArrowKey({ key: 'ArrowLeft' }, { tagName: 'INPUT', type: 'file' }), false);
  assert.equal(shouldYieldArrowKey({ key: 'ArrowLeft' }, { tagName: 'INPUT', type: 'text', readOnly: true }), false);
  assert.equal(shouldYieldArrowKey({ key: 'ArrowLeft' }, { tagName: 'INPUT', type: 'text', disabled: true }), false);
  assert.equal(shouldYieldArrowKey({ key: 'ArrowDown' }, { tagName: 'TEXTAREA', readOnly: true }), false);

  assert.equal(shouldYieldArrowKey({ key: 'ArrowLeft', defaultPrevented: true }, button), true);
  assert.equal(shouldYieldArrowKey({ key: 'ArrowDown', isComposing: true }, button), true);
  assert.equal(shouldYieldArrowKey({ key: 'ArrowDown', keyCode: 229 }, button), true);
  assert.equal(shouldYieldArrowKey({ key: 'ArrowRight', ctrlKey: true }, button), true);
});
