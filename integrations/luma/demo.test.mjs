import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import test from 'node:test'
import { bindings, demoServer } from './demo.mjs'

test('only an empty, bound POST sets a synthetic light and the next GET confirms it', async t => {
  const server = demoServer().listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const { feeds, images, actions } = bindings(`http://127.0.0.1:${server.address().port}`)
  const read = async () => (await fetch(feeds.demo.url)).json()
  const state = async () => (await read()).lights.map(light => light.on)
  const { url, method } = actions.demo_kitchen_on
  assert.equal((await read()).source, 'synthetic')
  assert.equal((await fetch(images.plan.url)).headers.get('content-type'), 'image/png')
  assert.equal((await fetch(url)).status, 404)
  assert.equal((await fetch(url, { method, body: '{}' })).status, 400)
  assert.deepEqual(await state(), [true, false])
  for (let i = 0; i < 2; i++) {
    assert.equal((await fetch(url, { method })).status, 204)
    assert.deepEqual(await state(), [true, true])
  }
  assert.equal((await fetch(actions.demo_kitchen_off.url, { method })).status, 204)
  assert.deepEqual(await state(), [true, false])
})

test('the plan follows the confirmed room states and fits the 256 KiB preview budget', async t => {
  const server = demoServer().listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const { images, actions } = bindings(`http://127.0.0.1:${server.address().port}`)
  const frames = new Set()
  for (const [command, key] of [
    [null, '10'], ['demo_kitchen_on', '11'], ['demo_living_room_off', '01'],
    ['demo_kitchen_off', '00'], ['demo_living_room_on', '10'],
  ]) {
    if (command) {
      const { url, method } = actions[command]
      assert.equal((await fetch(url, { method })).status, 204)
    }
    const response = await fetch(images.plan.url)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/png')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const png = Buffer.from(await response.arrayBuffer())
    assert.deepEqual(png, readFileSync(new URL(`./plan-${key}.png`, import.meta.url)))
    assert.equal(png.toString('ascii', 1, 4), 'PNG')
    assert.ok(png.length <= 256 * 1024)
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [320, 192])
    frames.add(png.toString('base64'))
  }
  assert.equal(frames.size, 4)
})
