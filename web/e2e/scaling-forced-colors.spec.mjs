// Accessibility E2E checks for width-gated TV scaling (WCAG 1.4.4) and
// forced-colors focus outlines/active borders (WCAG 2.4.7).
import { expect, test } from '@playwright/test';
import { gotoApp } from './helpers.mjs';

test('gates TV scaling on viewport width and allows scrolling at 200% zoom', async ({ page }) => {
  await gotoApp(page);

  for (const viewport of [
    { width: 1280, height: 720, fontSize: '20px' },
    { width: 1920, height: 1080, fontSize: '24px' },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await expect(page.locator(':root')).toHaveCSS('font-size', viewport.fontSize);
    await expect(page.locator('body')).toHaveCSS('overflow', 'hidden');
    expect(await page.evaluate(() => ({
      appHeight: Math.round(document.querySelector('#app').getBoundingClientRect().height),
      overflows: document.documentElement.scrollHeight > window.innerHeight
        || document.documentElement.scrollWidth > window.innerWidth,
    }))).toEqual({ appHeight: viewport.height, overflows: false });
  }

  // 200% zoom on 1280x720 yields a 640x360 CSS viewport.
  await page.setViewportSize({ width: 640, height: 360 });
  await expect(page.locator(':root')).toHaveCSS('font-size', '16px');
  await expect(page.locator('body')).toHaveCSS('overflow', 'auto');
  const zoomed = await page.evaluate(() => ({
    noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth,
    canScrollVertically: document.documentElement.scrollHeight > window.innerHeight,
    minFilterHeight: Math.min(...[...document.querySelectorAll('.device-filter')].map(el => el.getBoundingClientRect().height)),
  }));
  expect(zoomed.noHorizontalOverflow).toBe(true);
  expect(zoomed.canScrollVertically).toBe(true);
  expect(zoomed.minFilterHeight).toBeGreaterThanOrEqual(24);
});

test('restores focus outlines and active borders in forced-colors without altering standard focus cards', async ({ page }) => {
  await gotoApp(page);
  await page.keyboard.press('Tab');

  const tab = page.locator('.room-tab').first();
  await tab.focus();
  await expect(tab).toHaveCSS('background-color', 'rgb(245, 245, 247)');
  await expect(tab).toHaveCSS('outline-color', 'rgba(0, 0, 0, 0)');
  await expect(tab).toHaveCSS('outline-style', 'solid');

  await page.emulateMedia({ forcedColors: 'active' });
  await page.locator('.scene-button').first().click();
  await page.keyboard.press('Tab');
  await tab.focus();

  const focus = await tab.evaluate(el => {
    const s = getComputedStyle(el);
    return { visible: el.matches(':focus-visible'), style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
  });
  expect(focus.visible).toBe(true);
  expect(focus.style).toBe('solid');
  expect(focus.width).toBeGreaterThanOrEqual(3);

  const activeBorders = await page.evaluate(() =>
    ['.room-tab.selected', '.device-filter.selected', '.scene-button.active'].map(sel => {
      const s = getComputedStyle(document.querySelector(sel));
      return { sel, style: s.borderTopStyle, width: parseFloat(s.borderTopWidth) };
    }));
  for (const b of activeBorders) {
    expect(b.style, b.sel).toBe('solid');
    expect(b.width, b.sel).toBeGreaterThanOrEqual(2);
  }
});
