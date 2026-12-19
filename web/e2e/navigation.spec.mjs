// Regression tests for D-pad navigation layout reads in src/webos-nav.js:
// explicit fast-path rules must perform zero getBoundingClientRect() reads,
// and geometric fallback paths must read each control's rect at most once.
import { expect, test } from '@playwright/test';
import { gotoApp, openSettings } from './helpers.mjs';

async function installRectSpy(page) {
  await page.evaluate(() => {
    const orig = Element.prototype.getBoundingClientRect;
    const counts = new Map();
    const state = { total: 0, counts };
    // @ts-ignore test instrumentation
    window.__rectSpy = {
      reset() {
        state.total = 0;
        counts.clear();
      },
      report() {
        let maxPerElement = 0;
        for (const n of counts.values()) {
          if (n > maxPerElement) maxPerElement = n;
        }
        return { total: state.total, uniqueElements: counts.size, maxPerElement };
      },
    };
    Element.prototype.getBoundingClientRect = function (...args) {
      state.total += 1;
      counts.set(this, (counts.get(this) ?? 0) + 1);
      return orig.apply(this, args);
    };
  });
}

async function pressAndMeasure(page, key) {
  return page.evaluate((k) => {
    // @ts-ignore test instrumentation
    window.__rectSpy.reset();
    const target = document.activeElement || document;
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    // @ts-ignore test instrumentation
    const stats = window.__rectSpy.report();
    const active = document.activeElement;
    return {
      ...stats,
      activeTag: active?.tagName ?? null,
      activeId: active?.id || null,
      activeClass: active?.className || null,
      activeText: active?.textContent?.trim() || null,
      activeAriaLabel: active?.getAttribute('aria-label') || null,
      inModal: Boolean(active?.closest('.modal-backdrop')),
    };
  }, key);
}

test('explicit D-pad fast paths perform zero layout reads and fallback reads each control at most once', async ({ page }) => {
  await gotoApp(page);
  await installRectSpy(page);

  // Start on the first room tab ([data-room]).
  await page.locator('[data-room]').first().focus();

  // Room tabs: ArrowRight -> next room tab, ArrowLeft -> previous room tab, ArrowUp -> stay.
  const roomRight = await pressAndMeasure(page, 'ArrowRight');
  expect(roomRight.total).toBe(0);

  const roomLeft = await pressAndMeasure(page, 'ArrowLeft');
  expect(roomLeft.total).toBe(0);

  const roomUp = await pressAndMeasure(page, 'ArrowUp');
  expect(roomUp.total).toBe(0);

  // Room tab -> ArrowDown -> device filter ([data-kind]).
  const toFilter = await pressAndMeasure(page, 'ArrowDown');
  expect(toFilter.total).toBe(0);
  expect(await page.evaluate(() => document.activeElement?.matches('[data-kind]'))).toBe(true);

  // Device filter -> ArrowRight / ArrowLeft.
  const filterRight = await pressAndMeasure(page, 'ArrowRight');
  expect(filterRight.total).toBe(0);
  const filterLeft = await pressAndMeasure(page, 'ArrowLeft');
  expect(filterLeft.total).toBe(0);

  // Device filter -> ArrowDown -> #all-off.
  const toAllOff = await pressAndMeasure(page, 'ArrowDown');
  expect(toAllOff.total).toBe(0);
  expect(toAllOff.activeId).toBe('all-off');

  // #all-off -> ArrowDown -> first .light-row.
  const toLightRow = await pressAndMeasure(page, 'ArrowDown');
  expect(toLightRow.total).toBe(0);
  expect(await page.evaluate(() => document.activeElement?.matches('.light-row'))).toBe(true);

  // .light-row -> ArrowLeft -> #orbit.
  const toOrbit = await pressAndMeasure(page, 'ArrowLeft');
  expect(toOrbit.total).toBe(0);
  expect(toOrbit.activeId).toBe('orbit');

  // #orbit -> ArrowDown -> .scene-button.
  const toScene = await pressAndMeasure(page, 'ArrowDown');
  expect(toScene.total).toBe(0);
  expect(await page.evaluate(() => document.activeElement?.matches('.scene-button'))).toBe(true);

  // .scene-button -> ArrowRight -> next scene.
  const sceneRight = await pressAndMeasure(page, 'ArrowRight');
  expect(sceneRight.total).toBe(0);

  // .sync-button -> ArrowLeft -> last room tab.
  await page.locator('.sync-button').focus();
  const syncLeft = await pressAndMeasure(page, 'ArrowLeft');
  expect(syncLeft.total).toBe(0);
  expect(await page.evaluate(() => document.activeElement?.matches('[data-room]'))).toBe(true);

  // Unhandled direction on a fast-path control (#all-off + ArrowRight) falls through to geometric fallback.
  await page.locator('#all-off').focus();
  const appCandidateCount = await page.evaluate(
    () => document.querySelectorAll('#app button:not(:disabled), #app input, #app [tabindex="0"]').length,
  );
  const fallbackUnhandled = await pressAndMeasure(page, 'ArrowRight');
  expect(fallbackUnhandled.total).toBeGreaterThan(0);
  expect(fallbackUnhandled.total).toBeLessThanOrEqual(appCandidateCount);
  expect(fallbackUnhandled.maxPerElement).toBe(1);

  // Missing activeElement (document.body) focuses the first focusable safely with at most one read per control.
  await page.evaluate(() => {
    /** @type {HTMLElement | null} */ (document.activeElement)?.blur();
  });
  const fallbackFromBody = await pressAndMeasure(page, 'ArrowDown');
  expect(fallbackFromBody.total).toBeGreaterThan(0);
  expect(fallbackFromBody.total).toBeLessThanOrEqual(appCandidateCount);
  expect(fallbackFromBody.maxPerElement).toBe(1);
  expect(fallbackFromBody.activeTag).not.toBe('BODY');

  // Modal geometric fallback: open Settings modal and navigate with Arrow keys.
  await openSettings(page);
  const modalCandidateCount = await page.evaluate(
    () => document.querySelectorAll('.modal-backdrop button:not(:disabled), .modal-backdrop input, .modal-backdrop [tabindex="0"]').length,
  );
  expect(modalCandidateCount).toBeGreaterThan(1);

  const beforeModalMove = await page.evaluate(() => document.activeElement?.textContent?.trim() || document.activeElement?.getAttribute('aria-label'));
  const modalDown = await pressAndMeasure(page, 'ArrowDown');
  expect(modalDown.inModal).toBe(true);
  expect(modalDown.total).toBeGreaterThan(0);
  expect(modalDown.total).toBeLessThanOrEqual(modalCandidateCount);
  expect(modalDown.maxPerElement).toBe(1);
  expect(modalDown.activeText || modalDown.activeAriaLabel).not.toBe(beforeModalMove);

  const modalUp = await pressAndMeasure(page, 'ArrowUp');
  expect(modalUp.inModal).toBe(true);
  expect(modalUp.total).toBeGreaterThan(0);
  expect(modalUp.total).toBeLessThanOrEqual(modalCandidateCount);
  expect(modalUp.maxPerElement).toBe(1);
});
