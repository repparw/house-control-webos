// Accessibility E2E checks for runtime-gated TV scaling, 200% zoom (WCAG 1.4.4),
// and forced-colors focus outlines/active borders (WCAG 2.4.7).
import { expect, test } from '@playwright/test';
import { gotoApp, openSettings } from './helpers.mjs';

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

test('keeps rem typography stable across halved CSS viewports (200% page-zoom approximation) without horizontal overflow', async ({ page }) => {
  await gotoApp(page);

  for (const pair of [
    { base: { width: 1920, height: 1080 }, halved: { width: 960, height: 540 } },
    { base: { width: 1280, height: 720 }, halved: { width: 640, height: 360 } },
  ]) {
    await page.setViewportSize(pair.base);
    await expect(page.locator(':root')).toHaveCSS('font-size', '16px');
    const baseSizes = await measureFontSizes(page);

    await page.setViewportSize(pair.halved);
    await expect(page.locator(':root')).toHaveCSS('font-size', '16px');
    await expect(page.locator('body')).toHaveCSS('overflow', 'auto');
    const halvedSizes = await measureFontSizes(page);

    for (const sel of TEXT_SELECTORS) {
      // Halving the CSS viewport approximates 200% page zoom; equal CSS sizes mean 2x physical growth.
      expect((halvedSizes[sel] * 2) / baseSizes[sel], `${pair.base.width}x${pair.base.height} ${sel}`).toBeCloseTo(2, 4);
    }

    const layout = await page.evaluate(() => ({
      noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth,
      minFilterHeight: Math.min(...[...document.querySelectorAll('.device-filter')].map(el => el.getBoundingClientRect().height)),
    }));
    expect(layout.noHorizontalOverflow).toBe(true);
    expect(layout.minFilterHeight).toBeGreaterThanOrEqual(24);
  }

  // At 640x360 (halved 1280x720 viewport), content reflows vertically and scrolls.
  const canScrollVertically = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
  expect(canScrollVertically).toBe(true);
});

test('doubles computed font sizes under 200% text-only zoom without overlapping Explore controls', async ({ page, context }) => {
  await gotoApp(page);
  const cdp = await context.newCDPSession(page);

  for (const check of [
    { viewport: { width: 1280, height: 720 }, stacked: true },
    { viewport: { width: 1920, height: 1080 }, stacked: false },
  ]) {
    await page.setViewportSize(check.viewport);
    await cdp.send('Page.setFontSizes', { fontSizes: { standard: 16 } });
    const baseSizes = await measureFontSizes(page);

    await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32 } });
    await expect(page.locator(':root')).toHaveCSS('font-size', '32px');
    const enlargedSizes = await measureFontSizes(page);

    for (const sel of TEXT_SELECTORS) {
      expect(enlargedSizes[sel] / baseSizes[sel], `${check.viewport.width}x${check.viewport.height} ${sel}`).toBeCloseTo(2, 4);
    }

    // Open Explore in 3D and verify stage controls stay inside the stage without overlapping the caption.
    const orbit = page.locator('#orbit');
    await orbit.click();
    await expect(page.locator('#camera-controls')).toBeVisible();

    const geometry = await page.evaluate(() => {
      const stage = document.querySelector('.stage').getBoundingClientRect();
      const caption = document.querySelector('.stage-caption').getBoundingClientRect();
      const controls = document.querySelector('.stage-controls').getBoundingClientRect();
      const orbitBox = document.querySelector('#orbit').getBoundingClientRect();
      const layoutStyle = getComputedStyle(document.querySelector('.layout'));
      return {
        noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth,
        stacked: layoutStyle.display === 'flex' && layoutStyle.flexDirection === 'column',
        controlsBelowCaption: controls.top >= caption.bottom && orbitBox.top >= caption.bottom,
        controlsInsideStage: controls.top >= stage.top && controls.bottom <= stage.bottom
          && controls.left >= stage.left && controls.right <= stage.right,
      };
    });
    expect(geometry.noHorizontalOverflow, `${check.viewport.width}x${check.viewport.height} overflow`).toBe(true);
    expect(geometry.stacked, `${check.viewport.width}x${check.viewport.height} stacked`).toBe(check.stacked);
    expect(geometry.controlsBelowCaption, `${check.viewport.width}x${check.viewport.height} caption overlap`).toBe(true);
    expect(geometry.controlsInsideStage, `${check.viewport.width}x${check.viewport.height} stage bounds`).toBe(true);

    await orbit.click();
    await expect(page.locator('#camera-controls')).toBeHidden();
  }
});

