import { expect, test } from '@playwright/test';
import { gotoApp } from './helpers.mjs';

test('exposes ARIA states, landmarks, hidden icons, and polite live readouts', async ({ page }) => {
  await gotoApp(page);

  await expect(page.locator('svg').first()).toBeAttached();
  await expect(page.locator('svg:not([aria-hidden="true"]), svg:not([focusable="false"])')).toHaveCount(0);

  await expect(page.getByRole('img', { name: 'Interactive 3D home model' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Devices' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Scenes' })).toBeVisible();

  const orbit = page.locator('#orbit');
  await expect(orbit).toHaveAttribute('aria-pressed', 'false');
  await orbit.click();
  await expect(orbit).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(orbit).toHaveAttribute('aria-pressed', 'false');

  const status = page.locator('#status');
  await expect(status).toHaveAttribute('role', 'status');
  await expect(status).toHaveAttribute('aria-live', 'polite');
  await expect(status).toHaveAttribute('aria-atomic', 'true');
  await expect(page.locator('.stage > [role="status"][aria-live="polite"][aria-atomic="true"]')).toHaveCount(1);

  const statusMutations = await page.evaluate(async () => {
    const target = document.querySelector('#status');
    let count = 0;
    const observer = new MutationObserver(() => { count += 1; });
    observer.observe(target, { childList: true, characterData: true, subtree: true });
    window.dispatchEvent(new Event('weboshomechange'));
    await new Promise(r => setTimeout(r, 100));
    observer.disconnect();
    return count;
  });
  expect(statusMutations).toBe(0);

  await page.locator('[data-kind="acs"]').click();
  const temp = page.locator('.temperature').first();
  await expect(temp).toHaveAttribute('role', 'status');
  await expect(temp).toHaveAttribute('aria-live', 'polite');
  await expect(temp).toHaveAttribute('aria-atomic', 'true');

  const mutations = await page.evaluate(async () => {
    const target = document.querySelector('.temperature');
    let count = 0;
    const observer = new MutationObserver(() => { count += 1; });
    observer.observe(target, { childList: true, characterData: true, subtree: true });
    window.dispatchEvent(new Event('weboshomechange'));
    await new Promise(r => setTimeout(r, 100));
    const afterNoop = count;
    document.querySelector('.climate-card [aria-label^="Raise "][aria-label$=" temperature"]').click();
    await new Promise(r => setTimeout(r, 100));
    observer.disconnect();
    return [afterNoop, count];
  });
  expect(mutations).toEqual([0, 1]);
});

test('mounts 3D fallback notice inside a pre-mounted polite live container', async ({ page }) => {
  await page.route('**/assets/world-*.js', route => route.abort());
  await gotoApp(page);

  const container = page.locator('.stage > [role="status"][aria-live="polite"][aria-atomic="true"]');
  await expect(container).toHaveCount(1);
  const notice = container.locator('.render-error');
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText('3D is unavailable on this device. You can still use the Devices and Scenes controls.');
});
