// Reflow and responsive layout verification across narrow/zoomed viewports
// (320x568, 320x256, 640x360) and TV viewports (1280x720, 1920x1080).
import { expect, test } from '@playwright/test';
import { gotoApp, planFile } from './helpers.mjs';

const NARROW_VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 320, height: 256 },
  { width: 640, height: 360 },
];

async function expectNoHorizontalOverflow(page, panelSelector) {
  const metrics = await page.evaluate((selector) => {
    const doc = document.documentElement;
    const panel = selector ? document.querySelector(selector) : null;
    return {
      docScrollWidth: doc.scrollWidth,
      innerWidth: window.innerWidth,
      panelScrollWidth: panel ? panel.scrollWidth : 0,
      panelClientWidth: panel ? panel.clientWidth : 0,
      panelFound: Boolean(panel),
    };
  }, panelSelector);

  expect(metrics.docScrollWidth, `document overflow for ${panelSelector || 'home'}`).toBeLessThanOrEqual(metrics.innerWidth);
  if (panelSelector) {
    expect(metrics.panelFound, `${panelSelector} should be mounted`).toBe(true);
    expect(metrics.panelScrollWidth, `${panelSelector} internal horizontal overflow`).toBeLessThanOrEqual(metrics.panelClientWidth);
  }
}

async function openFirstLightModal(page) {
  const row = page.locator('.light-row').first();
  await expect(row).toBeVisible();
  await row.focus();
  await page.keyboard.down('Enter');
  await page.waitForTimeout(550);
  await page.keyboard.up('Enter');
  await expect(page.locator('.light-modal')).toBeVisible();
}

