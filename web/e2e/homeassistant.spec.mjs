// Packaged-UI behavior with a live Home Assistant connection: the settings
// form connects to a loopback mock through the homeassistant host alias, live
// state flows into the device list, commands become HA service calls, and a
// dropped socket moves devices to stale before the client reconnects.
import { expect, test } from '@playwright/test';
import { connectHomeAssistant, FIXTURE_TOKEN, gotoApp, importPlan, openSettings, plan, planFile, startMockHA } from './helpers.mjs';
import { MockHomeAssistant } from './mock-ha.mjs';

test('connects through the settings form and applies live state and commands', async ({ page }) => {
  const mock = await startMockHA();
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  await gotoApp(page);
  await importPlan(page, await planFile());

  await connectHomeAssistant(page, mock.url, FIXTURE_TOKEN);
  // displayName comes from HA's friendly_name, the on/off state from the snapshot.
  const row = page.getByRole('button', { name: 'Pieza Living room · Off' });
  await expect(row).toBeEnabled();
  await expect(row).not.toHaveAttribute('aria-label');
  await expect(row).toContainText('Living room');

  await row.click();
  await expect(page.getByRole('button', { name: 'Pieza Living room · On' })).toBeVisible();
  expect(mock.calls).toEqual([
    { domain: 'light', service: 'turn_on', service_data: { entity_id: 'light.pieza' } },
  ]);

  // Adjustable lights render an Adjust button that opens the modal; non-adjustable lights hide it.
  const adjust = page.getByRole('button', { name: 'Adjust Pieza' });
  await expect(adjust).toBeVisible();
  await expect(page.locator('button[aria-label="Adjust Spare lamp"]')).toBeHidden();
  await adjust.click();
  await expect(page.locator('.light-modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.light-modal')).toBeHidden();

  expect(errors).toEqual([]);
  await mock.close();
});

test('an update to one light leaves the focused light and its Adjust control untouched', async ({ page }) => {
  const mock = await startMockHA();
  try {
    await gotoApp(page);
    await importPlan(page, await planFile());
    await connectHomeAssistant(page, mock.url, FIXTURE_TOKEN);

    const lamp = page.getByRole('button', { name: 'Pieza Living room · Off' });
    await lamp.focus();
    const mutations = await lamp.evaluateHandle(row => {
      let count = 0;
      const observer = new MutationObserver(batch => { count += batch.length; });
      observer.observe(row.closest('.light-item'), { subtree: true, attributes: true, childList: true, characterData: true });
      return () => { observer.disconnect(); return count; };
    });

    mock.pushState('light.spare', { state: 'on' });
    await expect(page.getByRole('button', { name: 'Spare lamp Living room · On', pressed: true })).toBeEnabled();
    await expect(lamp).toBeFocused();
    expect(await mutations.evaluate(finish => finish())).toBe(0);
  } finally {
    await mock.close();
  }
});

test('marks linked devices stale and reconnects after the socket drops', async ({ page }) => {
  const mock = await startMockHA();
  await gotoApp(page);
  await importPlan(page, await planFile());
  await connectHomeAssistant(page, mock.url, FIXTURE_TOKEN);
  const row = page.getByRole('button', { name: /Pieza Living room/ });
  await expect(row).toBeEnabled();
  await expect(row).toHaveAccessibleName('Pieza Living room · Off');

  mock.drop();
  await expect(page.locator('#status')).toHaveText('Home Assistant disconnected. Reconnecting.');
  await expect(row).toBeDisabled();
  await expect(row).toContainText('Unknown · Offline');

  // The client retries with bounded backoff; the first retry lands after one second.
  await expect(page.locator('#status')).toHaveText('Home Assistant connected');
  await expect(row).toBeEnabled();
  await expect(row).toHaveAccessibleName('Pieza Living room · Off');
  expect(mock.connections).toBe(2);
  expect(mock.auths).toEqual([FIXTURE_TOKEN, FIXTURE_TOKEN]);
  await mock.close();
});

