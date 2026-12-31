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
  const toolbar = page.locator('#camera-controls');
  await expect(orbit).not.toHaveClass(/active/);
  await orbit.click();
  await expect(orbit).toHaveClass(/active/);
  await expect(orbit).toBeFocused();

  // Wait for the intro camera sweep to truly settle across multiple rendered frames.
  const initial = await waitSettled(page);
  await page.keyboard.press('+');
  await page.keyboard.press('+');
  await expect.poll(async () => moved(initial, await readPoint(page)), { timeout: 10_000 }).toBeGreaterThan(0.005);

  const zoomedIn = await readPoint(page);
  const rotateLeft = toolbar.getByRole('button', { name: 'Rotate left' });
  await rotateLeft.focus();
  await expect(rotateLeft).toBeFocused();
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  await expect.poll(async () => moved(zoomedIn, await readPoint(page)), { timeout: 10_000 }).toBeGreaterThan(0.005);

  // Focusing a room tab outside .stage-controls must ignore +, -, and 0.
  const awayFromInitial = await waitSettled(page);
  expect(moved(initial, awayFromInitial)).toBeGreaterThan(0.005);
  const roomTab = page.locator('[data-room="all"]');
  await roomTab.focus();
  await expect(roomTab).toBeFocused();
  for (const key of ['+', '-', '0']) {
    await page.keyboard.press(key);
  }
  const afterRoomTabKeys = await waitSettled(page);
  expect(moved(awayFromInitial, afterRoomTabKeys)).toBeLessThan(0.005);
  expect(moved(initial, afterRoomTabKeys)).toBeGreaterThan(0.005);
  await expect(roomTab).toBeFocused();

  // Ctrl/Meta with +, -, and 0 on #orbit must not prevent default (browser zoom passthrough).
  await orbit.focus();
  await expect(orbit).toBeFocused();
  const preventedWithModifiers = await page.evaluate(() => {
    const results = [];
    for (const mod of ['ctrlKey', 'metaKey']) {
      for (const key of ['+', '-', '0']) {
        const event = new KeyboardEvent('keydown', { key, [mod]: true, bubbles: true, cancelable: true });
        document.activeElement?.dispatchEvent(event);
        results.push({ mod, key, prevented: event.defaultPrevented });
      }
    }
    return results;
  });
  expect(preventedWithModifiers.filter(r => r.prevented)).toEqual([]);

  await page.keyboard.press('0');
  await expect.poll(async () => moved(initial, await readPoint(page)), { timeout: 15_000 }).toBeLessThan(0.005);

  await page.keyboard.press('Escape');
  await expect(orbit).not.toHaveClass(/active/);
});

