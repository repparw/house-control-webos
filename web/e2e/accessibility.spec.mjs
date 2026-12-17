// Accessibility E2E coverage for WCAG 2.2 SC 1.4.4 (Resize Text) and SC 2.4.7
// (Focus Visible): 200% zoom on a 1280x720 desktop viewport, 10-foot TV scaling
// on 1920x1080, Forced Colors outlines/borders, and standard OLED/Light focus cards.
import { expect, test } from '@playwright/test';
import { gotoApp } from './helpers.mjs';

test('200% zoom on 1280x720 landscape keeps 16px root scale, >=24px filters, and vertical scrolling', async ({ page }) => {
  // 200% browser zoom on a 1280x720 screen yields a 640x360 CSS pixel viewport.
  await page.setViewportSize({ width: 640, height: 360 });
  await gotoApp(page);

  const metrics = await page.evaluate(() => {
    const rootStyle = getComputedStyle(document.documentElement);
    const bodyStyle = getComputedStyle(document.body);
    const app = document.querySelector('#app');
    const appStyle = getComputedStyle(app);
    return {
      rootFontSize: parseFloat(rootStyle.fontSize),
      bodyOverflowY: bodyStyle.overflowY,
      appHeight: app.getBoundingClientRect().height,
      appMinHeight: appStyle.minHeight,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    };
  });

  expect(metrics.rootFontSize).toBe(16);
  expect(metrics.bodyOverflowY).toBe('auto');
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.innerHeight);

  const filters = page.locator('.device-filter');
  const filterCount = await filters.count();
  expect(filterCount).toBeGreaterThan(0);
  for (let i = 0; i < filterCount; i++) {
    const box = await filters.nth(i).boundingBox();
    expect(box).not.toBeNull();
    expect(box.height).toBeGreaterThanOrEqual(24);
  }

  // Scrolling reaches controls at the bottom of the stacked layout without clipping.
  const lastScene = page.locator('.scene-button').last();
  await lastScene.scrollIntoViewIfNeeded();
  await expect(lastScene).toBeInViewport();
});

test('1080p TV viewport preserves 24px root scale and fixed 100dvh layout without scrollbars', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await gotoApp(page);

  const metrics = await page.evaluate(() => {
    const rootStyle = getComputedStyle(document.documentElement);
    const bodyStyle = getComputedStyle(document.body);
    const appRect = document.querySelector('#app').getBoundingClientRect();
    return {
      rootFontSize: parseFloat(rootStyle.fontSize),
      bodyOverflowX: bodyStyle.overflowX,
      bodyOverflowY: bodyStyle.overflowY,
      appHeight: Math.round(appRect.height),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    };
  });

  expect(metrics.rootFontSize).toBe(24);
  expect(metrics.bodyOverflowX).toBe('hidden');
  expect(metrics.bodyOverflowY).toBe('hidden');
  expect(metrics.appHeight).toBe(1080);
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
  expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.innerHeight);
});

test('Forced Colors mode displays visible focus outlines and active control borders', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await gotoApp(page);

  // Activate a scene so .scene-button.active is present for border verification.
  await page.locator('.scene-button').first().click();
  await expect(page.locator('.scene-button.active')).toHaveCount(1);

  // Trigger keyboard modality so :focus-visible applies as focus moves across buttons.
  await page.keyboard.press('Tab');

  const selectors = [
    '.room-tab',
    '.device-filter',
    '.light-row',
    '.scene-button',
  ];

  for (const selector of selectors) {
    const button = page.locator(selector).first();
    await button.focus();
    const focusStyle = await button.evaluate(el => {
      const style = getComputedStyle(el);
      return {
        matchesFocusVisible: el.matches(':focus-visible'),
        outlineStyle: style.outlineStyle,
        outlineWidth: parseFloat(style.outlineWidth),
      };
    });
    expect(focusStyle.matchesFocusVisible, `${selector} should match :focus-visible`).toBe(true);
    expect(focusStyle.outlineStyle, `${selector} should have solid outline`).toBe('solid');
    expect(focusStyle.outlineWidth, `${selector} should have non-zero outlineWidth`).toBeGreaterThanOrEqual(3);
  }

  for (const activeSelector of ['.room-tab.selected', '.device-filter.selected', '.scene-button.active']) {
    const border = await page.locator(activeSelector).first().evaluate(el => {
      const style = getComputedStyle(el);
      return {
        style: style.borderTopStyle,
        width: parseFloat(style.borderTopWidth),
      };
    });
    expect(border.style, `${activeSelector} should have solid border in forced-colors`).toBe('solid');
    expect(border.width, `${activeSelector} should have visible border width in forced-colors`).toBeGreaterThanOrEqual(2);
  }
});

test('standard OLED Dark and Light themes keep inverted lifted focus cards with transparent outline', async ({ page }) => {
  await gotoApp(page);
  await page.keyboard.press('Tab');

  const tab = page.locator('.room-tab').first();
  await tab.focus();

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'oled');
  await expect(tab).toHaveCSS('background-color', 'rgb(245, 245, 247)');
  await expect(tab).toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');
  await expect(tab).toHaveCSS('outline-style', 'solid');
  const oledFocus = await tab.evaluate(el => ({
    matchesFocusVisible: el.matches(':focus-visible'),
    transform: getComputedStyle(el).transform,
  }));
  expect(oledFocus.matchesFocusVisible).toBe(true);
  expect(oledFocus.transform).not.toBe('none');

  // Switch to Light theme via Settings and verify focus card styling.
  await page.getByRole('button', { name: 'Sync & connect' }).click();
  await page.locator('.appearance-option[data-appearance="light"]').click();
  await page.getByRole('button', { name: 'Back to home' }).click();
  await page.keyboard.press('Tab');
  await tab.focus();

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'day');
  await expect(tab).toHaveCSS('background-color', 'rgb(29, 29, 31)');
  await expect(tab).toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');
  const dayFocus = await tab.evaluate(el => ({
    matchesFocusVisible: el.matches(':focus-visible'),
    transform: getComputedStyle(el).transform,
  }));
  expect(dayFocus.matchesFocusVisible).toBe(true);
  expect(dayFocus.transform).not.toBe('none');
});