test('sizes webOS TV root tier from the CSS viewport rather than screen.width', async ({ browser }) => {
  for (const tv of [
    {
      name: 'simulated PalmSystem 1280x720 viewport on 1920x1080 screen',
      runtime: 'PalmSystem',
      viewport: { width: 1280, height: 720 },
      screen: { width: 1920, height: 1080 },
      fontSize: '20px',
    },
    {
      name: 'simulated webOSSystem 1920x1080 viewport on 1920x1080 screen',
      runtime: 'webOSSystem',
      viewport: { width: 1920, height: 1080 },
      screen: { width: 1920, height: 1080 },
      fontSize: '24px',
      resizeTo: { width: 1280, height: 720, fontSize: '20px' },
    },
  ]) {
    const context = await browser.newContext({
      viewport: tv.viewport,
      screen: tv.screen,
      colorScheme: 'dark',
    });
    try {
      const page = await context.newPage();
      await page.addInitScript((runtime) => {
        window[runtime] = {};
      }, tv.runtime);
      await gotoApp(page);

      expect(await page.evaluate(() => document.documentElement.dataset.webos), tv.name).toBe('1');
      await expect(page.locator(':root')).toHaveCSS('font-size', tv.fontSize);
      expect(await page.evaluate(() => {
        const rooms = document.querySelector('.rooms');
        return {
          appHeight: Math.round(document.querySelector('#app').getBoundingClientRect().height),
          roomsOverflow: rooms.scrollWidth > rooms.clientWidth,
          overflows: document.documentElement.scrollHeight > window.innerHeight
            || document.documentElement.scrollWidth > window.innerWidth,
        };
      }), tv.name).toEqual({ appHeight: tv.viewport.height, roomsOverflow: false, overflows: false });

      if (tv.resizeTo) {
        await page.setViewportSize({ width: tv.resizeTo.width, height: tv.resizeTo.height });
        await expect(page.locator(':root')).toHaveCSS('font-size', tv.resizeTo.fontSize);
        expect(await page.evaluate(() => {
          const rooms = document.querySelector('.rooms');
          return {
            appHeight: Math.round(document.querySelector('#app').getBoundingClientRect().height),
            roomsOverflow: rooms.scrollWidth > rooms.clientWidth,
            overflows: document.documentElement.scrollHeight > window.innerHeight
              || document.documentElement.scrollWidth > window.innerWidth,
          };
        }), `${tv.name} resized`).toEqual({ appHeight: tv.resizeTo.height, roomsOverflow: false, overflows: false });
      }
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

  const highlightColor = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.outlineColor = 'Highlight';
    document.body.append(probe);
    const color = getComputedStyle(probe).outlineColor;
    probe.remove();
    return color;
  });

  const expectForcedColorsFocus = async (locator, label) => {
    await page.keyboard.press('Tab');
    await locator.focus();
    const focus = await locator.evaluate(el => {
      const s = getComputedStyle(el);
      return {
        visible: el.matches(':focus-visible'),
        style: s.outlineStyle,
        width: s.outlineWidth,
        offset: s.outlineOffset,
        color: s.outlineColor,
      };
    });
    expect(focus, label).toEqual({
      visible: true,
      style: 'solid',
      width: '3px',
      offset: '2px',
      color: highlightColor,
    });
  };

  await expectForcedColorsFocus(tab, '.room-tab');

  const activeBorders = await page.evaluate(() =>
    ['.room-tab.selected', '.device-filter.selected', '.scene-button.active'].map(sel => {
      const s = getComputedStyle(document.querySelector(sel));
      return { sel, style: s.borderTopStyle, width: parseFloat(s.borderTopWidth) };
    }));
  for (const b of activeBorders) {
    expect(b.style, b.sel).toBe('solid');
    expect(b.width, b.sel).toBeGreaterThanOrEqual(2);
  }

  // All solid-outline button states must inherit 3px solid Highlight (2px offset) in forced-colors.
  await expectForcedColorsFocus(page.locator('.scene-button.active').first(), '.scene-button.active');

  const orbit = page.locator('#orbit');
  await orbit.click();
  await expect(orbit).toHaveClass(/\bactive\b/);
  await expectForcedColorsFocus(orbit, '.orbit-button.active');
  await orbit.click();

  await page.locator('.device-filter[data-kind="acs"]').click();
  if (await page.locator('.climate-card.on').count() === 0) {
    await page.locator('.climate-card .power').first().click();
  }
  await expectForcedColorsFocus(page.locator('.climate-card.on .power').first(), '.on .power');

  await page.locator('.device-filter[data-kind="lights"]').click();
  await page.locator('.light-adjust:not([hidden])').first().click();
  await expect(page.locator('.light-modal')).toBeVisible();
  const lightPower = page.locator('.light-power');
  if (await lightPower.getAttribute('aria-pressed') !== 'true') {
    await lightPower.click();
  }
  await expectForcedColorsFocus(lightPower, '.light-power.on');
  const presetLabel = await page.locator('.light-preset[aria-pressed="false"]').first().getAttribute('aria-label');
  const preset = page.locator('.light-modal').getByRole('button', { name: presetLabel, exact: true });
  await preset.click();
  await expect(preset).toHaveAttribute('aria-pressed', 'true');
  await expectForcedColorsFocus(preset, '.light-preset[aria-pressed="true"]');
  const swatchColor = await page.locator('.color-swatch[aria-pressed="false"]').first().getAttribute('data-color');
  const swatch = page.locator(`.color-swatch[data-color="${swatchColor}"]`);
  await swatch.click();
  await expect(swatch).toHaveAttribute('aria-pressed', 'true');
  await expectForcedColorsFocus(swatch, '.color-swatch[aria-pressed="true"]');
  await page.locator('.light-modal .back-button').click();

  await openSettings(page);
  await expectForcedColorsFocus(page.locator('.sync-panel .primary').first(), '.primary');
});
