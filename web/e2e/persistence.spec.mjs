// What survives a page reload of the packaged app, the webOS equivalent of a
// relaunch: the theme chosen in Settings, the imported floor plan, and the
// Keymanager3-encrypted credentials that reconnect automatically. The token is
// a fixture value; the test asserts it never lands in browser storage.
import { expect, test } from '@playwright/test';
import { connectHomeAssistant, FIXTURE_TOKEN, gotoApp, importPlan, openSettings, plan, planFile, startMockHA, submitCredentials } from './helpers.mjs';

test('keeps theme, plan and encrypted credentials across reload', async ({ page }) => {
  const mock = await startMockHA();
  await gotoApp(page);
  await importPlan(page, await planFile());

  await openSettings(page);
  await page.locator('.appearance-option[data-appearance="light"]').click();
  await expect(page.locator('.appearance-option[data-appearance="light"]')).toHaveAttribute('aria-pressed', 'true');
  await submitCredentials(page, mock.url, FIXTURE_TOKEN);

  await page.reload();
  await expect(page.locator('#app h1')).toHaveText('Whole home');
  // The stored theme is applied by the pre-boot <script>, before any app module runs.
  expect(await page.evaluate(() => document.documentElement.dataset)).toMatchObject({ appearance: 'light', theme: 'day' });

  // Stored credentials reconnect without the settings form, using a fresh socket.
  await expect(page.locator('#status')).toHaveText('Home Assistant connected');
  expect(mock.connections).toBe(2);
  expect(mock.auths).toEqual([FIXTURE_TOKEN, FIXTURE_TOKEN]);

  await expect(page.locator('[data-room="living"]')).toHaveText('Living room');

  const storage = await page.evaluate(() => ({ ...localStorage }));
  const serialized = JSON.stringify(storage);
  expect(serialized).not.toContain(FIXTURE_TOKEN);
  expect(Object.keys(storage)).toContain('house-control-ha-encrypted-v1');
  await mock.close();
});

test('resetting bundled demo from a single room resets room filter to Whole home', async ({ page }) => {
  await gotoApp(page);
  const firstRoom = page.locator('[data-room]:not([data-room="all"])').first();
  await firstRoom.click();
  await expect(firstRoom).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#room-title')).not.toHaveText('Whole home');

  await openSettings(page);
  await page.getByRole('button', { name: 'Reset bundled demo' }).click();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.getByRole('button', { name: 'Reset bundled demo' }).click();

  await expect(page.locator('.modal-backdrop')).toHaveCount(0);
  await expect(page.locator('#room-title')).toHaveText('Whole home');
  await expect(page.locator('[data-room="all"]')).toHaveAttribute('aria-pressed', 'true');
});

test('confirms Reset bundled demo before deleting saved floor plan and cached state', async ({ page }) => {
  await gotoApp(page);
  const resetPlan = structuredClone(plan);
  delete resetPlan.lights.find(light => light.id === 'spare-light').link;
  await importPlan(page, {
    name: 'reset.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(resetPlan)),
  });
  await page.locator('.light-row').filter({ hasText: 'Spare lamp' }).click();

  const readStorage = () => page.evaluate(() => ({
    plan: localStorage.getItem('house-control:webos:demo:v1'),
    state: localStorage.getItem('house-control:webos:state:v1'),
  }));
  // Cache writes are debounced. Compare Cancel against the persisted toggle.
  await expect.poll(async () => {
    const { state } = await readStorage();
    return JSON.parse(state)?.state.lights['spare-light'].on;
  }).toBe(false);
  const before = await readStorage();
  expect(before.plan).toBeTruthy();
  expect(before.state).toBeTruthy();

  await openSettings(page);
  const resetTrigger = page.getByRole('button', { name: 'Reset bundled demo' });

  // Canceling via Cancel preserves storage and returns focus to Reset bundled demo.
  await resetTrigger.click();
  const dialog = page.locator('.modal-backdrop');
  await expect(dialog).toHaveAttribute('aria-describedby', 'webos-confirm-description');
  await expect(page.locator('#webos-confirm-description')).toContainText('saved floor plan, cached state, and Home Assistant credentials');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();

  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#webos-confirm-description')).toHaveCount(0);
  await expect(resetTrigger).toBeFocused();
  expect(await readStorage()).toEqual(before);

  // Canceling via Escape preserves storage and returns focus to Reset bundled demo.
  await resetTrigger.click();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#webos-confirm-description')).toHaveCount(0);
  await expect(resetTrigger).toBeFocused();
  expect(await readStorage()).toEqual(before);

  // Confirming deletes both localStorage keys and restores the bundled demo.
  await resetTrigger.click();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.getByRole('button', { name: 'Reset bundled demo' }).click();

  await expect(page.locator('.modal-backdrop')).toHaveCount(0);
  await expect(page.locator('#status')).toHaveText('Demo · no real devices');
  expect(await readStorage()).toEqual({ plan: null, state: null });
});

