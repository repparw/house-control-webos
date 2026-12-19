// Verifies semantic non-text contrast tokens and state rules apply across OLED Dark and Light themes.
// Numeric WCAG ratio helpers live in web/e2e/contrast.mjs (#21); this spec checks computed styles directly.
import { expect, test } from '@playwright/test';
import { gotoApp, openSettings } from './helpers.mjs';

test('applies semantic non-text contrast tokens in OLED Dark and Light themes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoApp(page);

  // OLED Dark: true black canvas, subtle glass button borders, high-contrast toggles & muted icons.
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(0, 0, 0)');
  if (await page.locator('.light-row:not(.on)').count() === 0) await page.locator('.light-row.on').first().click();

  await expect(page.locator('.sync-button')).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.14)');
  await expect(page.locator('.light-row:not(.on) .light-icon').first()).toHaveCSS('color', 'rgba(240, 240, 243, 0.62)');
  await expect(page.locator('.light-row:not(.on) .toggle').first()).toHaveCSS('background-color', 'rgb(102, 108, 120)');
  await expect(page.locator('.light-row.on .toggle').first()).toHaveCSS('background-color', 'rgb(52, 199, 89)');
  await expect(page.locator('.light-row.on .toggle i').first()).toHaveCSS('background-color', 'rgb(11, 18, 14)');

  // Keyboard focus-visible switches the focused on-state toggle to deepened green + white knob on white card.
  await page.keyboard.press('Tab');
  await page.locator('.light-row.on').first().focus();
  await expect(page.locator('.light-row.on:focus-visible .toggle')).toHaveCSS('background-color', 'rgb(27, 127, 54)');
  await expect(page.locator('.light-row.on:focus-visible .toggle i')).toHaveCSS('background-color', 'rgb(255, 255, 255)');

  // Settings form inputs keep >= 3:1 border contrast in both themes while switching to Light.
  await openSettings(page);
  await expect(page.locator('.login-form input').first()).toHaveCSS('border-top-color', 'rgba(255, 255, 255, 0.38)');
  await page.locator('.appearance-option[data-appearance="light"]').click();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('day');
  await expect(page.locator('.login-form input').first()).toHaveCSS('border-top-color', 'rgba(29, 29, 31, 0.58)');
  await page.getByRole('button', { name: 'Back' }).click();

  // Light: deepened on-state toggle, muted icon, and light control surface on off-state climate .power.
  await expect(page.locator('.light-row:not(.on) .light-icon').first()).toHaveCSS('color', 'rgba(29, 29, 31, 0.64)');
  await expect(page.locator('.light-row.on .toggle').first()).toHaveCSS('background-color', 'rgb(27, 127, 54)');
  await expect(page.locator('.light-row.on .toggle i').first()).toHaveCSS('background-color', 'rgb(255, 255, 255)');

  await page.locator('.device-filter[data-kind="acs"]').click();
  if (await page.locator('.climate-card:not(.on)').count() === 0) {
    await page.locator('.climate-card.on .power').first().click();
  }
  const offPower = page.locator('.climate-card:not(.on) .power').first();
  await expect(offPower).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.8)');
  await expect(offPower).toHaveCSS('border-top-color', 'rgba(29, 29, 31, 0.58)');
});
