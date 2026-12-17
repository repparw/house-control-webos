// Packaged-UI behavior with a live Home Assistant connection: the settings
// form connects to a loopback mock through the homeassistant host alias, live
// state flows into the device list, commands become HA service calls, and a
// dropped socket moves devices to stale before the client reconnects.
import { expect, test } from '@playwright/test';
import { connectHomeAssistant, FIXTURE_TOKEN, gotoApp, importPlan, openSettings, planFile, startMockHA } from './helpers.mjs';

test('connects through the settings form and applies live state and commands', async ({ page }) => {
  const mock = await startMockHA();
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  await gotoApp(page);
  await importPlan(page, await planFile());

  await connectHomeAssistant(page, mock.url, FIXTURE_TOKEN);
  // displayName comes from HA's friendly_name, the on/off state from the snapshot.
  const row = page.getByRole('button', { name: 'Pieza, off' });
  await expect(row).toBeEnabled();
  await expect(row).toContainText('Living room');

  await row.click();
  await expect(page.getByRole('button', { name: 'Pieza, on' })).toBeVisible();
  expect(mock.calls).toEqual([
    { domain: 'light', service: 'turn_on', service_data: { entity_id: 'light.pieza' } },
  ]);
  expect(errors).toEqual([]);
  await mock.close();
});

test('marks linked devices stale and reconnects after the socket drops', async ({ page }) => {
  const mock = await startMockHA();
  await gotoApp(page);
  await importPlan(page, await planFile());
  await connectHomeAssistant(page, mock.url, FIXTURE_TOKEN);
  const row = page.getByRole('button', { name: 'Pieza, off' });
  await expect(row).toBeEnabled();

  mock.drop();
  await expect(page.locator('#status')).toHaveText('Home Assistant disconnected. Reconnecting.');
  await expect(row).toBeDisabled();
  await expect(row).toContainText('Last known');

  // The client retries with bounded backoff; the first retry lands after one second.
  await expect(page.locator('#status')).toHaveText('Home Assistant connected');
  await expect(row).toBeEnabled();
  expect(mock.connections).toBe(2);
  expect(mock.auths).toEqual([FIXTURE_TOKEN, FIXTURE_TOKEN]);
  await mock.close();
});

test('yields horizontal arrow keys for caret editing while keeping ArrowDown navigation in settings inputs', async ({ page }) => {
  await gotoApp(page);
  await openSettings(page);

  const form = page.locator('.login-form');
  const urlInput = form.locator('input[type="text"]');
  const tokenInput = form.locator('input[type="password"]');

  await urlInput.fill('http://ha.local:8123');
  await urlInput.focus();
  await urlInput.evaluate(el => {
    const input = /** @type {HTMLInputElement} */ (el);
    input.setSelectionRange(input.value.length, input.value.length);
  });

  const urlLength = 'http://ha.local:8123'.length;
  await page.keyboard.press('ArrowLeft');
  await expect(urlInput).toBeFocused();
  expect(await urlInput.evaluate(el => /** @type {HTMLInputElement} */ (el).selectionStart)).toBe(urlLength - 1);

  await page.keyboard.press('ArrowRight');
  await expect(urlInput).toBeFocused();
  expect(await urlInput.evaluate(el => /** @type {HTMLInputElement} */ (el).selectionStart)).toBe(urlLength);

  await page.keyboard.press('ArrowDown');
  await expect(tokenInput).toBeFocused();

  await tokenInput.fill('secret-token');
  await tokenInput.evaluate(el => {
    const input = /** @type {HTMLInputElement} */ (el);
    input.setSelectionRange(input.value.length, input.value.length);
  });

  const tokenLength = 'secret-token'.length;
  await page.keyboard.press('ArrowLeft');
  await expect(tokenInput).toBeFocused();
  expect(await tokenInput.evaluate(el => /** @type {HTMLInputElement} */ (el).selectionStart)).toBe(tokenLength - 1);

  await page.keyboard.press('ArrowRight');
  await expect(tokenInput).toBeFocused();
  expect(await tokenInput.evaluate(el => /** @type {HTMLInputElement} */ (el).selectionStart)).toBe(tokenLength);

  await page.keyboard.press('ArrowDown');
  await expect(tokenInput).not.toBeFocused();
  await expect(page.locator('.sync-panel button:focus')).toHaveCount(1);
});