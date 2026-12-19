// Smoke test for the shared E2E helpers: theme switching, light modal opening,
// keyboard focus-visible state after pointer clicks, and horizontal overflow check.
import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, focusVisible, gotoApp, openFirstLightModal, selectTheme } from './helpers.mjs';

test('shared E2E helpers switch themes, open the light modal, set focus-visible, and verify no overflow', async ({ page }) => {
  await gotoApp(page);
  await expectNoHorizontalOverflow(page);

  await selectTheme(page, 'light');
  await expectNoHorizontalOverflow(page);
  await selectTheme(page, 'oled');

  // Verify focusVisible establishes :focus-visible even immediately after pointer clicks.
  await focusVisible(page, page.locator('.light-row').first());

  const modal = await openFirstLightModal(page);
  await expect(modal.locator('.light-power')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await modal.getByRole('button', { name: 'Back' }).click();
  await expect(modal).toHaveCount(0);
});
