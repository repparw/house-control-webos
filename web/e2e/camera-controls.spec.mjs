import { expect, test } from '@playwright/test';
import { gotoApp } from './helpers.mjs';

const readPoint = page => page.evaluate(() => window.__houseTV?.world?.project?.({ x: 2, y: 1, z: 2 }) ?? null);
const moved = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0);

test('Explore in 3D supports keyboard orbit, zoom (+/-), reset (0), and exit', async ({ page }) => {
  await gotoApp(page);

  const orbit = page.locator('#orbit');
  await expect(orbit).not.toHaveClass(/active/);
  await orbit.click();
  await expect(orbit).toHaveClass(/active/);

  // Wait for the intro camera sweep to settle.
  await expect.poll(async () => {
    const a = await readPoint(page);
    await page.waitForTimeout(150);
    return moved(a, await readPoint(page));
  }, { timeout: 10_000 }).toBeLessThan(0.002);

  const initial = await readPoint(page);
  await page.keyboard.press('+');
  await page.keyboard.press('+');
  await expect.poll(async () => moved(initial, await readPoint(page))).toBeGreaterThan(0.005);

  const zoomedIn = await readPoint(page);
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  await expect.poll(async () => moved(zoomedIn, await readPoint(page))).toBeGreaterThan(0.005);

  await page.keyboard.press('0');
  await expect.poll(async () => moved(initial, await readPoint(page))).toBeLessThan(0.005);

  await page.keyboard.press('Escape');
  await expect(orbit).not.toHaveClass(/active/);
});
