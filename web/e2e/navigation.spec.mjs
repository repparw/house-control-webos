// Regression tests for D-pad navigation layout reads in src/webos-nav.js.
import { expect, test } from '@playwright/test';
import { gotoApp, openSettings } from './helpers.mjs';

async function pressAndCountReads(page, key) {
  return page.evaluate((k) => {
    const orig = Element.prototype.getBoundingClientRect;
    const counts = new Map();
    Element.prototype.getBoundingClientRect = function (...args) {
      counts.set(this, (counts.get(this) ?? 0) + 1);
      return orig.apply(this, args);
    };
    try {
      (document.activeElement || document).dispatchEvent(
        new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }),
      );
    } finally {
      Element.prototype.getBoundingClientRect = orig;
    }
    const perElement = [...counts.values()];
    return {
      total: perElement.reduce((sum, n) => sum + n, 0),
      maxPerElement: Math.max(0, ...perElement),
    };
  }, key);
}

test('fast-path D-pad navigation skips layout reads and fallback reads each control once', async ({ page }) => {
  await gotoApp(page);
  await page.locator('[data-room]').first().focus();

  // Explicit fast paths perform zero getBoundingClientRect() calls.
  for (const [key, selector] of [
    ['ArrowRight', '[data-room]'],
    ['ArrowDown', '[data-kind]'],
    ['ArrowDown', '#all-off'],
    ['ArrowLeft', '#orbit'],
    ['ArrowDown', '.scene-button'],
  ]) {
    expect((await pressAndCountReads(page, key)).total).toBe(0);
    expect(await page.evaluate((s) => Boolean(document.activeElement?.matches(s)), selector)).toBe(true);
  }

  // Unhandled direction falls back to geometric scoring with <= 1 read per control.
  await page.locator('#all-off').focus();
  const fallback = await pressAndCountReads(page, 'ArrowRight');
  expect(fallback.total).toBeGreaterThan(0);
  expect(fallback.maxPerElement).toBe(1);

  // Missing activeElement safely focuses the first visible control.
  await page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.blur());
  const fromBody = await pressAndCountReads(page, 'ArrowDown');
  expect(fromBody.total).toBeGreaterThan(0);
  expect(fromBody.maxPerElement).toBe(1);
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');

  // Modal fallback moves focus within the modal with <= 1 read per control.
  await openSettings(page);
  const modalMove = await pressAndCountReads(page, 'ArrowDown');
  expect(modalMove.total).toBeGreaterThan(0);
  expect(modalMove.maxPerElement).toBe(1);
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.modal-backdrop')))).toBe(true);
});
