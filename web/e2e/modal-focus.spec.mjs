// E2E checks for modal focus trapping, #app inertness, ARIA wiring, and focus restoration.
import { expect, test } from '@playwright/test';
import { gotoApp, openSettings, planFile } from './helpers.mjs';

async function expectTrappedModal(page, { steps = 8, describedBy = null } = {}) {
  const state = await page.evaluate(() => {
    const app = document.querySelector('#app');
    const dialog = document.querySelector('.modal-backdrop');
    const labelledBy = dialog?.getAttribute('aria-labelledby') || '';
    return {
      appInert: Boolean(app?.inert),
      appAriaHidden: app?.getAttribute('aria-hidden'),
      role: dialog?.getAttribute('role'),
      ariaModal: dialog?.getAttribute('aria-modal'),
      hasHeading: Boolean(labelledBy && document.getElementById(labelledBy)?.textContent?.trim()),
      describedBy: dialog?.getAttribute('aria-describedby') || null,
    };
  });
  expect(state).toEqual({
    appInert: true,
    appAriaHidden: 'true',
    role: 'dialog',
    ariaModal: 'true',
    hasHeading: true,
    describedBy,
  });

  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < steps; i++) {
      await page.keyboard.press(key);
      const inside = await page.evaluate(() => Boolean(document.querySelector('.modal-backdrop')?.contains(document.activeElement)));
      expect(inside, `${key} step ${i + 1} escaped modal`).toBe(true);
    }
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

test('Settings, About, and Replace floor plan trap focus, keep #app inert, and restore focus', async ({ page }) => {
  await gotoApp(page);
  const syncButton = page.getByRole('button', { name: 'Sync & connect' });
  await syncButton.focus();
  await openSettings(page);
  await expectTrappedModal(page, { steps: 12 });

  // Settings -> About -> Settings keeps #app inert throughout.
  await page.getByRole('button', { name: 'About' }).click();
  await expect(page.locator('.info-panel')).toBeVisible();
  await expectTrappedModal(page, { steps: 4 });
  await page.locator('.info-panel .back-button').click();
  await expect(page.locator('input[aria-label="Import floor plan JSON"]')).toBeVisible();

  // Replace floor plan confirmation adds aria-describedby and cancels back to file input.
  await page.locator('input[aria-label="Import floor plan JSON"]').setInputFiles(await planFile());
  await expect(page.locator('#webos-import-description')).toBeVisible();
  await expectTrappedModal(page, { steps: 4, describedBy: 'webos-import-description' });

  await page.keyboard.press('Escape');
  await expect(page.locator('#webos-import-description')).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Import floor plan JSON');

  // Escape closes Settings and restores focus to Sync & connect.
  await page.keyboard.press('Escape');
  await expectAppInteractive(page);
  await expect(syncButton).toBeFocused();
});

test('Light controls modal traps Tab focus and restores light row focus on Back', async ({ page }) => {
  await gotoApp(page);
  const firstLight = page.locator('#device-list button.light-row').first();
  await expect(firstLight).toBeVisible();
  const lightLabel = await firstLight.getAttribute('aria-label');
  await firstLight.focus();

  await page.keyboard.down('Enter');
  await page.waitForTimeout(550);
  await page.keyboard.up('Enter');

  await expect(page.locator('.light-modal')).toBeVisible();
  await expectTrappedModal(page, { steps: 12 });

  await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'BrowserBack', keyCode: 461, bubbles: true, cancelable: true }));
  });
  await expectAppInteractive(page);
  expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe(lightLabel);
});

