import assert from 'node:assert/strict'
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
