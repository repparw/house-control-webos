// Single-pointer 3D camera controls and keyboard zoom/reset shortcuts when
// Explore in 3D mode is active.
import { expect, test } from '@playwright/test';
import { gotoApp } from './helpers.mjs';

async function readProjectedPoint(page) {
  return page.evaluate(() => window.__houseTV?.world?.project?.({ x: 2, y: 1, z: 2 }) ?? null);
}

function pointDelta(a, b) {
  if (!a || !b) return 0;
  return Math.hypot(a.x - b.x, a.y - b.y);
}

test('Explore in 3D reveals single-pointer camera controls and shifts the 3D view', async ({ page }) => {
  await gotoApp(page);

  const orbit = page.locator('#orbit');
  const group = page.getByRole('group', { name: '3D camera controls' });

  await expect(orbit).toHaveAttribute('aria-expanded', 'false');
  await expect(group).toBeHidden();

  await orbit.click();
  await expect(orbit).toHaveAttribute('aria-expanded', 'true');
  await expect(group).toBeVisible();

  const buttons = group.getByRole('button');
  await expect(buttons).toHaveCount(7);
  for (const label of ['Rotate left', 'Rotate right', 'Tilt up', 'Tilt down', 'Zoom in', 'Zoom out', 'Reset view']) {
    const button = group.getByRole('button', { name: label });
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(24);
    expect(box.height).toBeGreaterThanOrEqual(24);
  }

  // Wait for the initial intro camera sweep to settle so projected deltas reflect our clicks.
  await expect.poll(async () => {
    const first = await readProjectedPoint(page);
    await page.waitForTimeout(150);
    const second = await readProjectedPoint(page);
    return first && second ? pointDelta(first, second) : 1;
  }, { timeout: 10_000 }).toBeLessThan(0.002);

  const beforeRotate = await readProjectedPoint(page);
  expect(beforeRotate).not.toBeNull();

  const rotateRight = group.getByRole('button', { name: 'Rotate right' });
  await rotateRight.click();
  await rotateRight.click();
  await rotateRight.click();

  await expect.poll(async () => pointDelta(beforeRotate, await readProjectedPoint(page)), { timeout: 5_000 })
    .toBeGreaterThan(0.005);

  const beforeZoom = await readProjectedPoint(page);
  const zoomIn = group.getByRole('button', { name: 'Zoom in' });
  await zoomIn.click();
  await zoomIn.click();

  await expect.poll(async () => pointDelta(beforeZoom, await readProjectedPoint(page)), { timeout: 5_000 })
    .toBeGreaterThan(0.005);

  // Focusing a camera button and pressing Enter activates it instead of exiting 3D mode.
  await zoomIn.focus();
  await page.keyboard.press('Enter');
  await expect(group).toBeVisible();

  // Keyboard zoom/reset shortcuts work while orbiting.
  await page.keyboard.press('0');
  await expect(zoomIn).toBeEnabled();

  // Pressing Escape hides the overlay and returns focus to #orbit.
  await page.keyboard.press('Escape');
  await expect(group).toBeHidden();
  await expect(orbit).toHaveAttribute('aria-expanded', 'false');
  await expect(orbit).toBeFocused();
});
