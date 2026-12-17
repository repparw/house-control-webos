// Accessibility semantics for the packaged webOS UI: decorative Lucide SVG
// hiding, 3D canvas image role, orbit toggle pressed state, named landmarks,
// and polite live regions with guarded DOM writes.
import { expect, test } from '@playwright/test';
import { gotoApp } from './helpers.mjs';

async function assertAllSvgsHidden(page) {
  const svgs = await page.evaluate(() =>
    [...document.querySelectorAll('svg')].map(svg => ({
      ariaHidden: svg.getAttribute('aria-hidden'),
      focusable: svg.getAttribute('focusable'),
    })),
  );
  expect(svgs.length).toBeGreaterThan(0);
  for (const svg of svgs) {
    expect(svg.ariaHidden).toBe('true');
    expect(svg.focusable).toBe('false');
  }
}

test('exposes ARIA states, landmarks, hidden icons, and polite live readouts', async ({ page }) => {
  await gotoApp(page);

  // Decorative Lucide icons are hidden from assistive tech and non-focusable.
  await assertAllSvgsHidden(page);

  // 3D canvas exposes role="img" and its accessible label.
  const canvas = page.locator('canvas#world');
  await expect(canvas).toHaveAttribute('role', 'img');
  await expect(canvas).toHaveAttribute('aria-label', 'Interactive 3D home model');
  await expect(page.getByRole('img', { name: 'Interactive 3D home model' })).toBeVisible();

  // Named landmarks for Devices sidebar and Scenes region.
  const controlsAside = page.locator('aside.controls');
  await expect(controlsAside).toHaveAttribute('aria-labelledby', 'controls-heading');
  await expect(page.locator('#controls-heading')).toHaveText('Devices');
  await expect(page.getByRole('complementary', { name: 'Devices' })).toBeVisible();

  const scenesSection = page.locator('section.scenes');
  await expect(scenesSection).toHaveAttribute('aria-labelledby', 'scenes-heading');
  await expect(page.locator('#scenes-heading')).toHaveText('Scenes');
  await expect(page.getByRole('region', { name: 'Scenes' })).toBeVisible();

  // #orbit toggle synchronizes aria-pressed on click and on Back/Escape.
  const orbit = page.locator('#orbit');
  await expect(orbit).toHaveAttribute('aria-pressed', 'false');
  await orbit.click();
  await expect(orbit).toHaveAttribute('aria-pressed', 'true');
  await orbit.click();
  await expect(orbit).toHaveAttribute('aria-pressed', 'false');
  await orbit.click();
  await expect(orbit).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(orbit).toHaveAttribute('aria-pressed', 'false');

  // Climate target temperature readout uses polite status semantics and skips unchanged writes.
  await page.locator('[data-kind="acs"]').click();
  const temp = page.locator('.temperature').first();
  await expect(temp).toBeVisible();
  await expect(temp).toHaveAttribute('role', 'status');
  await expect(temp).toHaveAttribute('aria-live', 'polite');
  await expect(temp).toHaveAttribute('aria-atomic', 'true');
  await assertAllSvgsHidden(page);

  // Observe mutations on .temperature across an unchanged home update vs a real step change.
  await page.evaluate(() => {
    const target = document.querySelector('.temperature');
    window.__tempMutations = 0;
    window.__tempObserver = new MutationObserver(() => { window.__tempMutations += 1; });
    window.__tempObserver.observe(target, { childList: true, characterData: true, subtree: true });
  });
  await page.evaluate(() => window.dispatchEvent(new Event('weboshomechange')));
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => window.__tempMutations)).toBe(0);

  const initialTemp = await temp.textContent();
  await page.locator('.climate-card').first().getByRole('button', { name: 'Raise temperature' }).click();
  await expect(temp).not.toHaveText(initialTemp);
  expect(await page.evaluate(() => window.__tempMutations)).toBe(1);
  await page.evaluate(() => window.__tempObserver.disconnect());

  // Light modal readouts expose polite status semantics and keep icons hidden.
  await page.locator('[data-kind="lights"]').click();
  const firstLight = page.locator('.light-row').first();
  await firstLight.focus();
  await page.keyboard.down('Enter');
  await page.waitForTimeout(600);
  await page.keyboard.up('Enter');
  await expect(page.locator('.light-modal')).toBeVisible();
  await assertAllSvgsHidden(page);

  const readouts = page.locator('.light-modal .light-readout');
  const count = await readouts.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    await expect(readouts.nth(i)).toHaveAttribute('role', 'status');
    await expect(readouts.nth(i)).toHaveAttribute('aria-live', 'polite');
    await expect(readouts.nth(i)).toHaveAttribute('aria-atomic', 'true');
  }
});