test('Explore in 3D exposes single-pointer camera toolbar buttons for orbit, zoom, and reset', async ({ page }) => {
  await gotoApp(page);

  const orbit = page.locator('#orbit');
  const toolbar = page.locator('#camera-controls');
  await expect(toolbar).toBeHidden();
  await expect(toolbar).toHaveAttribute('role', 'toolbar');
  await expect(toolbar).toHaveAttribute('aria-label', '3D camera controls');

  await orbit.click();
  await expect(toolbar).toBeVisible();

  const buttons = toolbar.locator('.camera-button');
  await expect(buttons).toHaveCount(7);
  for (let i = 0; i < 7; i++) {
    const box = await buttons.nth(i).boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(24);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
  }

  const rotateLeft = toolbar.getByRole('button', { name: 'Rotate left' });
  const tiltUp = toolbar.getByRole('button', { name: 'Tilt up' });
  const zoomIn = toolbar.getByRole('button', { name: 'Zoom in' });
  const zoomOut = toolbar.getByRole('button', { name: 'Zoom out' });
  const resetView = toolbar.getByRole('button', { name: 'Reset view' });

  const initial = await waitSettled(page);
  await rotateLeft.click();
  await rotateLeft.click();
  await tiltUp.click();
  await expect.poll(async () => moved(initial, await readPoint(page)), { timeout: 10_000 }).toBeGreaterThan(0.005);

  const rotated = await readPoint(page);
  for (let i = 0; i < 5; i++) await zoomIn.click();
  await expect(zoomIn).toBeDisabled();
  await expect(zoomOut).toBeEnabled();
  await expect.poll(async () => moved(rotated, await readPoint(page)), { timeout: 10_000 }).toBeGreaterThan(0.005);

  for (let i = 0; i < 7; i++) await zoomOut.click();
  await expect(zoomOut).toBeDisabled();
  await expect(zoomIn).toBeEnabled();

  await resetView.click();
  await expect(zoomIn).toBeEnabled();
  await expect(zoomOut).toBeEnabled();
  await expect.poll(async () => moved(initial, await readPoint(page)), { timeout: 15_000 }).toBeLessThan(0.005);

  // Enter on a focused .camera-button activates the button without exiting 3D mode.
  await rotateLeft.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(orbit).toHaveClass(/active/);
  await expect(orbit).toHaveAttribute('aria-pressed', 'true');
  await expect(toolbar).toBeVisible();
  await expect.poll(async () => moved(initial, await readPoint(page)), { timeout: 10_000 }).toBeGreaterThan(0.005);

  // Enter on focused #all-off exits 3D mode without turning off the lights.
  const firstLight = page.locator('.light-row:not(:disabled)').first();
  if ((await page.locator('.light-row.on').count()) === 0) {
    await firstLight.click();
    await expect(page.locator('.light-row.on')).not.toHaveCount(0);
  }
  const lightsOnBefore = await page.locator('.light-row.on').count();
  const allOff = page.locator('#all-off');
  await allOff.focus();
  await page.keyboard.press('Enter');
  await expect(toolbar).toBeHidden();
  await expect(orbit).not.toHaveClass(/active/);
  await expect(orbit).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.light-row.on')).toHaveCount(lightsOnBefore);

  // Enter on a focused enabled .light-row exits 3D mode without toggling the row on keyup.
  await orbit.click();
  await expect(toolbar).toBeVisible();
  const rowPressedBefore = await firstLight.getAttribute('aria-pressed');
  const demoLightsBefore = await page.evaluate(() => structuredClone(window.__houseTV.state.lights));
  await firstLight.focus();
  await page.keyboard.press('Enter');
  await expect(toolbar).toBeHidden();
  await expect(orbit).not.toHaveClass(/active/);
  await expect(orbit).toHaveAttribute('aria-pressed', 'false');
  await expect(firstLight).toHaveAttribute('aria-pressed', rowPressedBefore);
  expect(await page.evaluate(() => window.__houseTV.state.lights)).toEqual(demoLightsBefore);

  // Back (461) still exits 3D mode from the camera toolbar and restores focus to #orbit.
  await orbit.click();
  await expect(toolbar).toBeVisible();
  await rotateLeft.focus();
  await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Unidentified', keyCode: 461, bubbles: true, cancelable: true }));
  });
  await expect(toolbar).toBeHidden();
  await expect(orbit).not.toHaveClass(/active/);
  await expect(orbit).toHaveAttribute('aria-pressed', 'false');
  await expect(orbit).toBeFocused();

  await orbit.click();
  await expect(toolbar).toBeVisible();
  await rotateLeft.focus();
  await page.keyboard.press('Escape');
  await expect(toolbar).toBeHidden();
  await expect(orbit).not.toHaveClass(/active/);
  await expect(orbit).toHaveAttribute('aria-pressed', 'false');
  await expect(orbit).toBeFocused();
});

