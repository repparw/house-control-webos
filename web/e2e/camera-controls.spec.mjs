import { expect, test } from '@playwright/test';
import { gotoApp } from './helpers.mjs';

const readPoint = page => page.evaluate(() => window.__houseTV?.world?.project?.({ x: 2, y: 1, z: 2 }) ?? null);
const moved = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0);

async function waitSettled(page) {
  let prev = await readPoint(page);
  let stable = 0;
  await expect.poll(async () => {
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.waitForTimeout(100);
    const cur = await readPoint(page);
    stable = prev && cur && moved(prev, cur) < 0.0005 ? stable + 1 : 0;
    prev = cur;
    return stable;
  }, { timeout: 15_000, intervals: [50] }).toBeGreaterThanOrEqual(3);
  return prev;
}

test('Explore in 3D supports keyboard orbit, zoom (+/-), reset (0), and exit', async ({ page }) => {
  await gotoApp(page);

  const orbit = page.locator('#orbit');
  await expect(orbit).not.toHaveClass(/active/);
  await orbit.click();
  await expect(orbit).toHaveClass(/active/);

  // Wait for the intro camera sweep to truly settle across multiple rendered frames.
  const initial = await waitSettled(page);
  await page.keyboard.press('+');
  await page.keyboard.press('+');
  await expect.poll(async () => moved(initial, await readPoint(page)), { timeout: 10_000 }).toBeGreaterThan(0.005);

  const zoomedIn = await readPoint(page);
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  await expect.poll(async () => moved(zoomedIn, await readPoint(page)), { timeout: 10_000 }).toBeGreaterThan(0.005);

  await page.keyboard.press('0');
  await expect.poll(async () => moved(initial, await readPoint(page)), { timeout: 15_000 }).toBeLessThan(0.005);

  await page.keyboard.press('Escape');
  await expect(orbit).not.toHaveClass(/active/);
});
