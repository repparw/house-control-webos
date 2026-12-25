// Modal reflow verification: narrow/short viewports (320x256) keep modals
// scrollable and free of horizontal overflow, while TV (1920x1080) preserves modal widths.
import { expect, test } from '@playwright/test';
import { gotoApp, openSettings } from './helpers.mjs';

async function expectNoModalOverflow(page, selector) {
  const m = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const backdrop = document.querySelector('.modal-backdrop');
    return {
      vw: window.innerWidth,
      backdropScroll: backdrop ? backdrop.scrollWidth : 0,
      backdropClient: backdrop ? backdrop.clientWidth : 0,
      elScroll: el ? el.scrollWidth : 0,
      elClient: el ? el.clientWidth : 0,
      elRight: el ? Math.round(el.getBoundingClientRect().right) : 0,
    };
  }, selector);
  expect(m.backdropScroll).toBeLessThanOrEqual(m.backdropClient);
  expect(m.elScroll).toBeLessThanOrEqual(m.elClient);
  expect(m.elRight).toBeLessThanOrEqual(m.vw);
}

test('keeps Settings, Support, and Light modals scrollable without horizontal overflow at 320x256', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 });
  await gotoApp(page);

  // Settings modal: bounded height, vertical scroll, reachable bottom actions.
  await openSettings(page);
  await expectNoModalOverflow(page, '.sync-panel');
  const panel = await page.evaluate(() => {
    const el = document.querySelector('.sync-panel');
    return { overflowY: getComputedStyle(el).overflowY, height: el.getBoundingClientRect().height };
  });
  expect(panel.overflowY).toBe('auto');
  expect(panel.height).toBeLessThanOrEqual(256);

  // Support modal (.info-panel.wide): single-column donations, no overflow.
  const support = page.getByRole('button', { name: 'Support' });
  await support.scrollIntoViewIfNeeded();
  await support.click();
  await expect(page.locator('.info-panel.wide')).toBeVisible();
  await expectNoModalOverflow(page, '.info-panel.wide');
  const cols = await page.evaluate(() => getComputedStyle(document.querySelector('.donations')).gridTemplateColumns.trim().split(/\s+/).length);
  expect(cols).toBe(1);
  await page.getByRole('button', { name: 'Back' }).click();

  const backHome = page.getByRole('button', { name: 'Back to home' });
  await backHome.scrollIntoViewIfNeeded();
  await backHome.click();
  await expect(page.locator('.modal-backdrop')).toHaveCount(0);

  // Light controls modal: wraps header/presets without overflow.
  const row = page.locator('.light-row').first();
  await row.focus();
  await page.keyboard.down('Enter');
  await page.waitForTimeout(550);
  await page.keyboard.up('Enter');
  await expect(page.locator('.light-modal')).toBeVisible();
  const subtitle = page.locator('.light-modal-subtitle');
  const subtitleMetrics = await subtitle.evaluate((el) => {
    el.textContent = 'Living room · Off · Ceiling lamp has an invalid Home Assistant entity: sensor.living_room_main_ceiling_fixture_controller_status.';
    return {
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      lineHeight: parseFloat(getComputedStyle(el).lineHeight),
    };
  });
  expect(subtitleMetrics.scrollWidth).toBeLessThanOrEqual(subtitleMetrics.clientWidth);
  expect(subtitleMetrics.clientHeight).toBeGreaterThan(subtitleMetrics.lineHeight * 1.5);
  expect(subtitleMetrics.scrollHeight).toBeLessThanOrEqual(subtitleMetrics.clientHeight);
  await expectNoModalOverflow(page, '.light-modal');
});

test('preserves TV two-column layout and modal widths at 1920x1080', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await gotoApp(page);

  const tv = await page.evaluate(() => {
    const layout = getComputedStyle(document.querySelector('.layout'));
    return {
      display: layout.display,
      cols: layout.gridTemplateColumns.trim().split(/\s+/).length,
      bg: getComputedStyle(document.body).backgroundColor,
      rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
    };
  });
  expect(tv).toMatchObject({ display: 'grid', cols: 2, bg: 'rgb(0, 0, 0)' });

  await openSettings(page);
  const width = await page.evaluate(() => document.querySelector('.sync-panel').getBoundingClientRect().width);
  expect(Math.abs(width - 52 * tv.rem)).toBeLessThanOrEqual(2);
});

