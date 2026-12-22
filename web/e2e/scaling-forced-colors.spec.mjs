// Accessibility E2E checks for runtime-gated TV scaling, 200% zoom (WCAG 1.4.4),
// and forced-colors focus outlines/active borders (WCAG 2.4.7).
import { expect, test } from '@playwright/test';
import { gotoApp } from './helpers.mjs';

const TEXT_SELECTORS = [
  ':root',
  'h1',
  '.controls h2',
  '.room-tab',
  '.light-title strong',
  '.light-title small',
];

async function measureFontSizes(page) {
  return page.evaluate((selectors) =>
    Object.fromEntries(selectors.map((sel) => [
      sel,
      parseFloat(getComputedStyle(document.querySelector(sel)).fontSize),
    ])), TEXT_SELECTORS);
}

test('doubles effective text size under 200% page zoom without horizontal overflow', async ({ page }) => {
  await gotoApp(page);

  for (const pair of [
    { base: { width: 1920, height: 1080 }, zoomed: { width: 960, height: 540 } },
    { base: { width: 1280, height: 720 }, zoomed: { width: 640, height: 360 } },
  ]) {
    await page.setViewportSize(pair.base);
    await expect(page.locator(':root')).toHaveCSS('font-size', '16px');
    const baseSizes = await measureFontSizes(page);

    await page.setViewportSize(pair.zoomed);
    await expect(page.locator(':root')).toHaveCSS('font-size', '16px');
    await expect(page.locator('body')).toHaveCSS('overflow', 'auto');
    const zoomedSizes = await measureFontSizes(page);

    for (const sel of TEXT_SELECTORS) {
      // At 200% page zoom, physical size is 2 * CSS size; equal CSS size => 200% effective growth.
      expect((zoomedSizes[sel] * 2) / baseSizes[sel], `${pair.base.width}x${pair.base.height} ${sel}`).toBeCloseTo(2, 4);
    }

    const layout = await page.evaluate(() => ({
      noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth,
      minFilterHeight: Math.min(...[...document.querySelectorAll('.device-filter')].map(el => el.getBoundingClientRect().height)),
    }));
    expect(layout.noHorizontalOverflow).toBe(true);
    expect(layout.minFilterHeight).toBeGreaterThanOrEqual(24);
  }

  // At 640x360 (200% zoom on 1280x720), content reflows vertically and scrolls.
  const canScrollVertically = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
  expect(canScrollVertically).toBe(true);
});

test('doubles computed font sizes under 200% text-only zoom', async ({ page, context }) => {
  await gotoApp(page);
  const cdp = await context.newCDPSession(page);

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1920, height: 1080 },
  ]) {
    await page.setViewportSize(viewport);
    await cdp.send('Page.setFontSizes', { fontSizes: { standard: 16 } });
    const baseSizes = await measureFontSizes(page);

    await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32 } });
    await expect(page.locator(':root')).toHaveCSS('font-size', '32px');
    const enlargedSizes = await measureFontSizes(page);

    for (const sel of TEXT_SELECTORS) {
      expect(enlargedSizes[sel] / baseSizes[sel], `${viewport.width}x${viewport.height} ${sel}`).toBeCloseTo(2, 4);
    }

    const noHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(noHorizontalOverflow).toBe(true);
  }
});

test('preserves 720p and 1080p TV root scaling when webOS runtime is present', async ({ browser }) => {
  for (const tv of [
    { width: 1280, height: 720, scale: '720', fontSize: '20px' },
    { width: 1920, height: 1080, scale: '1080', fontSize: '24px' },
  ]) {
    const context = await browser.newContext({
      viewport: { width: tv.width, height: tv.height },
      screen: { width: tv.width, height: tv.height },
      colorScheme: 'dark',
    });
    try {
      const page = await context.newPage();
      await page.addInitScript(() => {
        window.webOSSystem = {};
      });
      await gotoApp(page);

      expect(await page.evaluate(() => document.documentElement.dataset.tvScale)).toBe(tv.scale);
      await expect(page.locator(':root')).toHaveCSS('font-size', tv.fontSize);
      expect(await page.evaluate(() => ({
        appHeight: Math.round(document.querySelector('#app').getBoundingClientRect().height),
        overflows: document.documentElement.scrollHeight > window.innerHeight
          || document.documentElement.scrollWidth > window.innerWidth,
      }))).toEqual({ appHeight: tv.height, overflows: false });
    } finally {
      await context.close();
    }
  }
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
