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

async function activeControl(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    const rect = el ? el.getBoundingClientRect() : null;
    return {
      isRoomTab: Boolean(el?.matches('.rooms .room-tab')),
      isSync: Boolean(el?.matches('.sync-button')),
      isDeviceFilter: Boolean(el?.matches('[data-kind]')),
      isScene: Boolean(el?.matches('.scene-list .scene-button')),
      isOrbit: el?.id === 'orbit',
      text: el?.textContent?.trim() || '',
      top: rect ? rect.top : -1,
      bottom: rect ? rect.bottom : -1,
      left: rect ? rect.left : -1,
      right: rect ? rect.right : -1,
      docTop: rect ? rect.top + window.scrollY : -1,
      docBottom: rect ? rect.bottom + window.scrollY : -1,
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
  });
}

function expectInView(ctrl) {
  expect(ctrl.top).toBeGreaterThanOrEqual(-1);
  expect(ctrl.bottom).toBeLessThanOrEqual(ctrl.vh + 1);
  expect(ctrl.left).toBeGreaterThanOrEqual(-1);
  expect(ctrl.right).toBeLessThanOrEqual(ctrl.vw + 1);
}

for (const viewport of [
  { width: 320, height: 640 },
  { width: 320, height: 256 },
]) {
  test(`wraps room tabs and scene buttons and follows rows with D-pad at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await gotoApp(page);

    const metrics = await page.evaluate(() => {
      const vw = window.innerWidth;
      const rooms = document.querySelector('.rooms');
      const scenes = document.querySelector('.scene-list');
      const sync = document.querySelector('.sync-button');
      const roomTabs = [...document.querySelectorAll('.rooms .room-tab')].map((el) => {
        const rect = el.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: rect.width, height: rect.height };
      });
      const sceneButtons = [...document.querySelectorAll('.scene-list .scene-button')].map((el) => {
        const rect = el.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: rect.width, height: rect.height };
      });
      const countRows = (items) => {
        const rows = [];
        for (const item of items) {
          if (!rows.some((top) => Math.abs(top - item.top) < 8)) rows.push(item.top);
        }
        return rows.length;
      };
      const roomsRect = rooms.getBoundingClientRect();
      const syncRect = sync.getBoundingClientRect();
      return {
        vw,
        docScrollWidth: document.documentElement.scrollWidth,
        roomsScroll: rooms.scrollWidth,
        roomsClient: rooms.clientWidth,
        scenesScroll: scenes.scrollWidth,
        scenesClient: scenes.clientWidth,
        roomRows: countRows(roomTabs),
        sceneRows: countRows(sceneButtons),
        syncAboveRooms: syncRect.bottom <= roomsRect.top + 4,
        syncBelowRooms: syncRect.top >= roomsRect.bottom - 4,
        roomTabs,
        sceneButtons,
      };
    });

    expect(metrics.docScrollWidth).toBeLessThanOrEqual(metrics.vw);
    expect(metrics.roomsScroll).toBeLessThanOrEqual(metrics.roomsClient);
    expect(metrics.scenesScroll).toBeLessThanOrEqual(metrics.scenesClient);
    expect(metrics.roomRows).toBeGreaterThan(1);
    expect(metrics.sceneRows).toBeGreaterThan(1);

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

    // Arrow-key trip across wrapped room rows and header boundary.
    await page.locator('.rooms .room-tab').first().focus();
    let cur = await activeControl(page);
    expect(cur.isRoomTab).toBe(true);
    expectInView(cur);

    for (let row = 1; row < metrics.roomRows; row++) {
      const prev = cur;
      await page.keyboard.press('ArrowDown');
      cur = await activeControl(page);
      expect(cur.isRoomTab).toBe(true);
      expect(cur.docTop).toBeGreaterThanOrEqual(prev.docBottom - 5);
      expectInView(cur);
    }

    // Stepping back up returns through the wrapped room rows.
    for (let row = 1; row < metrics.roomRows; row++) {
      const prev = cur;
      await page.keyboard.press('ArrowUp');
      cur = await activeControl(page);
      expect(cur.isRoomTab).toBe(true);
      expect(cur.docBottom).toBeLessThanOrEqual(prev.docTop + 5);
      expectInView(cur);
    }

    // Header boundary works whether .sync-button sits above (pre-#62) or below (#62) .rooms.
    if (metrics.syncAboveRooms) {
      await page.keyboard.press('ArrowUp');
      cur = await activeControl(page);
      expect(cur.isSync).toBe(true);
      expectInView(cur);
      await page.keyboard.press('ArrowDown');
      cur = await activeControl(page);
      expect(cur.isRoomTab).toBe(true);
      expectInView(cur);
    }

    for (let row = 1; row < metrics.roomRows; row++) {
      await page.keyboard.press('ArrowDown');
    }
    await page.keyboard.press('ArrowDown');
    cur = await activeControl(page);
    if (metrics.syncBelowRooms) {
      expect(cur.isSync).toBe(true);
      expectInView(cur);
      await page.keyboard.press('ArrowUp');
      const backToRoom = await activeControl(page);
      expect(backToRoom.isRoomTab).toBe(true);
      expectInView(backToRoom);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      cur = await activeControl(page);
    }
    expect(cur.isDeviceFilter).toBe(true);
    expectInView(cur);

    // Arrow-key trip up from the bottom scene row visits each scene row before leaving to #orbit.
    const lastScene = page.locator('.scene-list .scene-button').last();
    await lastScene.scrollIntoViewIfNeeded();
    await lastScene.focus();
    cur = await activeControl(page);
    expect(cur.isScene).toBe(true);
    expectInView(cur);

    for (let row = 1; row < metrics.sceneRows; row++) {
      const prev = cur;
      await page.keyboard.press('ArrowUp');
      cur = await activeControl(page);
      expect(cur.isScene).toBe(true);
      expect(cur.docBottom).toBeLessThanOrEqual(prev.docTop + 5);
      expectInView(cur);
    }

    await page.keyboard.press('ArrowUp');
    cur = await activeControl(page);
    expect(cur.isOrbit).toBe(true);
    expectInView(cur);

    // Arrow-key trip down from the first scene row visits each scene row.
    const firstScene = page.locator('.scene-list .scene-button').first();
    await firstScene.scrollIntoViewIfNeeded();
    await firstScene.focus();
    cur = await activeControl(page);
    expect(cur.isScene).toBe(true);
    expectInView(cur);

    for (let row = 1; row < metrics.sceneRows; row++) {
      const prev = cur;
      await page.keyboard.press('ArrowDown');
      cur = await activeControl(page);
      expect(cur.isScene).toBe(true);
      expect(cur.docTop).toBeGreaterThanOrEqual(prev.docBottom - 5);
      expectInView(cur);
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
    const roomTops = new Set([...document.querySelectorAll('.rooms .room-tab')].map((el) => el.offsetTop));
    const sceneTops = new Set([...document.querySelectorAll('.scene-list .scene-button')].map((el) => el.offsetTop));
    return {
      display: layout.display,
      cols: layout.gridTemplateColumns.trim().split(/\s+/).length,
      bg: getComputedStyle(document.body).backgroundColor,
      rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
      roomRows: roomTops.size,
      sceneRows: sceneTops.size,
    };
  });
  expect(tv).toMatchObject({
    display: 'grid',
    cols: 2,
    bg: 'rgb(0, 0, 0)',
    roomRows: 1,
    sceneRows: 1,
  });

  // Single-row TV D-pad shortcuts jump directly out of the room and scene strips.
  await page.locator('.rooms .room-tab').first().focus();
  await page.keyboard.press('ArrowDown');
  expect((await activeControl(page)).isDeviceFilter).toBe(true);

  await page.locator('.scene-list .scene-button').last().focus();
  await page.keyboard.press('ArrowUp');
  expect((await activeControl(page)).isOrbit).toBe(true);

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
