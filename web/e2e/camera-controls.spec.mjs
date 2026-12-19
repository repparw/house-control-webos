import { expect, test } from '@playwright/test';
import { gotoApp } from './helpers.mjs';

const readPoint = page => page.evaluate(() => window.__houseTV?.world?.project?.({ x: 2, y: 1, z: 2 }) ?? null);
const moved = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0);

test('Explore in 3D reveals camera controls, shifts the 3D view, and supports zoom/reset keys', async ({ page }) => {
  await gotoApp(page);

  const orbit = page.locator('#orbit');
  const group = page.getByRole('group', { name: '3D camera controls' });
  await expect(orbit).toHaveAttribute('aria-expanded', 'false');
  await expect(group).toBeHidden();

  await orbit.click();
  await expect(orbit).toHaveAttribute('aria-expanded', 'true');
  await expect(group.getByRole('button')).toHaveCount(7);

  // Wait for the intro camera sweep to settle.
  await expect.poll(async () => {
    const a = await readPoint(page);
    await page.waitForTimeout(150);
    return moved(a, await readPoint(page));
  }, { timeout: 10_000 }).toBeLessThan(0.002);

  const beforeRotate = await readPoint(page);
  const rotateRight = group.getByRole('button', { name: 'Rotate right' });
  await rotateRight.click();
  await rotateRight.click();
  await expect.poll(async () => moved(beforeRotate, await readPoint(page))).toBeGreaterThan(0.005);

  const beforeZoom = await readPoint(page);
  const zoomIn = group.getByRole('button', { name: 'Zoom in' });
  await zoomIn.click();
  await zoomIn.click();
  await expect.poll(async () => moved(beforeZoom, await readPoint(page))).toBeGreaterThan(0.005);

  // Focused camera button activates on Enter without closing; 0 resets zoom; Escape exits and restores focus.
  await zoomIn.focus();
  await page.keyboard.press('Enter');
  await expect(group).toBeVisible();
  await page.keyboard.press('0');
  await expect(zoomIn).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(group).toBeHidden();
  await expect(orbit).toHaveAttribute('aria-expanded', 'false');
  await expect(orbit).toBeFocused();
});
