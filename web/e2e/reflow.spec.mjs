// Reflow verification: narrow/short viewports (320x640, 320x256) wrap room tabs
// and scene buttons and keep modals scrollable without horizontal overflow, while
// TV (1920x1080) preserves single-row strips and modal widths.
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

for (const viewport of [
  { width: 320, height: 640 },
  { width: 320, height: 256 },
]) {
  test(`wraps room tabs and scene buttons without horizontal overflow at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await gotoApp(page);

    const metrics = await page.evaluate(() => {
      const vw = window.innerWidth;
      const rooms = document.querySelector('.rooms');
      const scenes = document.querySelector('.scene-list');
      const roomTabs = [...document.querySelectorAll('.rooms .room-tab')].map((el) => {
        const rect = el.getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: rect.width, height: rect.height };
      });
      const sceneButtons = [...document.querySelectorAll('.scene-list .scene-button')].map((el) => {
        const rect = el.getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: rect.width, height: rect.height };
      });
      return {
        vw,
        docScrollWidth: document.documentElement.scrollWidth,
        roomsScroll: rooms.scrollWidth,
        roomsClient: rooms.clientWidth,
        roomsWrap: getComputedStyle(rooms).flexWrap,
        roomsOverflowX: getComputedStyle(rooms).overflowX,
        scenesScroll: scenes.scrollWidth,
        scenesClient: scenes.clientWidth,
        scenesWrap: getComputedStyle(scenes).flexWrap,
        scenesOverflow: getComputedStyle(scenes).overflow,
        roomTabs,
        sceneButtons,
      };
    });

    expect(metrics.docScrollWidth).toBeLessThanOrEqual(metrics.vw);
    expect(metrics.roomsScroll).toBeLessThanOrEqual(metrics.roomsClient);
    expect(metrics.roomsWrap).toBe('wrap');
    expect(metrics.roomsOverflowX).toBe('visible');
    expect(metrics.scenesScroll).toBeLessThanOrEqual(metrics.scenesClient);
    expect(metrics.scenesWrap).toBe('wrap');
    expect(metrics.scenesOverflow).toBe('visible');

    expect(metrics.roomTabs.length).toBeGreaterThan(0);
    for (const tab of metrics.roomTabs) {
      expect(tab.left).toBeGreaterThanOrEqual(0);
      expect(tab.right).toBeLessThanOrEqual(metrics.vw);
      expect(tab.width).toBeGreaterThanOrEqual(24);
      expect(tab.height).toBeGreaterThanOrEqual(24);
    }

    expect(metrics.sceneButtons.length).toBeGreaterThan(0);
    for (const btn of metrics.sceneButtons) {
      expect(btn.left).toBeGreaterThanOrEqual(0);
      expect(btn.right).toBeLessThanOrEqual(metrics.vw);
      expect(btn.width).toBeGreaterThanOrEqual(24);
      expect(btn.height).toBeGreaterThanOrEqual(24);
    }

    // Long custom room name wraps within container width without horizontal overflow.
    const longTab = await page.evaluate(() => {
      const tab = document.querySelector('.rooms .room-tab');
      tab.textContent = 'Upstairs Primary Bedroom & Reading Alcove';
      const rooms = document.querySelector('.rooms');
      const rect = tab.getBoundingClientRect();
      return {
        vw: window.innerWidth,
        roomsScroll: rooms.scrollWidth,
        roomsClient: rooms.clientWidth,
        tabScroll: tab.scrollWidth,
        tabClient: tab.clientWidth,
        tabRight: rect.right,
      };
    });
    expect(longTab.roomsScroll).toBeLessThanOrEqual(longTab.roomsClient);
    expect(longTab.tabScroll).toBeLessThanOrEqual(longTab.tabClient);
    expect(longTab.tabRight).toBeLessThanOrEqual(longTab.vw);
  });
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

test('preserves TV two-column layout, single-row strips, and modal widths at 1920x1080', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await gotoApp(page);

  const tv = await page.evaluate(() => {
    const layout = getComputedStyle(document.querySelector('.layout'));
    const rooms = document.querySelector('.rooms');
    const scenes = document.querySelector('.scene-list');
    const roomTops = new Set([...document.querySelectorAll('.rooms .room-tab')].map((el) => el.offsetTop));
    const sceneTops = new Set([...document.querySelectorAll('.scene-list .scene-button')].map((el) => el.offsetTop));
    return {
      display: layout.display,
      cols: layout.gridTemplateColumns.trim().split(/\s+/).length,
      bg: getComputedStyle(document.body).backgroundColor,
      rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
      roomsWrap: getComputedStyle(rooms).flexWrap,
      scenesWrap: getComputedStyle(scenes).flexWrap,
      roomRows: roomTops.size,
      sceneRows: sceneTops.size,
    };
  });
  expect(tv).toMatchObject({
    display: 'grid',
    cols: 2,
    bg: 'rgb(0, 0, 0)',
    roomsWrap: 'nowrap',
    scenesWrap: 'nowrap',
    roomRows: 1,
    sceneRows: 1,
  });

  await openSettings(page);
  const width = await page.evaluate(() => document.querySelector('.sync-panel').getBoundingClientRect().width);
  expect(Math.abs(width - 52 * tv.rem)).toBeLessThanOrEqual(2);
});