for (const viewport of NARROW_VIEWPORTS) {
  test(`reflows home and all modals without horizontal overflow at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await gotoApp(page);

    // Home view: zero horizontal overflow and stacked layout with full-width stage.
    await expectNoHorizontalOverflow(page, null);
    const homeMetrics = await page.evaluate(() => {
      const layout = document.querySelector('.layout');
      const stage = document.querySelector('.stage');
      const layoutStyle = getComputedStyle(layout);
      const bodyStyle = getComputedStyle(document.body);
      return {
        display: layoutStyle.display,
        flexDirection: layoutStyle.flexDirection,
        bodyOverflowY: bodyStyle.overflowY,
        stageWidth: stage.getBoundingClientRect().width,
      };
    });
    expect(homeMetrics.display).toBe('flex');
    expect(homeMetrics.flexDirection).toBe('column');
    expect(homeMetrics.bodyOverflowY).not.toBe('hidden');
    expect(homeMetrics.stageWidth).toBeGreaterThanOrEqual(280);

    // Settings modal: bounded height, vertical scrolling, zero horizontal overflow, reachable actions.
    await page.getByRole('button', { name: 'Sync & connect' }).click();
    await expect(page.locator('.sync-panel')).toBeVisible();
    await expectNoHorizontalOverflow(page, '.sync-panel');

    const settingsMetrics = await page.evaluate(() => {
      const panel = document.querySelector('.sync-panel');
      const style = getComputedStyle(panel);
      const rect = panel.getBoundingClientRect();
      return {
        overflowY: style.overflowY,
        height: rect.height,
        width: rect.width,
        innerHeight: window.innerHeight,
      };
    });
    expect(settingsMetrics.overflowY).toBe('auto');
    expect(settingsMetrics.height).toBeLessThanOrEqual(settingsMetrics.innerHeight);

    for (const label of ['Back to home', 'Reset bundled demo', 'About', 'Support']) {
      const btn = page.getByRole('button', { name: label });
      await btn.scrollIntoViewIfNeeded();
      await expect(btn).toBeVisible();
      const box = await btn.boundingBox();
      expect(box, `${label} bounding box`).not.toBeNull();
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
    }

    // About modal
    await page.getByRole('button', { name: 'About' }).click();
    await expect(page.locator('.info-panel')).toBeVisible();
    await expectNoHorizontalOverflow(page, '.info-panel');
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page.locator('.login-form')).toBeVisible();

    // Support modal
    const supportBtn = page.getByRole('button', { name: 'Support' });
    await supportBtn.scrollIntoViewIfNeeded();
    await supportBtn.click();
    await expect(page.locator('.info-panel.wide')).toBeVisible();
    await expectNoHorizontalOverflow(page, '.info-panel.wide');
    const donationCols = await page.evaluate(() => {
      const grid = document.querySelector('.donations');
      return getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length;
    });
    expect(donationCols).toBe(1);
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page.locator('.login-form')).toBeVisible();

    // Confirm Import modal
    const path = await planFile();
    await page.locator('input[aria-label="Import floor plan JSON"]').setInputFiles(path);
    await expect(page.getByRole('heading', { name: 'Replace floor plan' })).toBeVisible();
    await expectNoHorizontalOverflow(page, '.sync-panel');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('.login-form')).toBeVisible();

    const backHome = page.getByRole('button', { name: 'Back to home' });
    await backHome.scrollIntoViewIfNeeded();
    await backHome.click();
    await expect(page.locator('.modal-backdrop')).toHaveCount(0);

    // Light controls modal
    await openFirstLightModal(page);
    await expectNoHorizontalOverflow(page, '.light-modal');
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-backdrop')).toHaveCount(0);
  });
}

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
]) {
  test(`preserves TV two-column layout, OLED Dark canvas, and modal sizes at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await gotoApp(page);

    const tvMetrics = await page.evaluate(() => {
      const layout = document.querySelector('.layout');
      const layoutStyle = getComputedStyle(layout);
      const bodyBg = getComputedStyle(document.body).backgroundColor;
      const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize);
      return {
        display: layoutStyle.display,
        columns: layoutStyle.gridTemplateColumns.trim().split(/\s+/).length,
        bodyBg,
        rootFontSize,
      };
    });
    expect(tvMetrics.display).toBe('grid');
    expect(tvMetrics.columns).toBe(2);
    expect(tvMetrics.bodyBg).toBe('rgb(0, 0, 0)');

    // Settings modal: 52rem
    await page.getByRole('button', { name: 'Sync & connect' }).click();
    await expect(page.locator('.sync-panel')).toBeVisible();
    const settingsWidth = await page.evaluate(() => document.querySelector('.sync-panel').getBoundingClientRect().width);
    expect(Math.abs(settingsWidth - 52 * tvMetrics.rootFontSize)).toBeLessThanOrEqual(2);

    // Support modal: 76rem (capped by viewport backdrop width)
    await page.getByRole('button', { name: 'Support' }).click();
    await expect(page.locator('.info-panel.wide')).toBeVisible();
    const supportWidth = await page.evaluate(() => {
      const panel = document.querySelector('.info-panel.wide');
      const backdrop = document.querySelector('.modal-backdrop');
      const pad = parseFloat(getComputedStyle(backdrop).paddingLeft) * 2;
      return {
        actual: panel.getBoundingClientRect().width,
        maxAvail: window.innerWidth - pad,
      };
    });
    const expectedSupport = Math.min(76 * tvMetrics.rootFontSize, supportWidth.maxAvail);
    expect(Math.abs(supportWidth.actual - expectedSupport)).toBeLessThanOrEqual(2);

    await page.keyboard.press('Escape');
    await expect(page.locator('.modal-backdrop')).toHaveCount(0);

    // Light modal: 44rem
    await openFirstLightModal(page);
    const lightWidth = await page.evaluate(() => document.querySelector('.light-modal').getBoundingClientRect().width);
    expect(Math.abs(lightWidth - 44 * tvMetrics.rootFontSize)).toBeLessThanOrEqual(2);
    await page.keyboard.press('Escape');
  });
}
