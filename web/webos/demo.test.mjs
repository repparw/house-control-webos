import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webosAPI } from '../src/webos.js';

test('imported bindings remain isolated while scenes and demo reset work', async () => {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  };
  const plan = JSON.parse(await readFile(new URL('../public/plans/demo-loft.json', import.meta.url)));
  const requests = [];
  globalThis.fetch = async path => {
    requests.push(path);
    assert.equal(path, './plans/demo-loft.json');
    return { ok: true, json: async () => structuredClone(plan) };
  };
  const initial = await webosAPI('/api/home');
  assert.equal(initial.mode, 'demo');
  await webosAPI('/api/webos/visibility', { visible: false });
  await webosAPI('/api/webos/visibility', { visible: true });
  assert.equal((await webosAPI('/api/home')).controlReady, true);
  const imported = structuredClone(plan);
  imported.name = 'Imported test home';
  imported.lights[0].link = { service: 'homeassistant', id: 'light.never_call' };
  await webosAPI('/api/import', { plan: imported, confirm: true });
  const current = await webosAPI('/api/home');
  assert.equal(current.plan.name, imported.name);
  const id = current.plan.lights[0].id;
  const off = await webosAPI('/api/demo/action', { kind: 'light', id, on: false });
  assert.equal(off.home.state.lights[id].on, false);
  const scene = current.plan.scenes[0];
  const applied = await webosAPI('/api/demo/action', { kind: 'scene', id: scene.id });
  assert.equal(applied.home.state.scene, scene.id);
  await assert.rejects(webosAPI('/api/action', { kind: 'light', id, on: true }), /Connect Home Assistant/);
  await assert.rejects(webosAPI('/api/import', { rooms: [] }));
  assert.equal((await webosAPI('/api/home')).plan.name, imported.name);
  await webosAPI('/api/import', { plan: imported, confirm: true });
  assert.equal((await webosAPI('/api/home')).plan.name, imported.name);
  await webosAPI('/api/demo', { enabled: true });
  assert.equal((await webosAPI('/api/home')).plan.name, plan.name);
  assert.deepEqual(requests, ['./plans/demo-loft.json', './plans/demo-loft.json']);
});

test('demo actions validate acTarget bounds while preserving truthy on coercion', async () => {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  };
  const plan = JSON.parse(await readFile(new URL('../public/plans/demo-loft.json', import.meta.url)));
  globalThis.fetch = async () => ({ ok: true, json: async () => structuredClone(plan) });
  await webosAPI('/api/demo', { enabled: true });

  const home = await webosAPI('/api/home');
  const ac = home.plan.acs[0];
  const min = ac.min ?? 16;
  const max = ac.max ?? 30;

  for (const invalidTarget of [min - 1, max + 1, Number.NaN, '22']) {
    await assert.rejects(
      webosAPI('/api/demo/action', { kind: 'acTarget', id: ac.id, target: invalidTarget }),
      error => error.code === 'INVALID_ACTION' && error.message === 'Invalid target temperature.',
    );
  }

  const valid = await webosAPI('/api/demo/action', { kind: 'acTarget', id: ac.id, target: min });
  assert.equal(valid.home.state.acs[ac.id].target, min);

  const acOn = await webosAPI('/api/demo/action', { kind: 'acPower', id: ac.id, on: 1 });
  assert.equal(acOn.home.state.acs[ac.id].on, true);
  const acOff = await webosAPI('/api/demo/action', { kind: 'acPower', id: ac.id, on: 0 });
  assert.equal(acOff.home.state.acs[ac.id].on, false);
});
