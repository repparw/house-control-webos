// Packaged-UI behavior with a live Home Assistant connection: the settings
// form connects to a loopback mock through the homeassistant host alias, live
// state flows into the device list, commands become HA service calls, and a
// dropped socket moves devices to stale before the client reconnects.
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { connectHomeAssistant, FIXTURE_TOKEN, gotoApp, importPlan, planFile, startMockHA } from './helpers.mjs';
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
  expect(errors).toEqual([]);
  await mock.close();
});

test('marks linked devices stale and reconnects after the socket drops', async ({ page }) => {
  const mock = await startMockHA();
  await gotoApp(page);
  await importPlan(page, await planFile());
  await connectHomeAssistant(page, mock.url, FIXTURE_TOKEN);
  const row = page.getByRole('button', { name: 'Pieza Living room · Off' });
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

test('qualifies air conditioner button labels with unit names and refreshes on HA rename', async ({ page }) => {
  const multiAcPlan = {
    version: 1,
    name: 'Climate labels home',
    levels: [{ id: 'ground', name: 'Ground' }],
    rooms: [
      { id: 'living', name: 'Living room', level: 'ground', rect: [0, 0, 5, 5], floor: 'walnut' },
      { id: 'bedroom', name: 'Bedroom', level: 'ground', rect: [5, 0, 5, 5], floor: 'walnut' },
    ],
    lights: [{ id: 'living-light', name: 'Living lamp', room: 'living', type: 'ceiling', pos: [2.5, 2.5] }],
    acs: [
      {
        id: 'living-ac', name: 'Living AC', room: 'living', wall: 'north', pos: [1, 1], min: 16, max: 30,
        link: { service: 'homeassistant', id: 'climate.living_ac' },
      },
      { id: 'bedroom-ac', name: 'Bedroom AC', room: 'bedroom', wall: 'north', pos: [6, 1], min: 16, max: 30 },
    ],
  };
  const path = join(await mkdtemp(join(tmpdir(), 'webos-e2e-ac-')), 'climate-home.json');
  await writeFile(path, JSON.stringify(multiAcPlan));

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
  await importPlan(page, path);
  await connectHomeAssistant(page, mock.url, FIXTURE_TOKEN);

  await page.getByRole('button', { name: 'Climate' }).click();
  await expect(page.getByRole('button', { name: 'Living room AC power', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Lower Living room AC temperature', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Raise Living room AC temperature', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bedroom AC power', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Lower Bedroom AC temperature', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Raise Bedroom AC temperature', exact: true })).toBeVisible();

  mock.pushState('climate.living_ac', { attributes: { friendly_name: 'Lounge AC' } });
  await expect(page.getByRole('button', { name: 'Lounge AC power', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Lower Lounge AC temperature', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Raise Lounge AC temperature', exact: true })).toBeVisible();
  await mock.close();
});