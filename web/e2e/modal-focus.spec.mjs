// Keyboard focus-trap, #app inertness, ARIA labeling, and focus-restoration E2E
// checks for Light controls, Settings, About, Support, and Replace floor plan.
import { expect, test } from '@playwright/test';
import { gotoApp, openSettings, planFile } from './helpers.mjs';

/**
 * Verify dialog ARIA contract and #app inertness while a modal is open.
 */
async function expectModalState(page, { describedBy = null } = {}) {
  const state = await page.evaluate(() => {
    const app = document.querySelector('#app');
    const dialog = document.querySelector('.modal-backdrop');
    const labelledBy = dialog?.getAttribute('aria-labelledby') || '';
    const heading = labelledBy ? document.getElementById(labelledBy) : null;
    const describedByAttr = dialog?.getAttribute('aria-describedby') || null;
    const desc = describedByAttr ? document.getElementById(describedByAttr) : null;
    return {
      appInert: Boolean(app?.inert),
      appAriaHidden: app?.getAttribute('aria-hidden'),
      role: dialog?.getAttribute('role'),
      ariaModal: dialog?.getAttribute('aria-modal'),
      labelledBy,
      headingText: heading?.textContent?.trim() || '',
      headingVisible: Boolean(heading?.checkVisibility?.()),
      describedBy: describedByAttr,
      descText: desc?.textContent?.trim() || '',
    };
  });

  expect(state.appInert).toBe(true);
  expect(state.appAriaHidden).toBe('true');
  expect(state.role).toBe('dialog');
  expect(state.ariaModal).toBe('true');
  expect(state.labelledBy).not.toBe('');
  expect(state.headingVisible).toBe(true);
  expect(state.headingText).not.toBe('');
  if (describedBy) {
    expect(state.describedBy).toBe(describedBy);
    expect(state.descText).not.toBe('');
  } else {
    expect(state.describedBy).toBeNull();
  }
  return state;
}

/**
 * Press Tab and Shift+Tab repeatedly and assert activeElement never leaves the dialog.
 */
async function expectFocusTrapped(page, steps = 16) {
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press('Tab');
    const inside = await page.evaluate(() => {
      const dialog = document.querySelector('.modal-backdrop');
      return Boolean(dialog && document.activeElement && dialog.contains(document.activeElement));
    });
    expect(inside, `Tab step ${i + 1} escaped modal`).toBe(true);
  }
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press('Shift+Tab');
    const inside = await page.evaluate(() => {
      const dialog = document.querySelector('.modal-backdrop');
      return Boolean(dialog && document.activeElement && dialog.contains(document.activeElement));
    });
    expect(inside, `Shift+Tab step ${i + 1} escaped modal`).toBe(true);
  }
}

async function expectAppInteractive(page) {
  const state = await page.evaluate(() => {
    const app = document.querySelector('#app');
    return {
      hasDialog: Boolean(document.querySelector('.modal-backdrop')),
      appInert: Boolean(app?.inert),
      appAriaHidden: app?.getAttribute('aria-hidden'),
    };
  });
  expect(state).toEqual({ hasDialog: false, appInert: false, appAriaHidden: null });
}

test('traps Tab focus and marks #app inert across Settings, About, Support, and import confirmation', async ({ page }) => {
  await gotoApp(page);

  const syncButton = page.getByRole('button', { name: 'Sync & connect' });
  await syncButton.focus();
  await openSettings(page);

  await expectModalState(page);
  await expectFocusTrapped(page, 18);

  // Transition Settings -> About -> Settings keeping #app inert throughout.
  await page.getByRole('button', { name: 'About' }).click();
  await expect(page.locator('.info-panel')).toBeVisible();
  await expectModalState(page);
  await expectFocusTrapped(page, 6);

  await page.locator('.info-panel .back-button').click();
  await expect(page.locator('input[aria-label="Import floor plan JSON"]')).toBeVisible();
  await expectModalState(page);

  // Transition Settings -> Support -> Settings keeping #app inert throughout.
  await page.getByRole('button', { name: 'Support' }).click();
  await expect(page.locator('.info-panel.wide')).toBeVisible();
  await expectModalState(page);
  await expectFocusTrapped(page, 10);

  await page.locator('.info-panel .back-button').click();
  await expect(page.locator('input[aria-label="Import floor plan JSON"]')).toBeVisible();
  await expectModalState(page);

  // Open Replace floor plan confirmation dialog.
  const fixturePath = await planFile();
  await page.locator('input[aria-label="Import floor plan JSON"]').setInputFiles(fixturePath);
  await expect(page.locator('#webos-import-description')).toBeVisible();
  await expectModalState(page, { describedBy: 'webos-import-description' });
  await expectFocusTrapped(page, 6);

  // Escape cancels confirmation back to Settings and focuses the file input.
  await page.keyboard.press('Escape');
  await expect(page.locator('#webos-import-description')).toHaveCount(0);
  await expectModalState(page);
  const focusedAfterCancel = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
  expect(focusedAfterCancel).toBe('Import floor plan JSON');

  // Escape closes Settings, removes inert/aria-hidden, and restores focus to Sync & connect.
  await page.keyboard.press('Escape');
  await expectAppInteractive(page);
  await expect(syncButton).toBeFocused();
});

test('traps Tab focus in Light controls modal and restores light row focus on Back', async ({ page }) => {
  await gotoApp(page);

  const firstLight = page.locator('#device-list button.light-row').first();
  await expect(firstLight).toBeVisible();
  const lightLabel = await firstLight.getAttribute('aria-label');
  await firstLight.focus();

  // Long-press Enter to open Light controls modal.
  await page.keyboard.down('Enter');
  await page.waitForTimeout(550);
  await page.keyboard.up('Enter');

  await expect(page.locator('.light-modal')).toBeVisible();
  await expectModalState(page);
  await expectFocusTrapped(page, 20);

  // Close with webOS Back (BrowserBack / keyCode 461).
  await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'BrowserBack', keyCode: 461, bubbles: true, cancelable: true }));
  });
  await expectAppInteractive(page);
  const restoredLabel = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
  expect(restoredLabel).toBe(lightLabel);
});