test('camera buttons stay inside the stage on narrow and TV layouts', async ({ page }) => {
  await gotoApp(page);
  await page.locator('#orbit').click();
  const buttons = page.locator('#camera-controls .camera-button');
  await expect(buttons).toHaveCount(7);
  for (const [width, height] of [[320, 256], [768, 432], [960, 540], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    const outside = await buttons.evaluateAll(nodes => {
      const stage = document.querySelector('.stage').getBoundingClientRect();
      return nodes.filter(node => {
        const box = node.getBoundingClientRect();
        return box.width < 24 || box.height < 24 || box.left < stage.left || box.right > stage.right
          || box.top < stage.top || box.bottom > stage.bottom;
      }).map(node => node.getAttribute('aria-label'));
    });
    expect(outside, `camera buttons outside the stage at ${width}×${height}`).toEqual([]);
  }
});

test('camera zoom bounds transfer keyboard focus to the opposite zoom button without exiting orbit mode', async ({ page }) => {
  await gotoApp(page);
  const orbit = page.locator('#orbit');
  const toolbar = page.locator('#camera-controls');
  await orbit.click();
  await expect(toolbar).toBeVisible();

  const zoomIn = toolbar.getByRole('button', { name: 'Zoom in' });
  const zoomOut = toolbar.getByRole('button', { name: 'Zoom out' });

  await zoomIn.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Enter');
  await expect(zoomIn).toBeDisabled();
  await expect(zoomOut).toBeFocused();
  expect(await zoomOut.evaluate(el => el.matches(':focus-visible'))).toBe(true);
  await expect(orbit).toHaveClass(/active/);
  await expect(toolbar).toBeVisible();

  // Pressing Enter again operates the newly focused Zoom out button instead of exiting orbit mode.
  await page.keyboard.press('Enter');
  await expect(orbit).toHaveClass(/active/);
  await expect(toolbar).toBeVisible();
  await expect(zoomIn).toBeEnabled();

  for (let i = 0; i < 6; i++) await page.keyboard.press('Enter');
  await expect(zoomOut).toBeDisabled();
  await expect(zoomIn).toBeFocused();
  expect(await zoomIn.evaluate(el => el.matches(':focus-visible'))).toBe(true);
  await expect(orbit).toHaveClass(/active/);
  await expect(toolbar).toBeVisible();
});

test('holding Enter past camera zoom bounds guards repeated activation on the opposite zoom button until release', async ({ page }) => {
  await gotoApp(page);
  const orbit = page.locator('#orbit');
  const toolbar = page.locator('#camera-controls');
  await orbit.click();
  await expect(toolbar).toBeVisible();

  const zoomIn = toolbar.getByRole('button', { name: 'Zoom in' });
  const zoomOut = toolbar.getByRole('button', { name: 'Zoom out' });

  // Hold Enter across the minZoom bound: 5th keydown transfers focus to Zoom out,
  // and 6th/7th repeated keydowns must not immediately zoom back out before keyup.
  await zoomIn.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.down('Enter');
  await expect(zoomIn).toBeDisabled();
  await expect(zoomOut).toBeFocused();

  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await expect(zoomIn).toBeDisabled();
  await expect(zoomOut).toBeFocused();
  await expect(orbit).toHaveClass(/active/);
  await expect(toolbar).toBeVisible();

  await page.keyboard.up('Enter');

  // After release, a fresh Enter press activates Zoom out and re-enables Zoom in.
  await page.keyboard.press('Enter');
  await expect(zoomIn).toBeEnabled();
  await expect(zoomOut).toBeFocused();
  await expect(orbit).toHaveClass(/active/);

  // Same guard in reverse when holding Enter past maxZoom onto Zoom in.
  for (let i = 0; i < 6; i++) await page.keyboard.down('Enter');
  await expect(zoomOut).toBeDisabled();
  await expect(zoomIn).toBeFocused();

  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await expect(zoomOut).toBeDisabled();
  await expect(zoomIn).toBeFocused();
  await expect(orbit).toHaveClass(/active/);

  await page.keyboard.up('Enter');
  await page.keyboard.press('Enter');
  await expect(zoomOut).toBeEnabled();
  await expect(zoomIn).toBeFocused();
});