test('confirms Disconnect Home Assistant before clearing saved credentials', async ({ page }) => {
  const mock = await startMockHA();
  try {
    await gotoApp(page);
    await importPlan(page, await planFile());
    await openSettings(page);
    await submitCredentials(page, mock.url, FIXTURE_TOKEN);

    const hasCredentials = () => page.evaluate(() => Boolean(localStorage.getItem('house-control-ha-encrypted-v1')));
    expect(await hasCredentials()).toBe(true);

    await page.getByRole('button', { name: 'Settings' }).click();
    const disconnectTrigger = page.getByRole('button', { name: 'Disconnect Home Assistant' });
    await expect(disconnectTrigger).toBeVisible();

    // Canceling via Cancel keeps the connection and credentials and restores focus.
    await disconnectTrigger.click();
    await expect(page.locator('#webos-confirm-description')).toContainText('saved credentials from this TV');
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('#webos-confirm-description')).toHaveCount(0);
    await expect(disconnectTrigger).toBeFocused();
    expect(await hasCredentials()).toBe(true);

    // Canceling via Escape also keeps credentials and restores focus.
    await disconnectTrigger.click();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#webos-confirm-description')).toHaveCount(0);
    await expect(disconnectTrigger).toBeFocused();
    expect(await hasCredentials()).toBe(true);

    // Confirming disconnects Home Assistant and clears saved credentials.
    await disconnectTrigger.click();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.getByRole('button', { name: 'Disconnect Home Assistant' }).click();

    await expect(page.locator('.modal-backdrop')).toHaveCount(0);
    await expect(page.locator('#status')).toHaveText('Home Assistant is not connected');
    expect(await hasCredentials()).toBe(false);
  } finally {
    await mock.close();
  }
});

test('low-spec relaunch gives live controls a frame before 3D and tolerates a stalled reconnect', async ({ page }) => {
  const mock = await startMockHA();
  try {
    await gotoApp(page);
    await importPlan(page, await planFile());
    await connectHomeAssistant(page, mock.url, FIXTURE_TOKEN);

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'deviceMemory', { value: 2 });
      requestAnimationFrame(function check() {
        if (window.__houseTV?.world) return;
        if (document.querySelector('.light-row:enabled')) window.liveBeforeScene = true;
        else requestAnimationFrame(check);
      });
    });
    await page.reload();
    await page.waitForFunction(() => window.__houseTV?.world?.stats().triangles > 0);
    expect(await page.evaluate(() => window.liveBeforeScene)).toBe(true);

    await page.routeWebSocket('**/api/websocket', () => {});
    // Keep the reconnect pending and advance the clock only after the module loads.
    const start = new Date('2026-01-01T12:00:00Z');
    await page.clock.install({ time: start });
    await page.clock.pauseAt(new Date(start.getTime() + 1000));
    const renderer = page.waitForResponse('**/assets/world-*.js');
    await page.reload();
    await page.evaluate(url => import(url).then(() => {}), (await renderer).url());
    await page.clock.runFor(499);
    expect(await page.evaluate(() => window.__houseTV.world)).toBeNull();
    await page.clock.runFor(50); // Deadline plus the two paint callbacks.
    expect(await page.evaluate(() => Boolean(window.__houseTV.world))).toBe(true);
    await page.clock.resume();
    await page.waitForFunction(() => window.__houseTV?.world?.stats().triangles > 0);
    await expect(page.locator('#status')).toHaveText('Connecting to Home Assistant…');
    await expect(page.locator('.light-row').first()).toBeDisabled();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('[data-room="living"]')).toBeFocused();
    expect(mock.calls).toEqual([]);
  } finally {
    await mock.close();
  }
});