test('Settings confirmation errors populate polite status region after panel re-mounts', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#status')).toHaveText('Demo · no real devices');
  await page.evaluate(() => localStorage.setItem('house-control-ha-encrypted-v1', '{}'));
  await openSettings(page);

  const status = page.locator('.sync-panel > [role="status"]');
  await expect(status).toHaveAttribute('aria-live', 'polite');
  await expect(status).toHaveAttribute('aria-atomic', 'true');

  await page.getByRole('button', { name: 'Reset bundled demo' }).click();
  await expect(page.locator('#webos-confirm-description')).toBeVisible();

  const timeline = page.evaluate(() => new Promise((resolve) => {
    const dialog = document.querySelector('.modal-backdrop');
    const events = [];
    const observer = new MutationObserver(() => {
      const msg = dialog?.querySelector('.sync-panel > [role="status"]');
      if (msg) {
        const text = msg.textContent || '';
        if (!events.length || events[events.length - 1].text !== text) {
          events.push({ connected: msg.isConnected, text });
        }
        if (text) {
          observer.disconnect();
          resolve(events);
        }
      }
    });
    observer.observe(dialog, { childList: true, characterData: true, subtree: true });
  }));

  await page.getByRole('button', { name: 'Reset bundled demo' }).click();
  await expect(status).toHaveText('Protected Home Assistant storage is unavailable.');
  expect(await timeline).toEqual([
    { connected: true, text: '' },
    { connected: true, text: 'Protected Home Assistant storage is unavailable.' },
  ]);
});

test('failed Home Assistant setup preserves modal focus and Tab order on Connect Home Assistant', async ({ page }) => {
  await gotoApp(page);
  await openSettings(page);

  const form = page.locator('.login-form');
  await form.locator('input[type="text"]').fill('http://127.0.0.1:1');
  await form.locator('input[type="password"]').fill('invalid-token');

  const submit = page.getByRole('button', { name: 'Connect Home Assistant' });
  await submit.focus();
  await page.keyboard.press('Enter');

  // After failure, focus is restored to Connect Home Assistant rather than dropping to BODY.
  await expect(form.locator('[role="status"]')).not.toHaveText('');
  await expect(form.locator('[role="status"]')).not.toHaveText('Connecting to Home Assistant…');
  await expect(submit).toBeEnabled();
  await expect(submit).toBeFocused();

  // Next Tab moves to the next control after submit (Import floor plan JSON), not OLED Dark.
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Import floor plan JSON');
});

test('toast live region stays on document.body outside inert #app across modals and rebootHome', async ({ page }) => {
  await gotoApp(page);

  const toast = page.locator('body > #toast');
  await expect(toast).toHaveCount(1);
  await expect(page.locator('#app #toast')).toHaveCount(0);
  await expect(toast).toHaveAttribute('role', 'status');
  await expect(toast).toHaveAttribute('aria-live', 'polite');
  await expect(toast).toHaveAttribute('aria-atomic', 'true');

  // Opening a modal marks #app inert and aria-hidden, but #toast remains exposed on document.body.
  await openSettings(page);
  const modalToastState = await page.evaluate(() => {
    const app = document.querySelector('#app');
    const toastEl = document.querySelector('#toast');
    return {
      appInert: Boolean(app?.inert),
      appAriaHidden: app?.getAttribute('aria-hidden'),
      toastParentTag: toastEl?.parentElement?.tagName,
      inApp: Boolean(app?.contains(toastEl)),
      hiddenOrInertAncestor: Boolean(toastEl?.closest('[inert], [aria-hidden="true"]')),
    };
  });
  expect(modalToastState).toEqual({
    appInert: true,
    appAriaHidden: 'true',
    toastParentTag: 'BODY',
    inApp: false,
    hiddenOrInertAncestor: false,
  });

  // Triggering rebootHome() via Reset bundled demo keeps a single #toast on document.body.
  await page.getByRole('button', { name: 'Reset bundled demo' }).click();
  await expect(page.locator('#webos-confirm-description')).toBeVisible();
  await page.getByRole('button', { name: 'Reset bundled demo' }).click();
  await expectAppInteractive(page);

  await expect(page.locator('#toast')).toHaveCount(1);
  await expect(toast).toHaveCount(1);
  await expect(page.locator('#app #toast')).toHaveCount(0);
  await expect(toast).toHaveAttribute('role', 'status');
  await expect(toast).toHaveAttribute('aria-live', 'polite');
  await expect(toast).toHaveAttribute('aria-atomic', 'true');

  // Live announcements continue working after rebootHome().
  await page.locator('#orbit').click();
  await expect(toast).toHaveClass(/\bvisible\b/);
  await expect(toast).toContainText('Arrow keys rotate');
});