for (const viewport of [
  { width: 320, height: 640, stacked: true },
  { width: 320, height: 256, stacked: true },
  { width: 1920, height: 1080, stacked: false },
]) {
  test(`keeps header Tab and arrow-key focus order aligned with visual order at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await gotoApp(page);

    const tabs = page.locator('.rooms .room-tab');
    const tabCount = await tabs.count();
    expect(tabCount).toBeGreaterThan(0);
    await expect(tabs.first()).toBeFocused();

    const focusRect = () => page.evaluate(() => {
      const el = document.activeElement;
      const r = el.getBoundingClientRect();
      return {
        isRoomTab: el.matches('.room-tab'),
        isSync: el.matches('.sync-button'),
        isOrbit: el.id === 'orbit',
        isKind: el.matches('[data-kind]'),
        top: r.top + window.scrollY,
        bottom: r.bottom + window.scrollY,
        left: r.left + window.scrollX,
        right: r.right + window.scrollX,
      };
    });

    let prev = await focusRect();
    expect(prev.isRoomTab).toBe(true);

    for (let i = 1; i < tabCount; i++) {
      await page.keyboard.press('Tab');
      const next = await focusRect();
      expect(next.isRoomTab).toBe(true);
      expect(next.top).toBeGreaterThanOrEqual(prev.top - 1);
      prev = next;
    }

    await page.keyboard.press('Tab');
    const sync = await focusRect();
    expect(sync.isSync).toBe(true);
    if (viewport.stacked) {
      const roomsBottom = await page.locator('.rooms').evaluate((el) => el.getBoundingClientRect().bottom + window.scrollY);
      expect(sync.top).toBeGreaterThanOrEqual(roomsBottom - 1);
      expect(sync.right).toBeLessThanOrEqual(viewport.width);
    } else {
      expect(Math.abs(sync.top - prev.top)).toBeLessThanOrEqual(8);
      expect(sync.left).toBeGreaterThanOrEqual(prev.right - 1);
    }

    await page.keyboard.press('Tab');
    const orbit = await focusRect();
    expect(orbit.isOrbit).toBe(true);
    expect(orbit.top).toBeGreaterThan(sync.top);

    // Remote arrow-key round trip matches stacked vs single-row TV layout.
    if (viewport.stacked) {
      const roomRows = await page.evaluate(() => {
        const rows = [];
        for (const el of document.querySelectorAll('.rooms .room-tab')) {
          const r = el.getBoundingClientRect();
          if (!rows.length || r.top >= rows[rows.length - 1] - 2) rows.push(r.bottom);
          else rows[rows.length - 1] = Math.max(rows[rows.length - 1], r.bottom);
        }
        return rows.length;
      });
      await tabs.first().focus();
      for (let row = 1; row < roomRows; row++) {
        const before = await focusRect();
        await page.keyboard.press('ArrowDown');
        const after = await focusRect();
        expect(after.isRoomTab).toBe(true);
        expect(after.top).toBeGreaterThan(before.top);
      }
      await page.keyboard.press('ArrowDown');
      expect((await focusRect()).isSync).toBe(true);
      await page.keyboard.press('ArrowLeft');
      expect((await focusRect()).isSync).toBe(true);
      await page.keyboard.press('ArrowDown');
      expect((await focusRect()).isKind).toBe(true);
      await page.keyboard.press('ArrowUp');
      expect((await focusRect()).isSync).toBe(true);
      await page.keyboard.press('ArrowUp');
      expect((await focusRect()).isRoomTab).toBe(true);
      for (let row = 1; row < roomRows; row++) {
        const before = await focusRect();
        await page.keyboard.press('ArrowUp');
        const after = await focusRect();
        expect(after.isRoomTab).toBe(true);
        expect(after.top).toBeLessThan(before.top);
      }
      await tabs.last().focus();
      await page.keyboard.press('ArrowRight');
      await expect(tabs.last()).toBeFocused();
    } else {
      await tabs.last().focus();
      await page.keyboard.press('ArrowRight');
      expect((await focusRect()).isSync).toBe(true);
      await page.keyboard.press('ArrowLeft');
      await expect(tabs.last()).toBeFocused();
      await tabs.first().focus();
      await page.keyboard.press('ArrowDown');
      expect((await focusRect()).isKind).toBe(true);
      await page.keyboard.press('ArrowUp');
      await expect(tabs.first()).toBeFocused();
    }

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