test('qualifies air conditioner button labels with unit names and refreshes on HA rename', async ({ page }) => {
  const acPlan = {
    ...plan,
    acs: [
      { id: 'living-ac', name: 'Living AC', room: 'living', wall: 'north', pos: [1, 1], min: 16, max: 30, link: { service: 'homeassistant', id: 'climate.living_ac' } },
      { id: 'bedroom-ac', name: 'Bedroom AC', room: 'living', wall: 'south', pos: [4, 1], min: 16, max: 30 },
    ],
  };
  const mock = new MockHomeAssistant({
    token: FIXTURE_TOKEN,
    entities: [{
      entity_id: 'climate.living_ac', state: 'cool',
      attributes: { friendly_name: 'Living room AC', temperature: 22, current_temperature: 24 },
      last_updated: new Date().toISOString(),
    }],
  });
  await mock.start();
  await gotoApp(page);
  await importPlan(page, { name: 'climate-home.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(acPlan)) });
  await connectHomeAssistant(page, mock.url, FIXTURE_TOKEN);

  await page.getByRole('button', { name: 'Climate' }).click();
  const labels = () => page.locator('#device-list .climate-card button').evaluateAll(els => els.map(e => e.getAttribute('aria-label')));
  await expect.poll(labels).toEqual([
    'Living room AC power', 'Lower Living room AC temperature', 'Raise Living room AC temperature',
    'Bedroom AC power', 'Lower Bedroom AC temperature', 'Raise Bedroom AC temperature',
  ]);

  mock.pushState('climate.living_ac', { attributes: { friendly_name: 'Lounge AC' } });
  await expect.poll(labels).toEqual([
    'Lounge AC power', 'Lower Lounge AC temperature', 'Raise Lounge AC temperature',
    'Bedroom AC power', 'Lower Bedroom AC temperature', 'Raise Bedroom AC temperature',
  ]);
  await mock.close();
});

test('yields horizontal arrows for caret editing while keeping ArrowDown navigation in settings', async ({ page }) => {
  await gotoApp(page);
  await openSettings(page);

  const urlInput = page.locator('.login-form input[type="text"]');
  const tokenInput = page.locator('.login-form input[type="password"]');

  await urlInput.fill('http://ha.local:8123');
  await page.keyboard.press('ArrowLeft');
  await expect(urlInput).toBeFocused();
  expect(await urlInput.evaluate(el => el.selectionStart)).toBe(19);

  await page.keyboard.press('ArrowRight');
  await expect(urlInput).toBeFocused();
  expect(await urlInput.evaluate(el => el.selectionStart)).toBe(20);

  await page.keyboard.press('ArrowDown');
  await expect(tokenInput).toBeFocused();
});

test('AC temperature bounds transfer focus to the opposite stepper button instead of BODY', async ({ page }) => {
  await gotoApp(page);
  await page.getByRole('button', { name: 'Climate' }).click();

  const card = page.locator('#device-list .climate-card').first();
  const lower = card.locator('button[aria-label^="Lower "]');
  const raise = card.locator('button[aria-label^="Raise "]');
  await expect(lower).toBeEnabled();

  await lower.focus();
  for (let i = 0; i < 16 && await lower.isEnabled(); i++) {
    await page.keyboard.press('Enter');
  }
  await expect(lower).toBeDisabled();
  await expect(raise).toBeFocused();

  for (let i = 0; i < 20 && await raise.isEnabled(); i++) {
    await page.keyboard.press('Enter');
  }
  await expect(raise).toBeDisabled();
  await expect(lower).toBeFocused();
});

test('going offline moves focus to Back in the light modal and to an enabled fallback on the dashboard', async ({ page }) => {
  const mock = await startMockHA();
  await gotoApp(page);
  await importPlan(page, await planFile());
  await connectHomeAssistant(page, mock.url, FIXTURE_TOKEN);

  // Dashboard light row focused -> socket drops -> focus moves to enabled fallback (#all-off), not BODY.
  const row = page.getByRole('button', { name: /Pieza Living room/ });
  await expect(row).toBeEnabled();
  await row.focus();
  await expect(row).toBeFocused();

  mock.drop();
  await expect(row).toBeDisabled();
  await expect(page.locator('#all-off')).toBeFocused();

  // Wait for reconnect, open light modal, focus power action, then drop socket -> focus moves to Back.
  await expect(row).toBeEnabled();
  await page.getByRole('button', { name: 'Adjust Pieza' }).click();
  await expect(page.locator('.light-modal')).toBeVisible();
  const modalPower = page.locator('.light-modal .light-power');
  await expect(modalPower).toBeEnabled();
  await modalPower.focus();
  await expect(modalPower).toBeFocused();

  mock.drop();
  await expect(modalPower).toBeDisabled();
  await expect(modalPower).toHaveText('Unknown');
  await expect(modalPower).not.toHaveAttribute('aria-pressed');
  await expect(page.locator('.light-modal .back-button')).toBeFocused();

  await mock.close();
});

test('hiding a focused Adjust button transfers focus to the enabled row or a visible fallback and keeps arrow navigation working', async ({ page }) => {
  const mock = await startMockHA();
  await gotoApp(page);
  await importPlan(page, await planFile());
  await connectHomeAssistant(page, mock.url, FIXTURE_TOKEN);

  const piezaRow = page.getByRole('button', { name: /Pieza Living room/ });
  const spareRow = page.getByRole('button', { name: /Spare lamp Living room/ });
  const adjustPieza = page.getByRole('button', { name: 'Adjust Pieza' });

  // When Adjust Pieza hides while its row remains enabled, focus moves to the Pieza row.
  await expect(adjustPieza).toBeVisible();
  await adjustPieza.focus();
  await expect(adjustPieza).toBeFocused();

  mock.pushState('light.pieza', { state: 'off', attributes: { supported_color_modes: ['onoff'] } });
  await expect(adjustPieza).toBeHidden();
  await expect(piezaRow).toBeEnabled();
  await expect(piezaRow).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(spareRow).toBeFocused();

  // Restore rgb capability, focus Adjust Pieza, then push unavailable + ['onoff']:
  // focus must move to a visible enabled fallback (Spare lamp), not BODY, and arrows must work.
  mock.pushState('light.pieza', { state: 'off', attributes: { supported_color_modes: ['rgb'] } });
  await expect(adjustPieza).toBeVisible();
  await adjustPieza.focus();
  await expect(adjustPieza).toBeFocused();

  mock.pushState('light.pieza', { state: 'unavailable', attributes: { supported_color_modes: ['onoff'] } });
  await expect(adjustPieza).toBeHidden();
  await expect(piezaRow).toBeDisabled();
  await expect(spareRow).toBeFocused();

  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#all-off')).toBeFocused();

  // When no other device row is enabled either, focus falls back to #all-off and arrows still work.
  mock.pushState('light.pieza', { state: 'off', attributes: { supported_color_modes: ['rgb'] } });
  mock.pushState('light.spare', { state: 'unavailable' });
  await expect(adjustPieza).toBeVisible();
  await expect(spareRow).toBeDisabled();
  await adjustPieza.focus();
  await expect(adjustPieza).toBeFocused();

  mock.pushState('light.pieza', { state: 'unavailable', attributes: { supported_color_modes: ['onoff'] } });
  await expect(adjustPieza).toBeHidden();
  await expect(piezaRow).toBeDisabled();
  await expect(page.locator('#all-off')).toBeFocused();

  await page.keyboard.press('ArrowUp');
  await expect(page.locator('[data-kind="lights"]')).toBeFocused();

  await mock.close();
});

test('linked lights stay unknown until a live reading, including after a cached On', async ({ page }) => {
  const mock = await startMockHA();
  try {
    await gotoApp(page);
    await importPlan(page, await planFile());
    const row = page.locator('.light-row').filter({ hasText: /Living lamp|Pieza/ });
    const summary = page.locator('#summary');
    const glow = () => page.evaluate(() => window.__houseTV.world?.lights.get('living-light')?.goal);
    const expectUnknown = async () => {
      await expect(row).toBeDisabled();
      await expect(row).toContainText('Unknown');
      await expect(row).not.toHaveAttribute('aria-pressed');
      await expect(row.locator('.toggle')).toBeHidden();
      await expect(summary).toHaveText('Light status unknown');
      await expect.poll(glow).toBe(0);
    };
    await expectUnknown();

    mock.pushState('light.pieza', { state: 'on' });
    await connectHomeAssistant(page, mock.url, FIXTURE_TOKEN);
    await expect(row).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(glow).toBeGreaterThan(0);

    mock.pushState('light.pieza', { state: 'unknown' });
    await expect(row).toContainText('Unknown · Unavailable');
    await expect(summary).toHaveText('Lights · 0 on · 1 unknown');
    await expect.poll(glow).toBe(0);
    mock.pushState('light.pieza', { state: 'on' });
    await expect(row).toHaveAttribute('aria-pressed', 'true');
    await expect(row.locator('.toggle')).toBeVisible();

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Disconnect Home Assistant' }).click();
    await page.getByRole('button', { name: 'Disconnect Home Assistant' }).click();
    await expect(page.locator('.modal-backdrop')).toHaveCount(0);
    const cached = await page.evaluate(() => JSON.parse(localStorage.getItem('house-control:webos:state:v1')).state.lights['living-light']);
    expect(cached).toMatchObject({ on: true, known: true });
    await page.reload();
    await expectUnknown();
    expect(await page.evaluate(() => window.__houseTV.state.lights['living-light'].stale)).toBe(true);

    mock.pushState('light.pieza', { state: 'off' });
    await connectHomeAssistant(page, mock.url, FIXTURE_TOKEN);
    await expect(row).toHaveAttribute('aria-pressed', 'false');
    await expect(summary).toHaveText('All lights off');
    expect(mock.calls).toEqual([]);
  } finally {
    await mock.close();
  }
});
